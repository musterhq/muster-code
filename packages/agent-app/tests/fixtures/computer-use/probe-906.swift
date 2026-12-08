// TEMPORARY (#906 diagnosis, removed before merge): tries ways of posting a drag and a scroll to the fixture app and
// reports which moved its slider and its log. Usage: probe-906 <pid> <events.log>
import AppKit
import ApplicationServices

let pid = pid_t(Int32(CommandLine.arguments[1])!)
let eventLog = URL(fileURLWithPath: CommandLine.arguments[2])
func note(_ line: String) {
  guard let data = ("probe " + line + "\n").data(using: .utf8) else { return }
  if let handle = try? FileHandle(forWritingTo: eventLog) { handle.seekToEndOfFile(); handle.write(data); try? handle.close() } else { try? data.write(to: eventLog) }
}
func attr(_ e: AXUIElement, _ name: String) -> AnyObject? { var v: AnyObject?; return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil }
func kids(_ e: AXUIElement) -> [AXUIElement] { (attr(e, kAXChildrenAttribute) as? [AXUIElement]) ?? [] }
func find(_ e: AXUIElement, _ match: (AXUIElement) -> Bool, depth: Int = 0) -> AXUIElement? {
  if match(e) { return e }
  guard depth < 12 else { return nil }
  for kid in kids(e) { if let hit = find(kid, match, depth: depth + 1) { return hit } }
  return nil
}
func role(_ e: AXUIElement) -> String { attr(e, kAXRoleAttribute) as? String ?? "" }
func frame(_ e: AXUIElement) -> CGRect {
  var p = CGPoint.zero, s = CGSize.zero
  if let v = attr(e, kAXPositionAttribute) { AXValueGetValue(v as! AXValue, .cgPoint, &p) }
  if let v = attr(e, kAXSizeAttribute) { AXValueGetValue(v as! AXValue, .cgSize, &s) }
  return CGRect(origin: p, size: s)
}
func value(_ e: AXUIElement) -> Double { (attr(e, kAXValueAttribute) as? NSNumber)?.doubleValue ?? -1 }
func set(_ e: AXUIElement, _ v: Double) -> Int32 { AXUIElementSetAttributeValue(e, kAXValueAttribute as CFString, NSNumber(value: v)).rawValue }

let app = AXUIElementCreateApplication(pid)
guard let slider = find(app, { role($0) == "AXSlider" }) else { print("{\"error\":\"no slider\"}"); exit(1) }
guard let logArea = find(app, { role($0) == "AXScrollArea" && (attr($0, kAXDescriptionAttribute) as? String) == "Log" }),
      let bar = kids(logArea).first(where: { role($0) == "AXScrollBar" && (attr($0, kAXOrientationAttribute) as? String) == "AXVerticalOrientation" }) else { print("{\"error\":\"no log scroll bar\"}"); exit(1) }
let windows = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
let row = windows.first { ($0[kCGWindowOwnerPID as String] as? Int).map { pid_t($0) == pid } == true }!
let windowID = Int64(row[kCGWindowNumber as String] as! Int)
let box = CGRect(dictionaryRepresentation: row[kCGWindowBounds as String] as! NSDictionary)!

let EVENT_WINDOW = CGEventField(rawValue: 51)!
typealias SetWindowLocation = @convention(c) (CGEvent, CGPoint) -> Void
let setWindowLocation: SetWindowLocation? = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGEventSetWindowLocation").map { unsafeBitCast($0, to: SetWindowLocation.self) }

struct Way { var name: String; var source: CGEventSourceStateID? = .privateState; var window = true; var number = false; var pressure = false; var hold: UInt32 = 30000; var stepGap: UInt32 = 12000 }
func post(_ e: CGEvent, _ way: Way) {
  if way.window {
    e.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: windowID)
    e.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: windowID)
    e.setIntegerValueField(EVENT_WINDOW, value: windowID)
    setWindowLocation?(e, CGPoint(x: e.location.x - box.minX, y: e.location.y - box.minY))
  }
  e.postToPid(pid)
}
var eventNumber: Int64 = 9000
func mouse(_ type: CGEventType, _ at: CGPoint, _ source: CGEventSource?, _ way: Way) {
  let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: at, mouseButton: .left)!
  e.setIntegerValueField(.mouseEventClickState, value: 1)
  if way.number { e.setIntegerValueField(.mouseEventNumber, value: eventNumber) }
  if way.pressure { e.setDoubleValueField(.mouseEventPressure, value: type == .leftMouseUp ? 0 : 1) }
  post(e, way)
}
var results: [[String: Any]] = []
let sliderBox = frame(slider)
let from = CGPoint(x: sliderBox.minX + 10, y: sliderBox.midY), to = CGPoint(x: sliderBox.maxX - 2, y: sliderBox.midY)
let ways = [
  Way(name: "as shipped"),
  Way(name: "event number and pressure", number: true, pressure: true),
  Way(name: "hold 250 ms", hold: 250000),
  Way(name: "session source", source: .combinedSessionState),
  Way(name: "session source, number and pressure", source: .combinedSessionState, number: true, pressure: true),
  Way(name: "no source", source: nil),
  Way(name: "no window fields", window: false),
]
for way in ways {
  let reset = set(slider, 0); usleep(150000)
  note("drag \(way.name)")
  let source = way.source.map { CGEventSource(stateID: $0) } ?? nil
  eventNumber += 1
  mouse(.leftMouseDown, from, source, way)
  let downState = CGEventSource.buttonState(.combinedSessionState, button: .left)
  usleep(way.hold)
  for step in 1...16 { let t = CGFloat(step) / 16; mouse(.leftMouseDragged, CGPoint(x: from.x + (to.x - from.x) * t, y: from.y), source, way); usleep(way.stepGap) }
  usleep(20000)
  mouse(.leftMouseUp, to, source, way)
  usleep(400000)
  results.append(["drag": way.name, "reset": reset, "value": value(slider), "sessionButtonDown": downState])
}

let barReset = set(bar, 0)
let logBox = frame(logArea), logPoint = CGPoint(x: logBox.midX, y: logBox.midY)
struct Spin { var name: String; var source: CGEventSourceStateID? = .privateState; var window = true; var lines = false; var phase = false }
let spins = [
  Spin(name: "as shipped"),
  Spin(name: "no window fields", window: false),
  Spin(name: "lines", lines: true),
  Spin(name: "session source", source: .combinedSessionState),
  Spin(name: "with phases", phase: true),
]
for spin in spins {
  let reset = set(bar, 0); usleep(150000)
  note("scroll \(spin.name)")
  let source = spin.source.map { CGEventSource(stateID: $0) } ?? nil
  for (i, amount) in [-120, -120, -120].enumerated() {
    let e = CGEvent(scrollWheelEvent2Source: source, units: spin.lines ? .line : .pixel, wheelCount: 2, wheel1: spin.lines ? -3 : Int32(amount), wheel2: 0, wheel3: 0)!
    e.location = logPoint
    if spin.phase { e.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1); e.setIntegerValueField(CGEventField(rawValue: 99)!, value: i == 0 ? 1 : 2) }
    post(e, Way(name: spin.name, window: spin.window))
    usleep(12000)
  }
  if spin.phase { let end = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: 0, wheel2: 0, wheel3: 0)!; end.location = logPoint; end.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1); end.setIntegerValueField(CGEventField(rawValue: 99)!, value: 4); post(end, Way(name: spin.name, window: spin.window)) }
  usleep(400000)
  results.append(["scroll": spin.name, "reset": reset, "value": value(bar)])
}
_ = set(slider, 0); _ = set(bar, 0)
let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "-"
let out: [String: Any] = ["window": windowID, "box": [box.minX, box.minY, box.width, box.height], "slider": [sliderBox.minX, sliderBox.minY, sliderBox.width, sliderBox.height], "barReset": barReset, "front": front, "results": results]
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
