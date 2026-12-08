// A small app for the computer-use workflow tests: a text view, a counter button and a label that reports both, plus
// (#906) a field that ignores accessibility text like many web fields do, a read-only field, a slider, a long log and a
// "Rebuild" button that replaces the counter's controls with new objects the way a re-rendering page does.
import AppKit

/** Takes key events like any text view but ignores text set through accessibility, as many web text fields do. */
final class WebLikeField: NSTextView {
  override func setAccessibilitySelectedText(_ accessibilitySelectedText: String?) {}
  override func setAccessibilityValue(_ accessibilityValue: Any?) {}
}

final class Delegate: NSObject, NSApplicationDelegate {
  var window: NSPanel!, text: NSTextView!, label: NSTextField!, button: NSButton!, count = 0
  func applicationDidFinishLaunching(_ notification: Notification) {
    window = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 420, height: 520), styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false); window.level = .floating; window.hidesOnDeactivate = false
    window.title = "Muster Fixture"; window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    let content = window.contentView!
    let scroll = NSScrollView(frame: NSRect(x: 20, y: 90, width: 380, height: 150))
    text = NSTextView(frame: scroll.bounds); text.setAccessibilityLabel("Notes"); scroll.documentView = text
    content.addSubview(scroll)
    addCounter(to: content)
    let rebuild = NSButton(title: "Rebuild", target: self, action: #selector(rebuildCounter)); rebuild.frame = NSRect(x: 20, y: 250, width: 120, height: 28)
    let level = NSSlider(value: 0, minValue: 0, maxValue: 100, target: nil, action: nil); level.frame = NSRect(x: 20, y: 290, width: 380, height: 24); level.setAccessibilityLabel("Level")
    let frozen = NSTextView(frame: NSRect(x: 20, y: 326, width: 380, height: 24)); frozen.string = "Fixed text"; frozen.isEditable = false; frozen.setAccessibilityLabel("Frozen")
    let web = WebLikeField(frame: NSRect(x: 20, y: 362, width: 380, height: 24)); web.setAccessibilityLabel("Web field")
    let logScroll = NSScrollView(frame: NSRect(x: 20, y: 400, width: 380, height: 100)); logScroll.hasVerticalScroller = true; logScroll.autohidesScrollers = false; logScroll.setAccessibilityLabel("Log")
    let log = NSTextView(frame: NSRect(x: 0, y: 0, width: 360, height: 100)); log.isEditable = false; log.setAccessibilityLabel("Log lines")
    log.string = (1...200).map { "Log line \($0)" }.joined(separator: "\n")
    log.isVerticallyResizable = true; log.autoresizingMask = [.width]; logScroll.documentView = log
    for view in [rebuild, level, frozen, web, logScroll] as [NSView] { content.addSubview(view) }
    window.setFrameOrigin(NSPoint(x: 0, y: 0)); window.orderFront(nil); window.makeFirstResponder(text)
    // The mouse events that reach the app, next to the bundle, so a test can show why a posted drag did nothing.
    note("launch screen=\(NSScreen.main.map { NSStringFromRect($0.frame) } ?? "none") window=\(NSStringFromRect(window.frame)) number=\(window.windowNumber) active=\(NSApp.isActive)")
    NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in self?.note("became active") }
    NotificationCenter.default.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) { [weak self] _ in self?.note("resigned active") }
    NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseDragged, .leftMouseUp, .scrollWheel]) { [weak self] event in
      self?.note("\(event.type.rawValue) window=\(event.windowNumber) at=\(Int(event.locationInWindow.x)),\(Int(event.locationInWindow.y)) clicks=\(event.clickCount) active=\(NSApp.isActive) key=\(event.window?.isKeyWindow ?? false)")
      return event
    }
  }
  let eventLog = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("events.log")
  func note(_ line: String) {
    guard let data = (line + "\n").data(using: .utf8) else { return }
    if let handle = try? FileHandle(forWritingTo: eventLog) { handle.seekToEndOfFile(); handle.write(data); try? handle.close() } else { try? data.write(to: eventLog) }
  }
  func addCounter(to content: NSView) {
    button = NSButton(title: "Add one", target: self, action: #selector(add)); button.frame = NSRect(x: 20, y: 40, width: 120, height: 32)
    label = NSTextField(labelWithString: "Count \(count)"); label.frame = NSRect(x: 160, y: 46, width: 240, height: 20)
    content.addSubview(button); content.addSubview(label)
  }
  @objc func add() { count += 1; label.stringValue = "Count \(count)" }
  /** Same controls, same place, new objects: what a page re-render does to the accessibility tree. */
  @objc func rebuildCounter() { button.removeFromSuperview(); label.removeFromSuperview(); addCounter(to: window.contentView!) }
}
let app = NSApplication.shared
let delegate = Delegate()
app.delegate = delegate
// An Edit menu, so cmd+v pastes the way it does in any app.
let menu = NSMenu(), appItem = NSMenuItem(), editItem = NSMenuItem()
menu.addItem(appItem); menu.addItem(editItem)
appItem.submenu = NSMenu(); appItem.submenu!.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
let edit = NSMenu(title: "Edit"); editItem.submenu = edit
for (title, action, key) in [("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")] { edit.addItem(withTitle: title, action: action, keyEquivalent: key) }
app.mainMenu = menu
app.setActivationPolicy(.regular)
app.run()
