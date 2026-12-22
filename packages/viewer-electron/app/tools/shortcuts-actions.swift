// Viewer's actions in the Shortcuts app, as an extension inside Viewer.app. Each hands Viewer what
// the shortcut gives it, and none returns, changes or removes a file. The extension runs in the
// macOS sandbox, apart from Viewer.
import AppIntents
import AppKit

enum ActionProblem: Error, CustomLocalizedStringResourceConvertible {
  case noFiles
  case tooManyFiles
  case noText
  case textTooLong
  case noViewer
  case refused

  var localizedStringResource: LocalizedStringResource {
    switch self {
    case .noFiles: "Choose a file or folder on this Mac."
    case .tooManyFiles: "Viewer opens up to 100 files at a time."
    case .noText: "There is no text to open."
    case .textTooLong: "The text is too long for a new text in Viewer."
    case .noViewer: "The Viewer app could not be found."
    case .refused: "Viewer could not open the text."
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

@main
struct ViewerActions: AppIntentsExtension {}
