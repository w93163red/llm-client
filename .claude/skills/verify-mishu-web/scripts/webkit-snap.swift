import AppKit
import WebKit

struct Fail: Error { let message: String }

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

let args = CommandLine.arguments
if args.count < 8 { fail("usage: webkit-snap <url> <out.png> <width> <height> <wait-selector> <click-selector|-> <rect-selector>...") }
let url = URL(string: args[1])!
let out = args[2]
let width = CGFloat(Double(args[3])!)
let height = CGFloat(Double(args[4])!)
let waitSelector = args[5]
let clickSelector = args[6]
let rectSelectors = Array(args[7...])

final class Loaded: NSObject, WKNavigationDelegate {
  var onLoad: () -> Void = {}
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { onLoad() }
}

func literal(_ value: String) -> String {
  let data = try! JSONSerialization.data(withJSONObject: [value])
  let text = String(data: data, encoding: .utf8)!
  return String(text.dropFirst().dropLast())
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: NSRect(x: -9000, y: -9000, width: width, height: height), styleMask: [.titled], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
if let early = ProcessInfo.processInfo.environment["MISHU_SNAP_SCRIPT"] {
  configuration.userContentController.addUserScript(WKUserScript(source: early, injectionTime: .atDocumentStart, forMainFrameOnly: true))
}
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: configuration)
window.contentView = web
window.orderBack(nil)
let loaded = Loaded()
web.navigationDelegate = loaded

func evaluate(_ script: String, _ then: @escaping (Any?) -> Void) {
  web.evaluateJavaScript(script) { value, _ in then(value) }
}

func waitFor(_ selector: String, tries: Int, _ then: @escaping () -> Void) {
  evaluate("document.querySelector(\(literal(selector))) !== null") { found in
    if found as? Bool == true { then() } else if tries == 0 { fail("timed out waiting for \(selector)") } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { waitFor(selector, tries: tries - 1, then) }
    }
  }
}

func snapshot() {
  let rects = rectSelectors.map { "[...document.querySelectorAll(\(literal($0)))].map((e) => { const r = e.getBoundingClientRect(); return { selector: \(literal($0)), left: r.left, top: r.top, right: r.right, bottom: r.bottom } })" }
  evaluate("JSON.stringify([\(rects.joined(separator: ", "))].flat())") { json in
    let config = WKSnapshotConfiguration()
    config.snapshotWidth = NSNumber(value: Double(width))
    web.takeSnapshot(with: config) { image, error in
      guard let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) else {
        fail("snapshot failed: \(String(describing: error))")
      }
      try! png.write(to: URL(fileURLWithPath: out))
      print("{\"pixelsWide\": \(rep.pixelsWide), \"pixelsHigh\": \(rep.pixelsHigh), \"width\": \(Int(width)), \"rects\": \(json as? String ?? "[]")}")
      exit(0)
    }
  }
}

loaded.onLoad = {
  waitFor(waitSelector, tries: 50) {
    let afterClick = {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { snapshot() }
    }
    let scrollModes = [(prefix: "scroll:", block: "center"), (prefix: "start:", block: "start")]
    if clickSelector == "-" { afterClick() } else if let mode = scrollModes.first(where: { clickSelector.hasPrefix($0.prefix) }) {
      let target = literal(String(clickSelector.dropFirst(mode.prefix.count)))
      func scroll(_ remaining: Int) {
        evaluate("document.querySelector(\(target))?.scrollIntoView({ block: '\(mode.block)' })") { _ in
          if remaining == 0 { afterClick() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { scroll(remaining - 1) } }
        }
      }
      scroll(5)
    } else {
      evaluate("document.querySelector(\(literal(clickSelector))).click()") { _ in afterClick() }
    }
  }
}
web.load(URLRequest(url: url))
app.run()
