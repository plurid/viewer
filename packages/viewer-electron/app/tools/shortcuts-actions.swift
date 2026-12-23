// Viewer's actions in the Shortcuts app, as an extension inside Viewer.app. Two hand Viewer what the
// shortcut gives them; two give a result back, read by the extension itself, with Viewer closed or
// open. None changes or removes a file. The extension runs in the macOS sandbox, apart from Viewer.
import AppIntents
import AppKit
import UniformTypeIdentifiers

enum ActionProblem: Error, CustomLocalizedStringResourceConvertible {
  case noFiles
  case tooManyFiles
  case noText
  case textTooLong
  case noViewer
  case refused
  case unreadable
  case locked
  case fileTooLarge
  case emptyFile
  case noFolder
  case noWords

  var localizedStringResource: LocalizedStringResource {
    switch self {
    case .noFiles: "Choose a file or folder on this Mac."
    case .tooManyFiles: "Viewer opens up to 100 files at a time."
    case .noText: "There is no text to open."
    case .textTooLong: "The text is too long for a new text in Viewer."
    case .noViewer: "The Viewer app could not be found."
    case .refused: "Viewer could not open the text."
    case .unreadable: "This kind of file has no text Viewer can read."
    case .locked: "This PDF needs a password. Open it in Viewer instead."
    case .fileTooLarge: "The file has too much text for a shortcut."
    case .emptyFile: "No text was found in the file."
    case .noFolder: "Choose a folder on this Mac."
    case .noWords: "Type what to look for."
    }
  }
}

/// Viewer.app, which holds this extension in its Contents/Extensions.
func containingViewer() throws -> URL {
  let app = Bundle.main.bundleURL
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()
  guard app.pathExtension == "app" else { throw ActionProblem.noViewer }
  return app
}

struct OpenInViewer: AppIntent {
  static let title: LocalizedStringResource = "Open in Viewer"
  static let description = IntentDescription("Opens files and folders in Viewer.")

  @Parameter(title: "Files", supportedTypeIdentifiers: ["public.item"])
  var files: [IntentFile]

  static var parameterSummary: some ParameterSummary {
    Summary("Open \(\.$files) in Viewer")
  }

  func perform() async throws -> some IntentResult {
    // Content made by an earlier action has no file of its own to open.
    let urls = files.compactMap(\.fileURL)
    guard !urls.isEmpty else { throw ActionProblem.noFiles }
    guard urls.count <= 100 else { throw ActionProblem.tooManyFiles }
    let viewer = try containingViewer()
    _ = try await NSWorkspace.shared.open(
      urls, withApplicationAt: viewer, configuration: NSWorkspace.OpenConfiguration())
    return .result()
  }
}

struct NewTextInViewer: AppIntent {
  static let title: LocalizedStringResource = "New Text in Viewer"
  static let description = IntentDescription(
    "Opens text in a new plane in Viewer, where you can edit it and save it as a file.")

  @Parameter(title: "Text")
  var text: String

  static var parameterSummary: some ParameterSummary {
    Summary("Open \(\.$text) as a new text in Viewer")
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    guard !text.isEmpty else { throw ActionProblem.noText }
    guard text.utf16.count <= 1_000_000 else { throw ActionProblem.textTooLong }
    // Viewer's own Services item, with a pasteboard of its own: the clipboard is not touched.
    let pasteboard = NSPasteboard.withUniqueName()
    defer { pasteboard.releaseGlobally() }
    pasteboard.setString(text, forType: .string)
    guard NSPerformService("New Text in Viewer", pasteboard) else { throw ActionProblem.refused }
    return .result()
  }
}

struct GetTextWithViewer: AppIntent {
  static let title: LocalizedStringResource = "Get Text with Viewer"
  static let description = IntentDescription(
    "Gets the text of a file: a text or code file, a PDF, a Word, RTF or OpenDocument file, or a picture or scan, which is read on this Mac."
  )

  @Parameter(title: "File", supportedTypeIdentifiers: ["public.item"])
  var file: IntentFile

  static var parameterSummary: some ParameterSummary {
    Summary("Get the text of \(\.$file)")
  }

  func perform() async throws -> some IntentResult & ReturnsValue<String> {
    let url = file.fileURL
    let scoped = url?.startAccessingSecurityScopedResource() ?? false
    defer { if scoped { url?.stopAccessingSecurityScopedResource() } }
    let type = file.type ?? UTType(filenameExtension: (file.filename as NSString).pathExtension)
    do {
      return .result(value: try fileText(file.data, type: type))
    } catch let problem as TextProblem {
      switch problem {
      case .tooLarge: throw ActionProblem.fileTooLarge
      case .unreadable: throw ActionProblem.unreadable
      case .locked: throw ActionProblem.locked
      case .noText: throw ActionProblem.emptyFile
      }
    }
  }
}

struct FindFilesWithViewer: AppIntent {
  static let title: LocalizedStringResource = "Find Files with Viewer"
  static let description = IntentDescription(
    "Finds files in a folder and the folders inside it, by their name or also by the text in them.")

  @Parameter(title: "Folder", supportedTypeIdentifiers: ["public.folder"])
  var folder: IntentFile

  @Parameter(title: "Words")
  var words: String

  @Parameter(title: "Look Inside Files", default: false)
  var contents: Bool

  @Parameter(title: "Limit", default: 100, inclusiveRange: (1, 1000))
  var limit: Int

  static var parameterSummary: some ParameterSummary {
    Summary("Find files with \(\.$words) in \(\.$folder)") {
      \.$contents
      \.$limit
    }
  }

  func perform() async throws -> some IntentResult & ReturnsValue<[IntentFile]> {
    guard !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      throw ActionProblem.noWords
    }
    guard let url = folder.fileURL else { throw ActionProblem.noFolder }
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    guard (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true else {
      throw ActionProblem.noFolder
    }
    let found = findFiles(in: url, words: words, contents: contents, limit: limit)
    return .result(value: found.map { IntentFile(fileURL: $0) })
  }
}

@main
struct ViewerActions: AppIntentsExtension {}
