import Darwin
import Foundation
import NetFS

// viewer-webdav-mount: Viewer runs it once for each Connect to Server click on an https:// address.
// The address arrives on standard input as {"address": "…"}; one reply leaves on standard output:
// {"mounted": "<mount point>"}, {"already": "<mount point>"} or {"failed": <NetFS status>}. NetFS
// and the Keychain ask for the name and password in the system's own window and keep them; neither
// passes through here, and nothing here is written to disk. Viewer owns the deadline: SIGTERM
// cancels the request, as Viewer's exit does.

// The reply is the only thing Viewer reads. A framework that prints on standard output would
// otherwise end up inside it, so the reply keeps its own copy of the pipe.
let replyDescriptor = dup(STDOUT_FILENO)
guard replyDescriptor >= 0, dup2(STDERR_FILENO, STDOUT_FILENO) >= 0 else { exit(2) }
guard CommandLine.arguments.count == 1 else { exit(2) }

func reply(_ value: [String: Any]) -> Never {
    if var data = try? JSONSerialization.data(withJSONObject: value) {
        data.append(0x0a)
        data.withUnsafeBytes { bytes in _ = write(replyDescriptor, bytes.baseAddress, bytes.count) }
    }
    exit(0)
}

var input = Data()
while let chunk = try? FileHandle.standardInput.read(upToCount: 4096), !chunk.isEmpty {
    input.append(chunk)
    guard input.count <= 4096 else { exit(2) }
}
guard let request = (try? JSONSerialization.jsonObject(with: input)) as? [String: Any],
      request.count == 1,
      let address = request["address"] as? String,
      let url = URL(string: address),
      let host = url.host, !host.isEmpty,
      url.user == nil, url.password == nil, url.query == nil, url.fragment == nil
else { exit(2) }

// Only https: a password and the files would otherwise cross the network unencrypted. The gated
// spike (tests/remote-webdav-netfs.test.ts) compiles its own copy with this flag to mount a
// throwaway http:// server on this Mac's loopback without any window; the product never has it.
#if VIEWER_WEBDAV_LOOPBACK_TEST
let loopback = ["127.0.0.1", "::1", "localhost"].contains(host.lowercased())
guard url.scheme?.lowercased() == "https" || (url.scheme?.lowercased() == "http" && loopback)
else { exit(2) }
#else
guard url.scheme?.lowercased() == "https" else { exit(2) }
#endif

/// What two spellings of one WebDAV folder share: scheme, host, port and path, without a trailing
/// slash. A mount's source is the address it was mounted from, as NetFS recorded it.
func folderKey(_ url: URL) -> String? {
    guard let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased(), !host.isEmpty
    else { return nil }
    let port = url.port ?? (scheme == "https" ? 443 : 80)
    var path = url.path
    while path.hasSuffix("/") { path.removeLast() }
    return "\(scheme)://\(host):\(port)\(path)"
}

func text<T>(_ field: inout T) -> String {
    withUnsafeBytes(of: &field) { bytes in
        String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    }
}

/// The mount point of this account's WebDAV mount of the same folder, if there is one. Cached
/// kernel data only, so a server that stopped answering cannot hold the reply.
func existingMount(of target: String) -> String? {
    var mounts: UnsafeMutablePointer<statfs>?
    let count = getmntinfo(&mounts, MNT_NOWAIT)
    guard count > 0, count <= 2048, let mounts else { return nil }
    for index in 0..<Int(count) {
        var mount = mounts[index]
        guard mount.f_owner == getuid(), text(&mount.f_fstypename) == "webdav",
              let source = URL(string: text(&mount.f_mntfromname)),
              folderKey(source) == target
        else { continue }
        let point = text(&mount.f_mntonname)
        if point.hasPrefix("/") { return point }
    }
    return nil
}

guard let target = folderKey(url) else { exit(2) }
// Already mounted: Viewer opens it rather than asking the server again.
if let point = existingMount(of: target) { reply(["already": point]) }

let openOptions = NSMutableDictionary()
#if VIEWER_WEBDAV_LOOPBACK_TEST
// unattended: a question would wait for a person who is not there
openOptions[kNAUIOptionKey] = kNAUIOptionNoUI
openOptions[kNetFSAllowLoopbackKey] = true
// no one is there to sign in: the throwaway server takes anyone, and without this NetFS, which may
// not ask, answers -6600 before it tries
openOptions[kNetFSUseGuestKey] = true
#else
// the system's sign-in window, with its Keychain choice; this process never sees what is typed
openOptions[kNAUIOptionKey] = kNAUIOptionAllowUI
#endif
let mountOptions = NSMutableDictionary()

var pending: AsyncRequestID?
let status = NetFSMountURLAsync(
    url as CFURL, nil, nil, nil, openOptions, mountOptions, &pending, DispatchQueue.main
) { status, _, mountpoints in
    let points = (mountpoints as NSArray?) as? [String] ?? []
    if status == 0, let point = points.first, point.hasPrefix("/") { reply(["mounted": point]) }
    // NetFS reports a folder that is already mounted as success without a mount point, or as EEXIST
    if status == 0 || status == EEXIST, let point = existingMount(of: target) {
        reply(["already": point])
    }
    reply(["failed": Int(status == 0 ? EIO : status)])
}
if status != 0 { reply(["failed": Int(status)]) }

func cancel() -> Never {
    if let pending { _ = NetFSMountURLCancel(pending) }
    exit(1)
}
// Viewer's Cancel, its deadline or its exit ends the request, and the system's sign-in window with it.
signal(SIGTERM, SIG_IGN)
let termination = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termination.setEventHandler { cancel() }
termination.resume()
let parent = DispatchSource.makeProcessSource(identifier: getppid(), eventMask: .exit, queue: .main)
parent.setEventHandler { cancel() }
parent.resume()
// Viewer gives up after two minutes; this is the backstop should it never say so.
DispatchQueue.main.asyncAfter(deadline: .now() + 150) { cancel() }
dispatchMain()
