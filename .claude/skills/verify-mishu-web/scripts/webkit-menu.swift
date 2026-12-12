import AppKit
import WebKit

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

setvbuf(stdout, nil, _IOLBF, 0)

let usage = "usage: webkit-menu <url> <width> <height> <wait-selector> <step>... where a step is wait:<ms>, rightclick:<selector>[@dx,dy], rightclickat:<x>,<y>, key:<name>, eval:<label>=<js>, shot:<path>, native:<label>, hover:<selector>[@dx,dy], press:<selector>[@dx,dy], moveby:<dx>,<dy>, release or dblclick:<selector>[@dx,dy]; drag:<selector>@<dx>,<dy> is press, six moves and release from the element's centre; reload:<wait-selector> reloads the page; dragfrom:<selector>@<fx>,<fy>@<dx>,<dy> presses at an offset from the centre; posts:<label> prints what the page posted to the shell (the environment variable WEBKIT_SHELL=1 registers the handler the macOS shell has); the environment variable WEBKIT_VISIBLE=1 puts the window on screen so requestAnimationFrame runs (the page is visible); the environment variable WEBKIT_DPR=2 runs the page at a device scale factor of 2"
let args = CommandLine.arguments
if args.count < 6 { fail(usage) }
let url = URL(string: args[1])!
let width = CGFloat(Double(args[2])!)
let height = CGFloat(Double(args[3])!)
let waitSelector = args[4]
let steps = Array(args[5...])
let scale = CGFloat(Double(ProcessInfo.processInfo.environment["WEBKIT_DPR"] ?? "1") ?? 1)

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

final class Bridge: NSObject, WKScriptMessageHandler {
  var posts: [String] = []
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { posts.append(String(describing: message.body)) }
}

final class Loaded: NSObject, WKNavigationDelegate {
  var onLoad: () -> Void = {}
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { onLoad() }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let onScreen = ProcessInfo.processInfo.environment["WEBKIT_VISIBLE"] == "1"
let window = NSWindow(contentRect: NSRect(x: onScreen ? 0 : -9000, y: onScreen ? 0 : -9000, width: width, height: height), styleMask: [.titled], backing: .buffered, defer: false)
let bridge = Bridge()
let configuration = WKWebViewConfiguration()
if ProcessInfo.processInfo.environment["WEBKIT_SHELL"] == "1" {
  configuration.userContentController.add(bridge, name: "external")
}
let web = Probe(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: configuration)
window.contentView = web
if onScreen {
  app.setActivationPolicy(.regular)
  window.makeKeyAndOrderFront(nil)
  app.activate(ignoringOtherApps: true)
} else { window.orderBack(nil) }
window.makeFirstResponder(web)
if scale != 1 {
  let setter = NSSelectorFromString("_setOverrideDeviceScaleFactor:")
  guard web.responds(to: setter) else { fail("this WebKit has no _setOverrideDeviceScaleFactor:") }
  typealias SetScale = @convention(c) (AnyObject, Selector, CGFloat) -> Void
  unsafeBitCast(web.method(for: setter), to: SetScale.self)(web, setter, scale)
}
let loaded = Loaded()
web.navigationDelegate = loaded

func mouse(_ type: NSEvent.EventType, at point: NSPoint, clicks: Int = 1) -> NSEvent {
  NSEvent.mouseEvent(with: type, location: web.convert(point, to: nil), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: clicks, pressure: 1)!
}

var pointer = NSPoint(x: 0, y: 0)

func send(_ type: NSEvent.EventType, at point: NSPoint, clicks: Int = 1) {
  let event = mouse(type, at: point, clicks: clicks)
  pointer = point
  switch type {
  case .leftMouseDown: web.mouseDown(with: event)
  case .leftMouseUp: web.mouseUp(with: event)
  case .leftMouseDragged: web.mouseDragged(with: event)
  default: web.mouseMoved(with: event)
  }
}

func after(_ seconds: Double, _ next: @escaping () -> Void) {
  DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: next)
}

func centre(of selectorAndOffset: String, then use: @escaping (NSPoint) -> Void) {
  var selector = selectorAndOffset
  var dx = 0.0
  var dy = 0.0
  if let at = selectorAndOffset.lastIndex(of: "@") {
    selector = String(selectorAndOffset[..<at])
    let offset = selectorAndOffset[selectorAndOffset.index(after: at)...].split(separator: ",").map { Double($0)! }
    dx = offset[0]
    dy = offset[1]
  }
  web.evaluateJavaScript("(() => { const el = document.querySelector(\(literal(selector))); if (!el) return null; const r = el.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) })()") { value, _ in
    guard let json = value as? String, let data = json.data(using: .utf8), let point = try? JSONSerialization.jsonObject(with: data) as? [String: Double] else { fail("no element for \(selector)") }
    use(NSPoint(x: point["x"]! + dx, y: point["y"]! + dy))
  }
}

func drag(from: NSPoint, to: NSPoint, then next: @escaping () -> Void) {
  send(.mouseMoved, at: from)
  send(.leftMouseDown, at: from)
  for step in 1...6 {
    let t = CGFloat(step) / 6
    send(.leftMouseDragged, at: NSPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t))
  }
  send(.leftMouseUp, at: to)
  after(0.4, next)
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
  "shift-tab": (48, "\u{19}", [.shift]),
  "left": (123, "\u{F702}", []),
  "right": (124, "\u{F703}", []),
  "home": (115, "\u{F729}", []),
  "end": (119, "\u{F72B}", []),
  "shift-left": (123, "\u{F702}", [.shift]),
  "shift-right": (124, "\u{F703}", [.shift]),
  "shift-up": (126, "\u{F700}", [.shift]),
  "shift-down": (125, "\u{F701}", [.shift]),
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
  case "hover":
    centre(of: rest) { point in send(.mouseMoved, at: point); after(0.3, next) }
  case "press":
    centre(of: rest) { point in send(.mouseMoved, at: point); send(.leftMouseDown, at: point); after(0.2, next) }
  case "moveby":
    let delta = rest.split(separator: ",").map { Double($0)! }
    let to = NSPoint(x: pointer.x + delta[0], y: pointer.y + delta[1])
    for step in 1...6 {
      let t = CGFloat(step) / 6
      send(.leftMouseDragged, at: NSPoint(x: pointer.x + (to.x - pointer.x) * t, y: pointer.y + (to.y - pointer.y) * t))
    }
    after(0.3, next)
  case "release":
    send(.leftMouseUp, at: pointer)
    after(0.4, next)
  case "drag":
    guard let at = rest.lastIndex(of: "@") else { fail("drag needs <selector>@<dx>,<dy>") }
    let offset = rest[rest.index(after: at)...].split(separator: ",").map { Double($0)! }
    centre(of: String(rest[..<at])) { point in drag(from: point, to: NSPoint(x: point.x + offset[0], y: point.y + offset[1]), then: next) }
  case "dragfrom":
    let parts = rest.split(separator: "@", maxSplits: 2).map(String.init)
    guard parts.count == 3 else { fail("dragfrom needs <selector>@<fx>,<fy>@<dx>,<dy>") }
    let from = parts[1].split(separator: ",").map { Double($0)! }
    let by = parts[2].split(separator: ",").map { Double($0)! }
    centre(of: parts[0]) { point in
      let start = NSPoint(x: point.x + from[0], y: point.y + from[1])
      drag(from: start, to: NSPoint(x: start.x + by[0], y: start.y + by[1]), then: next)
    }
  case "posts":
    let json = String(data: try! JSONSerialization.data(withJSONObject: bridge.posts), encoding: .utf8)!
    print("\(rest)=\(json)")
    bridge.posts = []
    next()
  case "dblclick":
    centre(of: rest) { point in
      send(.mouseMoved, at: point)
      send(.leftMouseDown, at: point, clicks: 1)
      send(.leftMouseUp, at: point, clicks: 1)
      send(.leftMouseDown, at: point, clicks: 2)
      send(.leftMouseUp, at: point, clicks: 2)
      after(0.4, next)
    }
  case "reload":
    loaded.onLoad = { waitFor(rest, tries: 60) { after(0.8, next) } }
    web.reload()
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

if onScreen { DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { FileHandle.standardError.write(Data("visible=\(window.isVisible) occ=\(window.occlusionState.contains(.visible)) key=\(window.isKeyWindow) screens=\(NSScreen.screens.count)\n".utf8)) } }
loaded.onLoad = { waitFor(waitSelector, tries: 300) { DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { run(0) } } }
web.load(URLRequest(url: url))
app.run()
