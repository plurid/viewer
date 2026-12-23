import AppKit
import Darwin
import Foundation
import ImageCaptureCore
import ImageIO
import UniformTypeIdentifiers

// viewer-cameras: the phones and cameras connected to this Mac, for Import from Phone or Camera.
// Viewer runs it while that window is open. It lists devices, opens the one the person chose, and
// saves the items they chose into a folder Viewer made. It only reads a device: it never asks one to
// delete, rename or take anything. One JSON request a line comes in and one JSON event a line
// leaves; when standard input ends, so does it.
//
//   {"open": "<device>"}  {"thumbnail": <item>}  {"save": <item>, "folder": "…", "name": "…"}
//   {"cancel": true}
//   {"devices": [{"id","name","kind"}]}
//   {"state": "locked" | "opening" | "ready" | "gone" | "failed", "device": "…"}
//   {"items": [{"id","name","size","taken","type"}], "device": "…"}
//   {"thumbnail": <item>, "png": "…"}
//   {"progress": <item>, "done": <bytes>}  {"saved": <item>, "name": "…"}
//   {"refused": <item>, "reason": "…"}

// A framework that prints on standard output would otherwise end up between the events.
let eventDescriptor = dup(STDOUT_FILENO)
guard eventDescriptor >= 0, dup2(STDERR_FILENO, STDOUT_FILENO) >= 0 else { exit(2) }
guard CommandLine.arguments.count == 1 else { exit(2) }
let events = FileHandle(fileDescriptor: eventDescriptor, closeOnDealloc: true)
signal(SIGPIPE, SIG_DFL)

// ICReturnDeviceIsPasscodeLocked and ICReturnDownloadCanceled (ImageCaptureConstants.h), which Swift
// sees under names that changed between SDKs.
let deviceIsLocked = -9943
let downloadWasCanceled = -9937

func send(_ value: [String: Any]) {
    guard var data = try? JSONSerialization.data(withJSONObject: value) else { return }
    data.append(0x0a)
    events.write(data)
}

final class Cameras: NSObject, ICDeviceBrowserDelegate, ICCameraDeviceDelegate,
    ICCameraDeviceDownloadDelegate
{
    static let maximumItems = 200_000
    private let browser = ICDeviceBrowser()
    private var devices: [String: ICCameraDevice] = [:]
    private var order: [String] = []
    private var opened: (id: String, camera: ICCameraDevice)?
    private var files: [Int: ICCameraFile] = [:]
    private var numbers: [ObjectIdentifier: Int] = [:]

    func start() {
        browser.delegate = self
        browser.browsedDeviceTypeMask =
            ICDeviceTypeMask(
                rawValue: ICDeviceTypeMask.camera.rawValue
                    | ICDeviceLocationTypeMask.local.rawValue)!
        browser.start()
    }

    private func id(_ device: ICDevice) -> String { device.uuidString ?? device.name ?? "camera" }

    private func list() {
        send([
            "devices": order.compactMap { id -> [String: Any]? in
                guard let device = devices[id] else { return nil }
                let kind = device.productKind ?? ""
                return ["id": id, "name": device.name ?? kind, "kind": kind]
            }
        ])
    }

    private func state(_ name: String) {
        if let opened { send(["state": name, "device": opened.id]) }
    }

    // What Viewer asks

    func open(_ wanted: String) {
        if let opened {
            if opened.id == wanted { return }
            close()
        }
        guard let camera = devices[wanted] else {
            send(["state": "gone", "device": wanted])
            return
        }
        opened = (wanted, camera)
        camera.delegate = self
        state("opening")
        camera.requestOpenSession()
    }

    private func close() {
        opened?.camera.requestCloseSession()
        opened = nil
        files = [:]
        numbers = [:]
    }

    func thumbnail(_ item: Int) {
        files[item]?.requestThumbnail()
    }

    func save(_ item: Int, folder: String, name: String) {
        guard let opened, let file = files[item] else {
            send(["refused": item, "reason": "gone"])
            return
        }
        opened.camera.requestDownloadFile(
            file,
            options: [
                .downloadsDirectoryURL: URL(fileURLWithPath: folder, isDirectory: true),
                .saveAsFilename: name,
                .overwrite: false,
                .deleteAfterSuccessfulDownload: false,
                .sidecarFiles: false,
            ],
            downloadDelegate: self,
            didDownloadSelector: #selector(didDownloadFile(_:error:options:contextInfo:)),
            contextInfo: nil)
    }

    func cancel() { opened?.camera.cancelDownload() }

    // The devices

    func deviceBrowser(_ browser: ICDeviceBrowser, didAdd device: ICDevice, moreComing: Bool) {
        if let camera = device as? ICCameraDevice {
            let key = id(camera)
            if devices[key] == nil { order.append(key) }
            devices[key] = camera
        }
        if !moreComing { list() }
    }
    func deviceBrowser(_ browser: ICDeviceBrowser, didRemove device: ICDevice, moreGoing: Bool) {
        let key = id(device)
        devices[key] = nil
        order.removeAll { $0 == key }
        if opened?.id == key {
            state("gone")
            opened = nil
            files = [:]
            numbers = [:]
        }
        if !moreGoing { list() }
    }
    func deviceBrowserDidEnumerateLocalDevices(_ browser: ICDeviceBrowser) { list() }

    func didRemove(_ device: ICDevice) {}
    func device(_ device: ICDevice, didOpenSessionWithError error: Error?) {
        guard let opened, opened.camera === device else { return }
        guard let error else { return }
        // a phone that is locked, or has not been told to trust this Mac, opens once it is
        let code = (error as NSError).code
        let locked = code == deviceIsLocked
        state(locked ? "locked" : "failed")
        if !locked { self.opened = nil }
    }
    func device(_ device: ICDevice, didCloseSessionWithError error: Error?) {}
    func cameraDeviceDidEnableAccessRestriction(_ device: ICDevice) { state("locked") }
    func cameraDeviceDidRemoveAccessRestriction(_ device: ICDevice) {
        guard let opened, opened.camera === device else { return }
        state("opening")
        if !opened.camera.hasOpenSession { opened.camera.requestOpenSession() }
    }
    func deviceDidBecomeReady(withCompleteContentCatalog device: ICCameraDevice) {
        guard let opened, opened.camera === device else { return }
        add(device.mediaFiles ?? [])
        state("ready")
    }

    // Its items

    private func add(_ items: [ICCameraItem]) {
        guard let opened else { return }
        var described: [[String: Any]] = []
        func flush() {
            if !described.isEmpty { send(["items": described, "device": opened.id]) }
            described = []
        }
        for case let file as ICCameraFile in items {
            let key = ObjectIdentifier(file)
            guard numbers[key] == nil, files.count < Cameras.maximumItems else { continue }
            let number = numbers.count + 1
            numbers[key] = number
            files[number] = file
            var item: [String: Any] = [
                "id": number, "name": file.name ?? "Item \(number)", "size": max(0, file.fileSize),
            ]
            if let taken = file.exifCreationDate ?? file.creationDate {
                item["taken"] = (taken.timeIntervalSince1970 * 1000).rounded()
            }
            if let type = file.uti { item["type"] = type }
            described.append(item)
            if described.count == 500 { flush() }
        }
        flush()
    }
    func cameraDevice(_ camera: ICCameraDevice, didAdd items: [ICCameraItem]) {
        guard camera === opened?.camera else { return }
        // the first catalog is sent whole, once it is complete
        if camera.contentCatalogPercentCompleted >= 100 { add(items) }
    }
    func cameraDevice(_ camera: ICCameraDevice, didRemove items: [ICCameraItem]) {}
    func cameraDevice(_ camera: ICCameraDevice, didRenameItems items: [ICCameraItem]) {}
    func cameraDeviceDidChangeCapability(_ camera: ICCameraDevice) {}
    func cameraDevice(_ camera: ICCameraDevice, didReceivePTPEvent eventData: Data) {}
    func cameraDevice(
        _ camera: ICCameraDevice, didReceiveMetadata metadata: [AnyHashable: Any]?,
        for item: ICCameraItem, error: Error?
    ) {}
    func cameraDevice(
        _ camera: ICCameraDevice, didReceiveThumbnail thumbnail: CGImage?, for item: ICCameraItem,
        error: Error?
    ) {
        guard let number = numbers[ObjectIdentifier(item)] else { return }
        let data = NSMutableData()
        guard let thumbnail,
            let output = CGImageDestinationCreateWithData(
                data, UTType.png.identifier as CFString, 1, nil)
        else {
            send(["thumbnail": number])
            return
        }
        CGImageDestinationAddImage(output, thumbnail, nil)
        guard CGImageDestinationFinalize(output), data.length <= 2_000_000 else {
            send(["thumbnail": number])
            return
        }
        send(["thumbnail": number, "png": (data as Data).base64EncodedString()])
    }

    // Saving one

    @objc func didDownloadFile(
        _ file: ICCameraFile, error: Error?, options: [String: Any], contextInfo: UnsafeMutableRawPointer?
    ) {
        guard let number = numbers[ObjectIdentifier(file)] else { return }
        if let error {
            let cancelled = (error as NSError).code == downloadWasCanceled
            send(["refused": number, "reason": cancelled ? "cancelled" : error.localizedDescription])
        } else if let name = options[ICDownloadOption.savedFilename.rawValue] as? String {
            send(["saved": number, "name": name])
        } else {
            send(["refused": number, "reason": "unnamed"])
        }
    }
    func didReceiveDownloadProgress(for file: ICCameraFile, downloadedBytes: off_t, maxBytes: off_t) {
        if let number = numbers[ObjectIdentifier(file)] {
            send(["progress": number, "done": downloadedBytes])
        }
    }
}

let cameras = Cameras()
func handle(_ line: Data) {
    guard let request = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] else {
        exit(2)
    }
    if let device = request["open"] as? String {
        cameras.open(device)
    } else if let item = request["thumbnail"] as? Int {
        cameras.thumbnail(item)
    } else if let item = request["save"] as? Int, let folder = request["folder"] as? String,
        let name = request["name"] as? String, folder.hasPrefix("/"), !name.contains("/")
    {
        cameras.save(item, folder: folder, name: name)
    } else if request["cancel"] as? Bool == true {
        cameras.cancel()
    }
}

Thread.detachNewThread {
    while let line = readLine(strippingNewline: true) {
        let data = Data(line.utf8)
        DispatchQueue.main.async { handle(data) }
    }
    DispatchQueue.main.async { exit(0) }
}
cameras.start()
RunLoop.main.run()
