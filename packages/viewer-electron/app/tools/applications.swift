import AppKit
import Foundation
import UniformTypeIdentifiers

struct Application: Codable {
    let path: String
    let name: String
    let `default`: Bool
}
struct Choices: Encodable {
    let applications: [Application]
    let defaultName: String?
    /// The kind every file shares, as macOS names it: what Always Open With changes.
    let kind: String?
    let supported = true
}
struct DefaultChange: Encodable { let previous: Application? }

func applicationName(_ url: URL) -> String {
    let bundle = Bundle(url: url)
    return bundle?.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
        ?? bundle?.object(forInfoDictionaryKey: "CFBundleName") as? String
        ?? url.deletingPathExtension().lastPathComponent
}
func failure(_ message: String) -> NSError {
    NSError(domain: "Viewer", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
}
/// The one type all the files are, when it is a type an app can be the default for: not a folder,
/// an app or another bundle, nor a file whose type says nothing about it.
func sharedType(_ paths: [String]) -> UTType? {
    var shared: UTType?
    for path in paths {
        let values = try? URL(fileURLWithPath: path).resourceValues(forKeys: [.contentTypeKey, .isDirectoryKey])
        guard let type = values?.contentType, values?.isDirectory != true else { return nil }
        if let shared, shared != type { return nil }
        shared = type
    }
    guard let shared, ![UTType.data, .item, .content, .unixExecutable, .executable, .symbolicLink].contains(shared)
    else { return nil }
    return shared
}
struct TerminalApplication: Encodable { let path: String; let name: String; let running: Bool }
if CommandLine.arguments.contains("--terminals") {
    let workspace = NSWorkspace.shared
    let running = Set(workspace.runningApplications.compactMap { $0.bundleIdentifier })
    let ids = ["com.googlecode.iterm2", "com.apple.Terminal", "com.mitchellh.ghostty", "net.kovidgoyal.kitty", "com.github.wez.wezterm", "org.alacritty"]
    let apps = ids.compactMap { id -> TerminalApplication? in
        guard let url = workspace.urlForApplication(withBundleIdentifier: id) else { return nil }
        let bundle = Bundle(url: url)
        let name = bundle?.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? bundle?.object(forInfoDictionaryKey: "CFBundleName") as? String ?? url.deletingPathExtension().lastPathComponent
        return TerminalApplication(path: url.path, name: name, running: running.contains(id))
    }
    FileHandle.standardOutput.write(try! JSONEncoder().encode(apps))
    exit(0)
}
do {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    let paths = try JSONDecoder().decode([String].self, from: data)
    guard !paths.isEmpty, paths.count <= 2000 else {
        throw NSError(domain: "Viewer", code: 1, userInfo: [NSLocalizedDescriptionKey: "Select files to open."])
    }
    let workspace = NSWorkspace.shared
    if let flag = CommandLine.arguments.firstIndex(of: "--default") {
        guard CommandLine.arguments.indices.contains(flag + 1) else { throw failure("Choose an application.") }
        let app = URL(fileURLWithPath: CommandLine.arguments[flag + 1])
        guard let type = sharedType(paths) else { throw failure("These files are not all of one kind.") }
        let previous = workspace.urlForApplication(toOpen: type)
        var finished = false
        var refusal: Error?
        // macOS asks the person first for some kinds, such as web pages
        workspace.setDefaultApplication(at: app, toOpen: type) { error in
            refusal = error
            finished = true
        }
        while !finished { RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.1)) }
        if let refusal { throw refusal }
        guard workspace.urlForApplication(toOpen: type)?.standardizedFileURL == app.standardizedFileURL else {
            throw failure("macOS kept the app it had for this kind of file.")
        }
        let change = DefaultChange(previous: previous.map {
            Application(path: $0.path, name: applicationName($0), default: false)
        })
        FileHandle.standardOutput.write(try JSONEncoder().encode(change))
        exit(0)
    }
    var common: Set<URL>?
    var defaults = Set<URL>()
    var defaultCount = 0
    for path in paths {
        let file = URL(fileURLWithPath: path)
        let apps = Set(workspace.urlsForApplications(toOpen: file))
        common = common.map { $0.intersection(apps) } ?? apps
        if let app = workspace.urlForApplication(toOpen: file) {
            defaults.insert(app)
            defaultCount += 1
        }
    }
    let defaultApp = defaults.count == 1 && defaultCount == paths.count ? defaults.first : nil
    let applications = Array(common ?? []).map {
        Application(path: $0.path, name: applicationName($0), default: $0 == defaultApp)
    }.sorted {
        if $0.default != $1.default { return $0.default }
        return $0.name.localizedStandardCompare($1.name) == .orderedAscending
    }
    let type = sharedType(paths)
    let suffix = Set(paths.map { URL(fileURLWithPath: $0).pathExtension.lowercased() })
    let kind = type.map { type in
        type.localizedDescription ?? (suffix.count == 1 && suffix.first != "" ? ".\(suffix.first!) file" : "file")
    }
    let result = Choices(
        applications: Array(applications.prefix(128)), defaultName: defaultApp.map(applicationName), kind: kind)
    FileHandle.standardOutput.write(try JSONEncoder().encode(result))
} catch {
    FileHandle.standardError.write(Data(error.localizedDescription.utf8))
    exit(1)
}
