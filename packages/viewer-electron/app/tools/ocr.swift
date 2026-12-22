import Foundation
import PDFKit
import Vision
import AppKit
import ImageIO
// The reply is the only thing the desktop may read. A framework that prints on standard output
// would otherwise end up inside it, so the reply keeps its own copy of the pipe and everything
// else written to standard output goes to standard error.
let replyDescriptor = dup(STDOUT_FILENO)
guard replyDescriptor >= 0, dup2(STDERR_FILENO, STDOUT_FILENO) >= 0 else { exit(1) }
let reply = FileHandle(fileDescriptor: replyDescriptor, closeOnDealloc: true)

/// The next `count` bytes of standard input, or nothing once it ends.
func input(_ count: Int) -> Data? {
    var data = Data(capacity: count)
    while data.count < count {
        guard let chunk = try? FileHandle.standardInput.read(upToCount: min(count - data.count, 1_000_000)),
            !chunk.isEmpty
        else { return nil }
        data.append(chunk)
    }
    return data
}

/// The lines of text in a picture: `[text, x, y, width, height]`, from its top-left corner, 0 to 1.
func lines(_ image: CGImage) throws -> [[Any]] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.preferBackgroundProcessing = true
    request.automaticallyDetectsLanguage = true
    try VNImageRequestHandler(cgImage: image).perform([request])
    return (request.results ?? []).prefix(5000).compactMap { found in
        guard let text = found.topCandidates(1).first?.string else { return nil }
        let box = found.boundingBox.intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
        guard !box.isNull else { return nil }
        let place = [box.minX, 1 - box.maxY, box.width, box.height]
        return [text] + place.map { (Double($0) * 10000).rounded() / 10000 }
    }
}

/// A picture as it shows, turned as its camera says, no larger than reading needs.
func picture(_ data: Data) -> CGImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    return CGImageSourceCreateThumbnailAtIndex(
        source, CGImageSourceGetPrimaryImageIndex(source),
        [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 3072,
        ] as CFDictionary)
}

/// Reads one file after another until standard input ends, so the text recognizer loads once.
/// Asked: `P` (PDF) or `I` (picture), the size as four bytes, most significant first, then the file.
/// Answered, one JSON line each: `{"pages":[{"page","lines"}],"count"}` or `{"error"}`.
func serve() {
    while let head = input(5) {
        let size = head.dropFirst().reduce(0) { $0 << 8 | Int($1) }
        guard size <= 64_000_000, let data = input(size) else { return }
        autoreleasepool {
            var pages: [[String: Any]] = []
            var count = 0
            if head.first == UInt8(ascii: "P") {
                if let document = PDFDocument(data: data), !document.isLocked {
                    count = document.pageCount
                    for index in 0..<min(count, 16) {
                        autoreleasepool {
                            guard let page = document.page(at: index) else { return }
                            let image = page.thumbnail(of: NSSize(width: 2048, height: 2048), for: .cropBox)
                            if let drawn = image.cgImage(forProposedRect: nil, context: nil, hints: nil),
                                let found = try? lines(drawn)
                            {
                                pages.append(["page": index + 1, "lines": found])
                            }
                        }
                    }
                }
            } else if let image = picture(data) {
                count = 1
                // an icon or a thumbnail holds no text worth a search
                let small = min(image.width, image.height) < 64
                if let found = small ? [] : try? lines(image) { pages.append(["page": 1, "lines": found]) }
            }
            let answer: [String: Any] =
                count > 0 && !pages.isEmpty ? ["pages": pages, "count": count] : ["error": "unreadable"]
            if var line = try? JSONSerialization.data(withJSONObject: answer) {
                line.append(10)
                reply.write(line)
            }
        }
    }
}

let arguments = CommandLine.arguments
if arguments.count < 2 { exit(1) }
if arguments[1] == "serve" {
    serve()
    exit(0)
}
// The Store channel passes document bytes from the process holding its native
// folder grant. The inherited helper sandbox does not need to open that path.
let document: PDFDocument?
if arguments[1] == "-" {
    var input = Data()
    do {
        while let chunk = try FileHandle.standardInput.read(upToCount: 1_000_000), !chunk.isEmpty {
            if input.count + chunk.count > 64_000_000 { exit(3) }
            input.append(chunk)
        }
    } catch { exit(3) }
    document = PDFDocument(data: input)
} else {
    document = PDFDocument(url: URL(fileURLWithPath: arguments[1]))
}
guard let document = document else { exit(2) }
let count = min(document.pageCount, min(Int(arguments.count > 2 ? arguments[2] : "16") ?? 16, 64))
var pages: [[String: Any]] = []
for index in 0..<count {
    guard let page = document.page(at: index) else { continue }
    let image = page.thumbnail(of: NSSize(width: 2048, height: 2048), for: .mediaBox)
    guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { continue }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    do {
        try VNImageRequestHandler(cgImage: cgImage).perform([request])
        let text = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
        pages.append(["page": index + 1, "text": text])
    } catch { pages.append(["page": index + 1, "text": ""]) }
}
let data = try JSONSerialization.data(withJSONObject: pages)
reply.write(data)
