// Runs the reading behind Viewer's Shortcuts actions as a plain program, for
// tests/shortcuts-results.test.ts: `text <file>` or `find <folder> <words> <contents> <limit>`.
import Foundation
import UniformTypeIdentifiers

let arguments = CommandLine.arguments
var answer: [String: Any] = [:]
if arguments[1] == "text" {
  let file = URL(fileURLWithPath: arguments[2])
  do {
    answer["text"] = try fileText(
      Data(contentsOf: file), type: UTType(filenameExtension: file.pathExtension))
  } catch let problem as TextProblem {
    answer["problem"] = "\(problem)"
  }
} else {
  let folder = URL(fileURLWithPath: arguments[2])
  answer["files"] = findFiles(
    in: folder, words: arguments[3], contents: arguments[4] == "true", limit: Int(arguments[5])!
  ).map { $0.path.components(separatedBy: "/\(folder.lastPathComponent)/").last! }
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: answer))
