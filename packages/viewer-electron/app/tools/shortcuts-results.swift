// What Viewer's Shortcuts actions give back: the text of a file, and the files a search finds. Both
// only read, and only what the shortcut handed them. Nothing here knows about App Intents, so
// tests/native/shortcuts-results.ts can run it as a plain program.
import AppKit
import Foundation
import ImageIO
import PDFKit
import UniformTypeIdentifiers
import Vision

enum TextProblem: Error, Equatable {
  case tooLarge
  case unreadable
  case locked
  case noText
}

enum ResultLimits {
  static let file = 200_000_000
  static let text = 5_000_000
  static let scannedPages = 50
  static let found = 1000
  static let visited = 200_000
  static let searchedFile = 10_000_000
}

/// Text in the encodings a file is likely to be in. A file with a zero byte is not text, unless it
/// says it is UTF-16.
func plainText(_ data: Data) -> String? {
  if data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF]) {
    return String(data: data, encoding: .utf16)
  }
  if data.prefix(8192).contains(0) { return nil }
  if let text = String(data: data, encoding: .utf8) {
    return text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
  }
  return String(data: data, encoding: .windowsCP1252)
}

func recognizedText(_ image: CGImage) throws -> String {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  request.automaticallyDetectsLanguage = true
  try VNImageRequestHandler(cgImage: image).perform([request])
  return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    .joined(separator: "\n")
}

/// A picture turned as its camera says, no larger than reading needs.
private func picture(_ data: Data) -> CGImage? {
  guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
  return CGImageSourceCreateThumbnailAtIndex(
    source, CGImageSourceGetPrimaryImageIndex(source),
    [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 4096,
    ] as CFDictionary)
}

/// Each page's own text, or what is read from its picture when it has none, as in a scan.
private func documentText(_ data: Data) throws -> String {
  guard let document = PDFDocument(data: data) else { throw TextProblem.unreadable }
  guard !document.isLocked else { throw TextProblem.locked }
  var pages: [String] = []
  var scanned = 0
  var length = 0
  for index in 0..<document.pageCount {
    try autoreleasepool {
      guard let page = document.page(at: index) else { return }
      var text = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if text.isEmpty, scanned < ResultLimits.scannedPages {
        scanned += 1
        let drawn = page.thumbnail(of: NSSize(width: 2048, height: 2048), for: .cropBox)
        if let image = drawn.cgImage(forProposedRect: nil, context: nil, hints: nil) {
          text = try recognizedText(image)
        }
      }
      if !text.isEmpty { pages.append(text) }
      length += text.count
    }
    if length > ResultLimits.text { throw TextProblem.tooLarge }
  }
  return pages.joined(separator: "\n\n")
}

/// Word, RTF and OpenDocument files. HTML is left as its source: reading it as a page could ask the
/// network for what it links to.
private let richTypes: [(UTType, NSAttributedString.DocumentType)] = [
  (.rtf, .rtf),
  (UTType("org.openxmlformats.wordprocessingml.document") ?? .rtf, .officeOpenXML),
  (UTType("com.microsoft.word.doc") ?? .rtf, .docFormat),
  (UTType("org.oasis-open.opendocument.text") ?? .rtf, .openDocument),
]

func fileText(_ data: Data, type: UTType?) throws -> String {
  guard data.count <= ResultLimits.file else { throw TextProblem.tooLarge }
  var text: String?
  if type?.conforms(to: .pdf) == true || data.starts(with: Data("%PDF-".utf8)) {
    text = try documentText(data)
  } else if type?.conforms(to: .image) == true, type?.conforms(to: .svg) != true {
    guard let image = picture(data) else { throw TextProblem.unreadable }
    text = try recognizedText(image)
  } else if let rich = richTypes.first(where: { type?.conforms(to: $0.0) == true }) {
    text = try? NSAttributedString(
      data: data, options: [.documentType: rich.1], documentAttributes: nil
    ).string
  } else {
    text = plainText(data)
  }
  guard let text else { throw TextProblem.unreadable }
  guard text.count <= ResultLimits.text else { throw TextProblem.tooLarge }
  guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
    throw TextProblem.noText
  }
  return text
}

/// Every word of `words` is in `text`, whatever its case and accents, in any order.
private func holds(_ text: String, _ words: [String]) -> Bool {
  words.allSatisfy {
    text.range(of: $0, options: [.caseInsensitive, .diacriticInsensitive]) != nil
  }
}

/// The files in a folder and below whose name holds every word, or, with `contents`, whose text
/// does. Hidden files, the insides of apps and other bundles, and links are left out; a file that
/// is only in the cloud is matched by its name and never downloaded.
func findFiles(in folder: URL, words: String, contents: Bool, limit: Int) -> [URL] {
  let wanted = words.split(whereSeparator: \.isWhitespace).map(String.init)
  guard !wanted.isEmpty, limit > 0 else { return [] }
  let keys: Set<URLResourceKey> = [
    .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey, .contentTypeKey,
    .ubiquitousItemDownloadingStatusKey,
  ]
  guard
    let items = FileManager.default.enumerator(
      at: folder, includingPropertiesForKeys: Array(keys),
      options: [.skipsHiddenFiles, .skipsPackageDescendants], errorHandler: { _, _ in true })
  else { return [] }
  var found: [URL] = []
  var visited = 0
  for case let file as URL in items {
    visited += 1
    if visited > ResultLimits.visited || Task.isCancelled { break }
    let matches = autoreleasepool { () -> Bool in
      guard let values = try? file.resourceValues(forKeys: keys), values.isRegularFile == true,
        values.isSymbolicLink != true
      else { return false }
      if holds(file.lastPathComponent, wanted) { return true }
      let status = values.ubiquitousItemDownloadingStatus
      guard contents, status == nil || status != .notDownloaded,
        let size = values.fileSize, size > 0, size <= ResultLimits.searchedFile,
        // reading every picture and scan would take minutes: Get Text does that for one file
        values.contentType?.conforms(to: .image) != true,
        let data = try? Data(contentsOf: file, options: .mappedIfSafe)
      else { return false }
      if data.starts(with: Data("%PDF-".utf8)) {
        return holds(PDFDocument(data: data)?.string ?? "", wanted)
      }
      return holds((try? fileText(data, type: values.contentType)) ?? "", wanted)
    }
    if matches { found.append(file) }
    if found.count >= min(limit, ResultLimits.found) { break }
  }
  return found.sorted {
    $0.path.localizedStandardCompare($1.path) == .orderedAscending
  }
}
