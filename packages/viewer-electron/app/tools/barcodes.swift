import CoreImage
import Darwin
import Foundation
import ImageIO
import Vision

// One read-only, disposable decoder: a PNG arrives on standard input and the codes Vision finds
// in it leave as JSON. It opens no file and no connection. The desktop owns the timeout.

// The reply is the only thing the desktop may read. A framework that prints on standard output
// (seen on macOS 26, after the reply) would otherwise end up inside it, so the reply keeps its
// own copy of the pipe and everything else written to standard output goes to standard error.
let replyDescriptor = dup(STDOUT_FILENO)
guard replyDescriptor >= 0, dup2(STDERR_FILENO, STDOUT_FILENO) >= 0 else { exit(2) }
let reply = FileHandle(fileDescriptor: replyDescriptor, closeOnDealloc: true)

var cpu = rlimit(rlim_cur: 20, rlim_max: 24)
guard setrlimit(RLIMIT_CPU, &cpu) == 0 else { exit(2) }
guard CommandLine.arguments.count == 1 else { exit(2) }

var input = Data()
do {
    while let chunk = try FileHandle.standardInput.read(upToCount: 1_048_576), !chunk.isEmpty {
        guard input.count + chunk.count <= 48 * 1024 * 1024 else { exit(2) }
        input.append(chunk)
    }
} catch { exit(3) }
guard let source = CGImageSourceCreateWithData(input as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
      let type = CGImageSourceGetType(source), type as String == "public.png",
      CGImageSourceGetCount(source) == 1,
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? NSNumber,
      let height = properties[kCGImagePropertyPixelHeight] as? NSNumber,
      width.intValue > 0, height.intValue > 0,
      width.intValue <= 8192, height.intValue <= 8192,
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { exit(3) }

let request = VNDetectBarcodesRequest()
do {
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
} catch { exit(4) }

let levels: [CIQRCodeDescriptor.ErrorCorrectionLevel: String] = [
    .levelL: "low", .levelM: "medium", .levelQ: "quartile", .levelH: "high",
]
var codes: [[String: Any]] = []
for observation in (request.results ?? []).prefix(256) {
    // Vision measures from the lower left corner; a picture is read from the top
    func point(_ value: CGPoint) -> [Double] {
        [Double(min(max(value.x, 0), 1)), Double(min(max(1 - value.y, 0), 1))]
    }
    var code: [String: Any] = [
        "symbology": observation.symbology.rawValue.replacingOccurrences(of: "VNBarcodeSymbology", with: ""),
        "corners": [
            point(observation.topLeft), point(observation.topRight),
            point(observation.bottomRight), point(observation.bottomLeft),
        ],
    ]
    if let text = observation.payloadStringValue, text.utf8.count <= 16_384 { code["text"] = text }
    if let data = observation.payloadData, data.count <= 16_384 { code["data"] = data.base64EncodedString() }
    if let descriptor = observation.barcodeDescriptor as? CIQRCodeDescriptor {
        code["version"] = descriptor.symbolVersion
        if let level = levels[descriptor.errorCorrectionLevel] { code["correction"] = level }
    }
    codes.append(code)
}
let result: [String: Any] = ["width": image.width, "height": image.height, "codes": codes]
guard let output = try? JSONSerialization.data(withJSONObject: result) else { exit(4) }
reply.write(output)
