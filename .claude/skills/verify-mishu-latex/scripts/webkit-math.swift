import AppKit
import WebKit

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

let args = CommandLine.arguments
if args.count != 9 { fail("usage: webkit-math <enter-url> <origin> <session-id> <out-dir> <width> <height> <wait-js> <facts-js>") }
let enterURL = URL(string: args[1])!
let origin = args[2]
let sessionId = args[3]
let outDir = args[4]
let width = CGFloat(Double(args[5])!)
let height = CGFloat(Double(args[6])!)
let waitJs = args[7]
let factsJs = args[8]

struct View {
  let name: String
  let js: String
}

let views = [
  View(name: "process", js: "(() => { const all = document.querySelectorAll('[data-testid=\"reasoning-row\"]'); all[all.length - 1].scrollIntoView({ block: 'start' }) })()"),
  View(name: "message-top", js: "(() => { const all = document.querySelectorAll('[data-testid=\"assistant-text\"]'); all[all.length - 1].scrollIntoView({ block: 'start' }) })()"),
  View(name: "message-middle", js: "(() => { const all = document.querySelectorAll('[data-testid=\"assistant-text\"]'); all[all.length - 1].scrollIntoView({ block: 'start' }); document.querySelector('[data-testid=\"transcript\"]').scrollTop += 640 })()"),
  View(name: "message-end", js: "(() => { const all = document.querySelectorAll('[data-testid=\"assistant-text\"]'); all[all.length - 1].scrollIntoView({ block: 'end' }) })()"),
]

final class Loaded: NSObject, WKNavigationDelegate {
  var onLoad: () -> Void = {}
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { onLoad() }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail("navigation failed: \(error)") }
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail("navigation failed: \(error)") }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: NSRect(x: -9000, y: -9000, width: width, height: height), styleMask: [.titled], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
configuration.websiteDataStore = WKWebsiteDataStore.nonPersistent()
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: configuration)
window.contentView = web
window.orderBack(nil)
let loaded = Loaded()
web.navigationDelegate = loaded

func evaluate(_ script: String, _ then: @escaping (Any?) -> Void) {
  web.evaluateJavaScript(script) { value, error in
    if let error { fail("script failed: \(error)") }
    then(value)
  }
}

func waitFor(_ script: String, tries: Int, _ then: @escaping () -> Void) {
  evaluate(script) { found in
    if found as? Bool == true { then() } else if tries == 0 { fail("timed out waiting for \(script)") } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { waitFor(script, tries: tries - 1, then) }
    }
  }
}

func snapshot(to path: String, _ then: @escaping (Int) -> Void) {
  let config = WKSnapshotConfiguration()
  config.snapshotWidth = NSNumber(value: Double(width))
  web.takeSnapshot(with: config) { image, error in
    guard let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) else {
      fail("snapshot failed: \(String(describing: error))")
    }
    try! png.write(to: URL(fileURLWithPath: path))
    then(rep.pixelsWide)
  }
}

var report: [String] = []

func capture(theme: String, index: Int, pixelsWide: Int, then: @escaping (Int) -> Void) {
  if index == views.count { then(pixelsWide); return }
  let view = views[index]
  evaluate(view.js) { _ in
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
      snapshot(to: "\(outDir)/webkit-\(view.name)-\(theme).png") { wide in capture(theme: theme, index: index + 1, pixelsWide: wide, then: then) }
    }
  }
}

func run(themes: [String]) {
  guard let theme = themes.first else {
    print("[" + report.joined(separator: ",") + "]")
    exit(0)
  }
  loaded.onLoad = {
    waitFor(waitJs, tries: 100) {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
        evaluate(factsJs) { facts in
          capture(theme: theme, index: 0, pixelsWide: 0) { wide in
            report.append("{\"theme\": \"\(theme)\", \"pixelsWide\": \(wide), \"width\": \(Int(width)), \"facts\": \(facts as? String ?? "null")}")
            run(themes: Array(themes.dropFirst()))
          }
        }
      }
    }
  }
  web.load(URLRequest(url: URL(string: "\(origin)/?theme=\(theme)#/sessions/\(sessionId)")!))
}

loaded.onLoad = {
  loaded.onLoad = {}
  run(themes: ["light", "dark"])
}
web.load(URLRequest(url: enterURL))
app.run()
