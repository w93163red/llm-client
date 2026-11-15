import AppKit
import WebKit

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

let usage = "usage: webkit-menu <url> <width> <height> <wait-selector> <step>... where a step is wait:<ms>, rightclick:<selector>[@dx,dy], rightclickat:<x>,<y>, key:<shift-f10|escape|down|up|enter|tab>, eval:<label>=<js>, shot:<path> or native:<label>"
let args = CommandLine.arguments
if args.count < 6 { fail(usage) }
let url = URL(string: args[1])!
let width = CGFloat(Double(args[2])!)
let height = CGFloat(Double(args[3])!)
let waitSelector = args[4]
let steps = Array(args[5...])

func literal(_ value: String) -> String {
  let data = try! JSONSerialization.data(withJSONObject: [value])
  let text = String(data: data, encoding: .utf8)!
  return String(text.dropFirst().dropLast())
}

final class Probe: WKWebView {
  var opened: [[String]] = []
  override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
    opened.append(menu.items.filter { !$0.isSeparatorItem }.map { $0.title })
    let timer = Timer(timeInterval: 0.25, repeats: false) { _ in menu.cancelTracking() }
    RunLoop.main.add(timer, forMode: .common)
    super.willOpenMenu(menu, with: event)
  }
}

final class Loaded: NSObject, WKNavigationDelegate {
  var onLoad: () -> Void = {}
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { onLoad() }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: NSRect(x: -9000, y: -9000, width: width, height: height), styleMask: [.titled], backing: .buffered, defer: false)
let web = Probe(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: WKWebViewConfiguration())
window.contentView = web
window.orderBack(nil)
window.makeFirstResponder(web)
let loaded = Loaded()
web.navigationDelegate = loaded

func mouse(_ type: NSEvent.EventType, at point: NSPoint) -> NSEvent {
  NSEvent.mouseEvent(with: type, location: web.convert(point, to: nil), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
}

func rightClick(at point: NSPoint, then next: @escaping () -> Void) {
  web.rightMouseDown(with: mouse(.rightMouseDown, at: point))
  web.rightMouseUp(with: mouse(.rightMouseUp, at: point))
  DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: next)
}

let keys: [String: (code: UInt16, chars: String, flags: NSEvent.ModifierFlags)] = [
  "shift-f10": (109, "\u{F70D}", [.shift]),
  "escape": (53, "\u{1B}", []),
  "down": (125, "\u{F701}", []),
  "up": (126, "\u{F700}", []),
  "enter": (36, "\r", []),
  "tab": (48, "\t", []),
]

func press(_ name: String) {
  guard let key = keys[name] else { fail("unknown key \(name)") }
  for down in [true, false] {
    let event = NSEvent.keyEvent(with: down ? .keyDown : .keyUp, location: .zero, modifierFlags: key.flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, characters: key.chars, charactersIgnoringModifiers: key.chars, isARepeat: false, keyCode: key.code)!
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
  case "key": press(rest); DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: next)
  case "native":
    let json = String(data: try! JSONSerialization.data(withJSONObject: web.opened), encoding: .utf8)!
    print("\(rest)=\(json)")
    web.opened = []
    next()
  case "rightclickat":
    let parts = rest.split(separator: ",").map { Double($0)! }
    rightClick(at: NSPoint(x: parts[0], y: parts[1]), then: next)
  case "rightclick":
    var selector = rest
    var dx = 0.0
    var dy = 0.0
    if let at = rest.lastIndex(of: "@") {
      selector = String(rest[..<at])
      let offset = rest[rest.index(after: at)...].split(separator: ",").map { Double($0)! }
      dx = offset[0]
      dy = offset[1]
    }
    web.evaluateJavaScript("(() => { const el = document.querySelector(\(literal(selector))); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) })()") { value, _ in
      guard let json = value as? String, let data = json.data(using: .utf8), let point = try? JSONSerialization.jsonObject(with: data) as? [String: Double] else { fail("no element for \(selector)") }
      rightClick(at: NSPoint(x: point["x"]! + dx, y: point["y"]! + dy), then: next)
    }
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

loaded.onLoad = { waitFor(waitSelector, tries: 60) { DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { run(0) } } }
web.load(URLRequest(url: url))
app.run()
