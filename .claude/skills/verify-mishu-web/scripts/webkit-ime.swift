import AppKit
import WebKit

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

let usage = "usage: webkit-ime <url> <width> <height> <wait-selector> <init-js|-> <step>... where a step is wait:<ms>, mark:<text>, commit:<text>, key:<enter|shift-enter|cmd-enter|ctrl-enter>, eval:<label>=<js>, focus:<selector> or shot:<path>"
let args = CommandLine.arguments
if args.count < 7 { fail(usage) }
let url = URL(string: args[1])!
let width = CGFloat(Double(args[2])!)
let height = CGFloat(Double(args[3])!)
let waitSelector = args[4]
let initJs = args[5]
let steps = Array(args[6...])

func literal(_ value: String) -> String {
  let data = try! JSONSerialization.data(withJSONObject: [value])
  let text = String(data: data, encoding: .utf8)!
  return String(text.dropFirst().dropLast())
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: NSRect(x: -9000, y: -9000, width: width, height: height), styleMask: [.titled], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
if initJs != "-" {
  configuration.userContentController.addUserScript(WKUserScript(source: initJs, injectionTime: .atDocumentStart, forMainFrameOnly: true))
}
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: configuration)
window.contentView = web
window.orderBack(nil)
window.makeFirstResponder(web)

final class Loaded: NSObject, WKNavigationDelegate {
  var onLoad: () -> Void = {}
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { onLoad() }
}
let loaded = Loaded()
web.navigationDelegate = loaded

typealias SetMarked = @convention(c) (AnyObject, Selector, Any, NSRange, NSRange) -> Void
typealias InsertText = @convention(c) (AnyObject, Selector, Any, NSRange) -> Void

let anywhere = NSRange(location: NSNotFound, length: 0)

func setMarked(_ text: String) {
  let sel = NSSelectorFromString("setMarkedText:selectedRange:replacementRange:")
  guard web.responds(to: sel), let imp = web.method(for: sel) else { fail("the web view has no setMarkedText") }
  unsafeBitCast(imp, to: SetMarked.self)(web, sel, text, NSRange(location: text.utf16.count, length: 0), anywhere)
}

func commit(_ text: String) {
  let sel = NSSelectorFromString("insertText:replacementRange:")
  guard web.responds(to: sel), let imp = web.method(for: sel) else { fail("the web view has no insertText") }
  unsafeBitCast(imp, to: InsertText.self)(web, sel, text, anywhere)
}

func press(_ spec: String) {
  var flags: NSEvent.ModifierFlags = []
  if spec.hasPrefix("shift-") { flags.insert(.shift) }
  if spec.hasPrefix("cmd-") { flags.insert(.command) }
  if spec.hasPrefix("ctrl-") { flags.insert(.control) }
  for down in [true, false] {
    let event = NSEvent.keyEvent(with: down ? .keyDown : .keyUp, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, characters: "\r", charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36)!
    if down { web.keyDown(with: event) } else { web.keyUp(with: event) }
  }
}

func run(_ index: Int) {
  if index == steps.count { exit(0) }
  let step = steps[index]
  let next = { run(index + 1) }
  let colon = step.firstIndex(of: ":")!
  let verb = String(step[..<colon])
  let rest = String(step[step.index(after: colon)...])
  switch verb {
  case "wait": DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(rest)!), execute: next)
  case "mark": setMarked(rest); next()
  case "commit": commit(rest); next()
  case "key": press(rest); next()
  case "focus": web.evaluateJavaScript("document.querySelector(\(literal(rest))).focus()") { _, _ in next() }
  case "eval":
    let eq = rest.firstIndex(of: "=")!
    let label = String(rest[..<eq])
    let js = String(rest[rest.index(after: eq)...])
    web.evaluateJavaScript("JSON.stringify(\(js))") { value, error in
      if let error { fail("eval \(label) failed: \(error)") }
      print("\(label)=\(value as? String ?? "null")")
      next()
    }
  case "shot":
    let config = WKSnapshotConfiguration()
    config.snapshotWidth = NSNumber(value: Double(width))
    web.takeSnapshot(with: config) { image, error in
      guard let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) else {
        fail("snapshot failed: \(String(describing: error))")
      }
      try! png.write(to: URL(fileURLWithPath: rest))
      print("shot=\"\(rep.pixelsWide)x\(rep.pixelsHigh)\"")
      next()
    }
  default: fail("unknown step \(step)")
  }
}

func waitFor(_ selector: String, tries: Int, _ then: @escaping () -> Void) {
  web.evaluateJavaScript("document.querySelector(\(literal(selector))) !== null") { found, _ in
    if found as? Bool == true { then() } else if tries == 0 { fail("timed out waiting for \(selector)") } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { waitFor(selector, tries: tries - 1, then) }
    }
  }
}

loaded.onLoad = { waitFor(waitSelector, tries: 50) { run(0) } }
web.load(URLRequest(url: url))
app.run()
