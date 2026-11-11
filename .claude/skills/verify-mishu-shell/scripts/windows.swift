import CoreGraphics
import Foundation

let pid = Int(CommandLine.arguments[1]) ?? 0
let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] ?? []
for window in list where (window["kCGWindowOwnerPID"] as? Int) == pid {
  let bounds = window["kCGWindowBounds"] as? [String: Any] ?? [:]
  let width = bounds["Width"] as? Int ?? 0
  let height = bounds["Height"] as? Int ?? 0
  let onscreen = (window["kCGWindowIsOnscreen"] as? Int ?? 0) == 1
  let layer = window["kCGWindowLayer"] as? Int ?? -1
  if onscreen && layer == 0 {
    print("ONSCREEN \(width) \(height)")
  } else {
    print("other \(width) \(height) layer \(layer)")
  }
}
