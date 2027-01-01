// Muster Computer Use, macOS host (#721, #906). One JSON request per stdin line, one JSON reply per stdout line:
//   {"id":1,"cmd":"state","args":{...}} -> {"id":1,"ok":true,"result":{...}} | {"id":1,"ok":false,"error":"..."}
// The accessibility tree comes first and input goes to the target app (accessibility actions, text inserted at the
// caret, events posted to the app's process), so the person's pointer, focus and clipboard stay theirs. Element numbers
// stay stable while the element exists, and a control a re-render replaced keeps its number; a number whose element is
// gone is refused, never guessed. Typing is checked against the field. Secure text fields are never read. Nothing runs
// while the screen is locked.
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ScreenCaptureKit
import Security

struct Failure: Error { let message: String; init(_ message: String) { self.message = message } }

// MARK: - Output

let out = FileHandle.standardOutput
func reply(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object, options: []) else { return }
  out.write(data); out.write("\n".data(using: .utf8)!)
}

// MARK: - Accessibility helpers

func attr(_ element: AXUIElement, _ name: String) -> AnyObject? {
  var value: AnyObject?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func str(_ element: AXUIElement, _ name: String) -> String? {
  guard let value = attr(element, name) else { return nil }
  if let text = value as? String { return text }
  if let number = value as? NSNumber { return number.stringValue }
  return nil
}
func bool(_ element: AXUIElement, _ name: String) -> Bool? { (attr(element, name) as? NSNumber)?.boolValue }
func axElement(_ value: AnyObject?) -> AXUIElement? {
  guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
  return (value as! AXUIElement)
}
func children(_ element: AXUIElement) -> [AXUIElement] { (attr(element, kAXChildrenAttribute) as? [AXUIElement]) ?? [] }
func frame(_ element: AXUIElement) -> CGRect? {
  guard let position = attr(element, kAXPositionAttribute), let size = attr(element, kAXSizeAttribute) else { return nil }
  var point = CGPoint.zero, extent = CGSize.zero
  guard AXValueGetValue(position as! AXValue, .cgPoint, &point), AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return nil }
  return CGRect(origin: point, size: extent)
}
func actions(_ element: AXUIElement) -> [String] {
  var names: CFArray?
  return AXUIElementCopyActionNames(element, &names) == .success ? (names as? [String]) ?? [] : []
}
func clip(_ text: String, _ limit: Int) -> String {
  let flat = text.replacingOccurrences(of: "\n", with: "\\n")
  return flat.count > limit ? String(flat.prefix(limit)) + "…" : flat
}
func secure(_ element: AXUIElement) -> Bool { str(element, kAXRoleAttribute) == "AXSecureTextField" || str(element, kAXSubroleAttribute) == "AXSecureTextField" }
func focusedElement(_ pid: pid_t) -> AXUIElement? { axElement(attr(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute)) }
/** `TextArea “Notes”`, for messages. */
func named(_ element: AXUIElement) -> String {
  let role = (str(element, kAXRoleAttribute) ?? "AXUnknown").replacingOccurrences(of: "AX", with: ""), title = label(element)
  return title.isEmpty ? role : "\(role) “\(title)”"
}

// MARK: - Apps

struct AppRef { let app: NSRunningApplication; var pid: pid_t { app.processIdentifier } }

func runningApps() -> [NSRunningApplication] {
  NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !$0.isTerminated }
}
func describe(_ app: NSRunningApplication) -> [String: Any] {
  var row: [String: Any] = ["name": app.localizedName ?? "", "pid": Int(app.processIdentifier), "active": app.isActive, "hidden": app.isHidden]
  if let id = app.bundleIdentifier { row["bundleId"] = id }
  if let url = app.bundleURL { row["path"] = url.path }
  return row
}
/** By pid, bundle id, path or name (exact, then case-insensitive, then prefix). */
func findApp(_ query: String) -> NSRunningApplication? {
  let apps = runningApps(), lower = query.lowercased()
  if let pid = Int32(query), let hit = apps.first(where: { $0.processIdentifier == pid }) { return hit }
  let path = query.hasPrefix("/") ? URL(fileURLWithPath: query).resolvingSymlinksInPath().path : nil
  if let hit = apps.first(where: { $0.bundleIdentifier == query || $0.localizedName == query || (path != nil && $0.bundleURL?.resolvingSymlinksInPath().path == path) }) { return hit }
  if let hit = apps.first(where: { $0.bundleIdentifier?.lowercased() == lower || $0.localizedName?.lowercased() == lower }) { return hit }
  return apps.first(where: { ($0.localizedName?.lowercased() ?? "").hasPrefix(lower) })
}
func appURL(_ query: String) -> URL? {
  if query.hasPrefix("/") { return FileManager.default.fileExists(atPath: query) ? URL(fileURLWithPath: query) : nil }
  if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: query) { return url }
  let name = query.hasSuffix(".app") ? query : query + ".app"
  for dir in ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", NSHomeDirectory() + "/Applications"] {
    let path = (dir as NSString).appendingPathComponent(name)
    if FileManager.default.fileExists(atPath: path) { return URL(fileURLWithPath: path) }
  }
  return nil
}
/** Opens an app without bringing it forward (the person keeps working where they are). */
func openApp(_ query: String, hidden: Bool) throws -> NSRunningApplication {
  if let app = findApp(query) { return app }
  guard let url = appURL(query) else { throw Failure("No app named “\(query)” was found. Use list_apps, or pass a bundle id or an .app path.") }
  let configuration = NSWorkspace.OpenConfiguration()
  configuration.activates = false
  configuration.hides = hidden
  configuration.addsToRecentItems = false
  let done = DispatchSemaphore(value: 0)
  var launched: NSRunningApplication?, failure: Error?
  NSWorkspace.shared.openApplication(at: url, configuration: configuration) { app, error in launched = app; failure = error; done.signal() }
  while done.wait(timeout: .now() + 0.05) == .timedOut { RunLoop.current.run(until: Date().addingTimeInterval(0.05)) }
  if let failure { throw Failure("Could not open \(url.lastPathComponent): \(failure.localizedDescription)") }
  guard let app = launched else { throw Failure("Could not open \(url.lastPathComponent).") }
  let deadline = Date().addingTimeInterval(10)
  while Date() < deadline { if !windows(AXUIElementCreateApplication(app.processIdentifier)).isEmpty { break }; RunLoop.current.run(until: Date().addingTimeInterval(0.1)) }
  return app
}
func windows(_ root: AXUIElement) -> [AXUIElement] { (attr(root, kAXWindowsAttribute) as? [AXUIElement]) ?? [] }

// MARK: - Stable element numbers

/** What a number stands for. Kept for a while after its element vanished, so a control a re-render replaced (a new
 *  object with the same role in the same place) takes its old number back. */
struct Entry { var element: AXUIElement; var role: String; var label: String; var identifier: String; var path: String; var frame: CGRect?; var seen: Int }
/** One element a walk found, before it is numbered. */
struct Node { let element: AXUIElement; let role: String; let label: String; let path: String; let depth: Int; let rest: String }

final class Registry {
  var byElement: [AXUIElement: Int] = [:]
  var entries: [Int: Entry] = [:]
  var next = 1
  var state = 0
  /** Numbering walks so far; an entry's `seen` is the walk that last found it. */
  var walks = 0
  /** The last walk found no window (one on another Space): numbers from before are kept but cannot be checked. */
  var blind = false

  /** Numbers one walk: the same element keeps its number, and an element the walk has not met takes the number of a
   *  vanished one with the same role and enough else in common (identifier, label, place in the tree, position on
   *  screen). A tie gets a new number rather than a guess. */
  func assign(_ nodes: [Node], blind: Bool) -> [Int] {
    walks += 1
    self.blind = blind
    var numbers = [Int?](repeating: nil, count: nodes.count), claimed = Set<Int>()
    for (index, node) in nodes.enumerated() {
      guard let known = byElement[node.element], var entry = entries[known], entry.role == node.role else { continue }
      numbers[index] = known; claimed.insert(known)
      entry.label = node.label; entry.path = node.path; entry.seen = walks
      entries[known] = entry
    }
    var orphans = Set(entries.keys).subtracting(claimed)
    for (index, node) in nodes.enumerated() where numbers[index] == nil {
      let identifier = str(node.element, "AXIdentifier") ?? "", box = frame(node.element)
      var best: (number: Int, score: Int)?, tie = false
      for number in orphans {
        guard let entry = entries[number], entry.role == node.role else { continue }
        var score = 0
        if !identifier.isEmpty && identifier == entry.identifier { score += 4 }
        if !node.label.isEmpty && node.label == entry.label { score += 3 }
        if node.path == entry.path { score += 2 }
        if let box, let old = entry.frame, hypot(box.midX - old.midX, box.midY - old.midY) <= 8 { score += 2 }
        guard score >= 3 else { continue }
        if let current = best, current.score >= score { if current.score == score { tie = true } } else { best = (number, score); tie = false }
      }
      let number: Int
      if let best, !tie {
        number = best.number; orphans.remove(number)
        if let old = entries[number] { byElement[old.element] = nil }
      } else { number = next; next += 1 }
      numbers[index] = number; claimed.insert(number)
      entries[number] = Entry(element: node.element, role: node.role, label: node.label, identifier: identifier, path: node.path, frame: box, seen: walks)
      byElement[node.element] = number
    }
    return numbers.map { $0! }
  }

  /** Forgets numbers no walk has found for a while. */
  func prune(keepingWalks: Int) {
    for (number, entry) in entries where entry.seen < walks - keepingWalks { entries[number] = nil; if byElement[entry.element] == number { byElement[entry.element] = nil } }
  }
}
var registries: [pid_t: Registry] = [:]
func registry(_ pid: pid_t) -> Registry { if let known = registries[pid] { return known }; let made = Registry(); registries[pid] = made; return made }

/** The element behind a number of the latest state. One that a re-render replaced since is found again by walking the
 *  app once more (which gives the new control the old number) before the number is called gone. */
func element(_ app: AppRef, _ index: Int) throws -> AXUIElement {
  let known = registry(app.pid)
  guard let entry = known.entries[index] else { throw Failure("Element \(index) is not in the current state of \(app.app.localizedName ?? "the app"). Read the app's state again and use a number from it.") }
  let usable = { (row: Entry) in (row.seen == known.walks || known.blind) && str(row.element, kAXRoleAttribute) == row.role }
  if usable(entry) { return entry.element }
  _ = snapshot(app, limit: 600, registry: known)
  if let again = known.entries[index], again.seen == known.walks, str(again.element, kAXRoleAttribute) == again.role { return again.element }
  let name = entry.label.isEmpty ? entry.role.replacingOccurrences(of: "AX", with: "") : entry.label
  throw Failure("Element \(index) (\(name)) is gone: the window changed. Read the app's state again.")
}

// MARK: - State

let SKIP_ROLES: Set<String> = ["AXUnknown"]
let BUSY_ROLES: Set<String> = ["AXBusyIndicator", "AXProgressIndicator"]

struct Walk { var nodes: [Node] = []; var count = 0; var busy = false; var signature = Hasher() }

func label(_ element: AXUIElement) -> String {
  for name in [kAXTitleAttribute, kAXDescriptionAttribute, "AXLabel", kAXHelpAttribute, kAXPlaceholderValueAttribute] {
    if let text = str(element, name), !text.isEmpty { return clip(text, 80) }
  }
  return ""
}

/** Collects the elements worth a line (`collect`), or only counts and fingerprints the tree (settling). `path` is the
 *  element's place in the tree, by role and position among siblings of that role. */
func walk(_ element: AXUIElement, role: String, depth: Int, path: String, into state: inout Walk, collect: Bool, limit: Int) {
  if state.count >= limit || depth > 40 { return }
  if BUSY_ROLES.contains(role) { state.busy = true }
  let title = label(element)
  let hidden = secure(element)
  var value = ""
  if !hidden, let raw = attr(element, kAXValueAttribute) {
    if let text = raw as? String { value = clip(text, 400) } else if let number = raw as? NSNumber { value = number.stringValue }
  }
  state.signature.combine(role); state.signature.combine(title); state.signature.combine(value)
  let names = actions(element)
  let interesting = !title.isEmpty || !value.isEmpty || hidden || !names.isEmpty || role.hasSuffix("TextField") || role == "AXTextArea"
  let structural = ["AXGroup", "AXSplitGroup", "AXScrollArea", "AXLayoutArea", "AXUnknown"].contains(role) && title.isEmpty && value.isEmpty
  var nextDepth = depth
  if collect, interesting && !structural && !SKIP_ROLES.contains(role) {
    state.count += 1
    var rest = ""
    if !title.isEmpty { rest += " \"\(title)\"" }
    if hidden { rest += " (secure, value hidden)" } else if !value.isEmpty { rest += " value=\"\(value)\"" }
    if bool(element, kAXEnabledAttribute) == false { rest += " disabled" }
    if bool(element, kAXFocusedAttribute) == true { rest += " focused" }
    if bool(element, kAXSelectedAttribute) == true { rest += " selected" }
    let extra = names.filter { $0 != kAXPressAction as String && $0 != "AXScrollToVisible" && $0 != "AXShowDefaultUI" && $0 != "AXShowAlternateUI" }
    if !extra.isEmpty { rest += " actions=" + extra.map { $0.replacingOccurrences(of: "AX", with: "") }.joined(separator: ",") }
    state.nodes.append(Node(element: element, role: role, label: title, path: path, depth: depth, rest: rest))
    nextDepth = depth + 1
  } else if !collect { state.count += 1 }
  var siblings: [String: Int] = [:]
  for child in children(element) {
    let childRole = str(child, kAXRoleAttribute) ?? "AXUnknown"
    let place = siblings[childRole, default: 0]; siblings[childRole] = place + 1
    walk(child, role: childRole, depth: nextDepth, path: "\(path)/\(childRole)#\(place)", into: &state, collect: collect, limit: limit)
  }
}

// MARK: - The full tree of Chromium and Electron apps

// BEGIN tree-enabler. Foundation only: tests/computer-use-tree-enabler.test.ts compiles this block on its own, with a
// stand-in accessibility layer.

/** What the enabler needs from accessibility, so a test can stand in for it. `set` answers whether the app took the
 *  value; `get` is nil when the app has no such attribute; `count` is the number of elements under the app's windows. */
struct TreeAccess {
  var set: (_ pid: Int32, _ name: String, _ on: Bool) -> Bool
  var get: (_ pid: Int32, _ name: String) -> Bool?
  var count: (_ pid: Int32) -> Int
  var chromium: (_ pid: Int32) -> Bool
  var pause: (_ ms: Int) -> Void
}

/** Chromium and Electron apps build their accessibility tree only once something asks for it; until then a read finds a
 *  few bare groups. A screen reader asks by setting AXManualAccessibility on the app, and older Chromium listens only to
 *  AXEnhancedUserInterface. `prepare` runs before every read and acts once per process: it sets AXManualAccessibility
 *  (an app without it, such as any AppKit app, refuses and nothing else happens); a Chromium-based app that refuses it
 *  gets AXEnhancedUserInterface instead, unless that is on already. After a change it waits up to `waitMs` for the tree
 *  to fill in. AXManualAccessibility stays on, as screen readers leave it: it only keeps the tree built.
 *  AXEnhancedUserInterface also changes how some apps animate and place windows, so `restoreAll` turns off what this
 *  helper turned on when it ends. */
final class TreeEnabler {
  static let manual = "AXManualAccessibility", enhanced = "AXEnhancedUserInterface"
  /** Fewer elements than this under an app's windows is a tree that never filled in. */
  static let thin = 12
  let access: TreeAccess, waitMs: Int, stepMs: Int
  private var asked = Set<Int32>()
  private(set) var enhancedBy = Set<Int32>()
  /** Chromium-based apps whose tree was still thin after the wait. */
  private(set) var stillThin = Set<Int32>()
  init(_ access: TreeAccess, waitMs: Int = 1000, stepMs: Int = 100) { self.access = access; self.waitMs = waitMs; self.stepMs = stepMs }

  func prepare(_ pid: Int32) {
    guard asked.insert(pid).inserted else { return }
    var changed = access.set(pid, TreeEnabler.manual, true)
    let chromium = access.chromium(pid)
    if !changed && chromium && access.get(pid, TreeEnabler.enhanced) != true && access.set(pid, TreeEnabler.enhanced, true) {
      enhancedBy.insert(pid); changed = true
    }
    guard changed || chromium else { return }
    // Two equal counts in a row with enough elements is a tree that has filled in.
    var last = access.count(pid), waited = 0
    while changed && waited < waitMs && last < TreeEnabler.thin * 4 {
      access.pause(stepMs); waited += stepMs
      let now = access.count(pid)
      if now == last && now >= TreeEnabler.thin { break }
      last = now
    }
    if chromium && last < TreeEnabler.thin { stillThin.insert(pid) }
  }

  /** Whether a Chromium-based app's tree is still thin now, for a note in the answer. A tree that filled in later is
   *  not counted again. */
  func thin(_ pid: Int32) -> Bool {
    guard stillThin.contains(pid) else { return false }
    if access.count(pid) < TreeEnabler.thin { return true }
    stillThin.remove(pid); return false
  }

  func restoreAll() {
    for pid in enhancedBy { _ = access.set(pid, TreeEnabler.enhanced, false) }
    enhancedBy.removeAll()
  }
}

// END tree-enabler

/** A Chromium-based app ships Chromium as a framework: Electron's, the embedded one, or a browser's own
 *  "<Name> Framework" with its helper apps inside. */
func isChromium(_ app: NSRunningApplication) -> Bool {
  guard let frameworks = app.bundleURL?.appendingPathComponent("Contents/Frameworks"),
        let names = try? FileManager.default.contentsOfDirectory(atPath: frameworks.path) else { return false }
  return names.contains { name in
    if name == "Electron Framework.framework" || name == "Chromium Embedded Framework.framework" { return true }
    return name.hasSuffix(" Framework.framework") && FileManager.default.fileExists(atPath: frameworks.appendingPathComponent(name).appendingPathComponent("Versions/Current/Helpers").path)
  }
}

/** The app's element with the same 2 s limit as a read, so an app that hangs does not hold the helper. */
func appElement(_ pid: pid_t) -> AXUIElement { let root = AXUIElementCreateApplication(pid); AXUIElementSetMessagingTimeout(root, 2.0); return root }

let treeEnabler = TreeEnabler(TreeAccess(
  set: { pid, name, on in AXUIElementSetAttributeValue(appElement(pid), name as CFString, NSNumber(value: on)) == .success },
  get: { pid, name in bool(appElement(pid), name) },
  count: { pid in
    var state = Walk()
    for window in windows(appElement(pid)) { walk(window, role: str(window, kAXRoleAttribute) ?? "AXWindow", depth: 0, path: "w", into: &state, collect: false, limit: 400) }
    return state.count
  },
  chromium: { pid in NSRunningApplication(processIdentifier: pid).map(isChromium) ?? false },
  pause: { ms in RunLoop.current.run(until: Date().addingTimeInterval(Double(ms) / 1000)) }
))

/** The app's windows (the focused one first) and, with a registry, its numbered lines. Without a registry it only
 *  fingerprints the tree, for settling. */
func snapshot(_ app: AppRef, limit: Int, registry: Registry?) -> (Walk, [[String: Any]], [String]) {
  treeEnabler.prepare(app.pid)
  let root = AXUIElementCreateApplication(app.pid)
  AXUIElementSetMessagingTimeout(root, 2.0)
  var state = Walk(), list: [[String: Any]] = []
  let focusedWindow = axElement(attr(root, kAXFocusedWindowAttribute))
  var ordered = windows(root)
  // Some apps list no windows but still answer for the focused or main one.
  if ordered.isEmpty, let only = focusedWindow ?? axElement(attr(root, kAXMainWindowAttribute)) { ordered = [only] }
  if let focusedWindow, let at = ordered.firstIndex(of: focusedWindow) { ordered.insert(ordered.remove(at: at), at: 0) }
  for (place, window) in ordered.enumerated() {
    var row: [String: Any] = ["title": str(window, kAXTitleAttribute) ?? ""]
    if let rect = frame(window) { row["frame"] = [rect.origin.x, rect.origin.y, rect.size.width, rect.size.height] }
    if let subrole = str(window, kAXSubroleAttribute) { row["subrole"] = subrole }
    if bool(window, kAXModalAttribute) == true { row["modal"] = true }
    list.append(row)
    walk(window, role: str(window, kAXRoleAttribute) ?? "AXWindow", depth: 0, path: "w#\(place)", into: &state, collect: registry != nil, limit: limit)
  }
  guard let registry else { return (state, list, []) }
  if let menu = axElement(attr(root, kAXMenuBarAttribute)) {
    // Menu bar items only (not their menus): opening a menu is an action, and its items then appear in the next state.
    for (place, item) in children(menu).enumerated() where state.count < limit {
      let title = str(item, kAXTitleAttribute) ?? ""
      if title.isEmpty || title == "Apple" { continue }
      state.count += 1
      state.nodes.append(Node(element: item, role: "AXMenuBarItem", label: title, path: "menu#\(place)", depth: 0, rest: " \"\(clip(title, 60))\""))
    }
  }
  let numbers = registry.assign(state.nodes, blind: ordered.isEmpty)
  let lines = zip(state.nodes, numbers).map { node, number in String(repeating: "  ", count: node.depth) + "[\(number)] \(node.role.replacingOccurrences(of: "AX", with: ""))" + node.rest }
  return (state, list, lines)
}

/** Waits until two consecutive reads of the tree match (or the limit passes): `min` ms normally, up to `max` while a
 *  busy or progress indicator is showing. The model never needs to sleep. */
func settle(_ app: AppRef, minMs: Int, maxMs: Int) {
  let start = Date()
  var last: Int?, stable = 0
  while true {
    let (state, _, _) = snapshot(app, limit: 1500, registry: nil)
    var hasher = state.signature
    hasher.combine(state.count)
    let signature = hasher.finalize()
    stable = signature == last ? stable + 1 : 0
    last = signature
    let elapsed = Int(Date().timeIntervalSince(start) * 1000)
    if stable >= 2 && elapsed >= minMs && !state.busy { return }
    if elapsed >= (state.busy ? maxMs : max(minMs, 1000)) { return }
    RunLoop.current.run(until: Date().addingTimeInterval(0.08))
  }
}

// MARK: - Input to the target app only

func keyCode(_ name: String) -> CGKeyCode? {
  let table: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15,
    "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29,
    "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "return": 36, "enter": 36, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41,
    "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49, "`": 50, "delete": 51, "backspace": 51,
    "escape": 53, "esc": 53, "forwarddelete": 117, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
    "left": 123, "right": 124, "down": 125, "up": 126, "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97,
    "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
  ]
  return table[name.lowercased()]
}
func pressKeys(_ app: AppRef, _ combo: String) throws {
  var flags: CGEventFlags = []
  var key: CGKeyCode?
  for part in combo.split(separator: "+").map({ $0.trimmingCharacters(in: .whitespaces).lowercased() }) {
    switch part {
    case "cmd", "command", "super", "meta": flags.insert(.maskCommand)
    case "shift": flags.insert(.maskShift)
    case "alt", "option", "opt": flags.insert(.maskAlternate)
    case "ctrl", "control": flags.insert(.maskControl)
    case "fn": flags.insert(.maskSecondaryFn)
    default:
      guard let code = keyCode(part) else { throw Failure("Unknown key “\(part)” in “\(combo)”. Use names like cmd+s, shift+tab, return, escape, left, f5.") }
      key = code
    }
  }
  guard let key else { throw Failure("No key in “\(combo)”.") }
  let source = CGEventSource(stateID: .privateState)
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: down) else { throw Failure("Could not make a key event.") }
    event.flags = flags
    event.postToPid(app.pid)
    usleep(8000)
  }
}
/** Unicode key events to the app's process, at most 20 UTF-16 units per event and never splitting a character; a
 *  newline is pressed as Return. */
func postText(_ app: AppRef, _ text: String) throws {
  let source = CGEventSource(stateID: .privateState)
  for (index, line) in text.components(separatedBy: "\n").enumerated() {
    if index > 0 { try pressKeys(app, "return") }
    var chunk: [UniChar] = []
    let flush = {
      guard !chunk.isEmpty else { return }
      for down in [true, false] {
        guard let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down) else { continue }
        event.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
        event.postToPid(app.pid)
      }
      chunk = []
      usleep(6000)
    }
    for character in line {
      let units = Array(String(character).utf16)
      if chunk.count + units.count > 20 { flush() }
      chunk += units
    }
    flush()
  }
}

/** A text element's value and selection, when the app exposes its value. */
struct TextState { let value: String; let location: Int; let length: Int }
func textState(_ element: AXUIElement) -> TextState? {
  guard let value = attr(element, kAXValueAttribute) as? String else { return nil }
  var range = CFRange(location: -1, length: 0)
  if let raw = attr(element, kAXSelectedTextRangeAttribute), CFGetTypeID(raw) == AXValueGetTypeID() { _ = AXValueGetValue(raw as! AXValue, .cfRange, &range) }
  return TextState(value: value, location: range.location, length: range.length)
}
/** Waits up to `seconds` for the text to change from `before` (a replaced selection of the same text counts by its caret). */
func changes(_ element: AXUIElement, from before: TextState, within seconds: Double) -> Bool {
  let end = Date().addingTimeInterval(seconds)
  repeat {
    if let now = textState(element), now.value != before.value || (before.length > 0 && (now.location != before.location || now.length != before.length)) { return true }
    RunLoop.current.run(until: Date().addingTimeInterval(0.03))
  } while Date() < end
  return false
}

/** Text goes in at the caret through accessibility (no keys, no clipboard), which works with the app in the background.
 *  The field is read before and after: when the text did not arrive, unicode key events go to the app's process and the
 *  field is checked again. It never answers that text was typed when the field did not change. */
func typeText(_ app: AppRef, _ text: String, into target: AXUIElement?) throws -> String {
  guard !text.isEmpty else { return "nothing to type" }
  let field = target ?? focusedElement(app.pid)
  if let field, secure(field) { throw Failure("Muster does not type into password fields. Ask the person to enter it.") }
  if let target { AXUIElementSetAttributeValue(target, kAXFocusedAttribute as CFString, kCFBooleanTrue) }
  let before = field.flatMap(textState)
  if let field {
    var settable: DarwinBoolean = false
    if AXUIElementIsAttributeSettable(field, kAXSelectedTextAttribute as CFString, &settable) == .success, settable.boolValue,
       AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, text as CFString) == .success {
      guard let before else { return "inserted, unchecked" }
      if changes(field, from: before, within: 0.5) { return "inserted" }
    }
  }
  try postText(app, text)
  guard let field, let before else { return "typed, unchecked" }
  if changes(field, from: before, within: 0.6) { return "typed" }
  throw Failure("Nothing was typed: \(named(field)) did not change. It may not take text here (read-only, or it needs a click first): click it and call type_text without an element, or use paste or set_value.")
}

/** Puts text on the clipboard for one paste and then puts the person's clipboard back, unless something else wrote to
 *  it meanwhile. Clipboard managers are told to skip it (org.nspasteboard.TransientType). */
func withClipboard<T>(plain: String?, html: String?, markdown: String?, _ body: () throws -> T) rethrows -> T {
  let board = NSPasteboard.general
  let saved: [[(NSPasteboard.PasteboardType, Data)]] = (board.pasteboardItems ?? []).map { item in item.types.compactMap { type in item.data(forType: type).map { (type, $0) } } }
  board.clearContents()
  let item = NSPasteboardItem()
  if let html { item.setString(html, forType: .html) }
  if let markdown { item.setString(markdown, forType: NSPasteboard.PasteboardType("net.daringfireball.markdown")) }
  if let plain { item.setString(plain, forType: .string) }
  item.setData(Data(), forType: NSPasteboard.PasteboardType("org.nspasteboard.TransientType"))
  board.writeObjects([item])
  let ours = board.changeCount
  defer {
    if board.changeCount == ours {
      board.clearContents()
      if !saved.isEmpty { board.writeObjects(saved.map { types in let item = NSPasteboardItem(); for (type, data) in types { item.setData(data, forType: type) }; return item }) }
    }
  }
  return try body()
}
func plainText(fromHTML html: String) -> String {
  var text = html.replacingOccurrences(of: "<br\\s*/?>|</p>|</div>|</li>|</h[1-6]>", with: "\n", options: [.regularExpression, .caseInsensitive])
  text = text.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
  for (entity, character) in [("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&#39;", "'"), ("&amp;", "&")] { text = text.replacingOccurrences(of: entity, with: character) }
  return text.trimmingCharacters(in: .whitespacesAndNewlines)
}

func center(_ element: AXUIElement) throws -> CGPoint {
  guard let rect = frame(element), rect.width > 0, rect.height > 0 else { throw Failure("That element has no position on screen; try perform_action, or scroll it into view first.") }
  return CGPoint(x: rect.midX, y: rect.midY)
}
/** The part of an element that shows: its frame clipped by the scroll areas and window around it. */
func visibleFrame(_ element: AXUIElement) -> CGRect? {
  guard var rect = frame(element), rect.width > 0, rect.height > 0 else { return nil }
  var node = element
  for _ in 0..<30 {
    guard let parent = axElement(attr(node, kAXParentAttribute)) else { break }
    if let role = str(parent, kAXRoleAttribute), role == "AXScrollArea" || role == "AXWindow", let box = frame(parent) {
      let shown = rect.intersection(box)
      if !shown.isNull && shown.width > 0 && shown.height > 0 { rect = shown }
    }
    node = parent
  }
  return rect
}
/** An app window on screen: its window-server number and its bounds (top-left origin). */
struct ScreenWindow { let id: CGWindowID; let box: CGRect }
/** The app's frontmost window under a screen point, so an event posted to the app names the window it is for. */
func windowAt(_ point: CGPoint, pid: pid_t) -> ScreenWindow? {
  let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
  for row in list where (row[kCGWindowOwnerPID as String] as? Int).map({ pid_t($0) == pid }) == true {
    guard let bounds = row[kCGWindowBounds as String] as? NSDictionary, let box = CGRect(dictionaryRepresentation: bounds), box.contains(point) else { continue }
    return ScreenWindow(id: CGWindowID(row[kCGWindowNumber as String] as? Int ?? 0), box: box)
  }
  return nil
}
/** AppKit takes an event's window from field 51 and its place in that window from the event's window location. The
 *  window server fills both for events it routes itself, but not for events posted to a process, which AppKit then drops
 *  as windowless. CGEventSetWindowLocation is not in the public headers, so it is looked up when the helper starts: if a
 *  later macOS drops it, mouse events go out as before and the element-based actions keep working. */
let EVENT_WINDOW = CGEventField(rawValue: 51)!
typealias SetWindowLocation = @convention(c) (CGEvent, CGPoint) -> Void
let setWindowLocation: SetWindowLocation? = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGEventSetWindowLocation").map { unsafeBitCast($0, to: SetWindowLocation.self) }
func post(_ event: CGEvent, to app: AppRef, window: ScreenWindow?) {
  if let window {
    event.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window.id))
    event.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window.id))
    event.setIntegerValueField(EVENT_WINDOW, value: Int64(window.id))
    setWindowLocation?(event, CGPoint(x: event.location.x - window.box.minX, y: event.location.y - window.box.minY))
  }
  event.postToPid(app.pid)
}
func mouse(_ app: AppRef, _ type: CGEventType, at point: CGPoint, button: CGMouseButton = .left, clicks: Int64 = 1, source: CGEventSource?, window: ScreenWindow?) {
  guard let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: button) else { return }
  event.setIntegerValueField(.mouseEventClickState, value: clicks)
  post(event, to: app, window: window)
}
func click(_ app: AppRef, at point: CGPoint, button: String, count: Int) {
  let source = CGEventSource(stateID: .privateState), window = windowAt(point, pid: app.pid)
  let (downType, upType, which): (CGEventType, CGEventType, CGMouseButton) = button == "right" ? (.rightMouseDown, .rightMouseUp, .right) : (.leftMouseDown, .leftMouseUp, .left)
  for n in 1...max(1, min(count, 3)) {
    for type in [downType, upType] {
      mouse(app, type, at: point, button: which, clicks: Int64(n), source: source, window: window)
      usleep(10000)
    }
  }
}
/** Press, a few moves with the button held, release: all posted to the app, so the person's pointer stays where it is. */
@discardableResult
func drag(_ app: AppRef, from: CGPoint, to: CGPoint, steps: Int) -> ScreenWindow? {
  let source = CGEventSource(stateID: .privateState), window = windowAt(from, pid: app.pid)
  mouse(app, .leftMouseDown, at: from, source: source, window: window)
  usleep(30000)
  for step in 1...steps {
    let t = CGFloat(step) / CGFloat(steps)
    mouse(app, .leftMouseDragged, at: CGPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t), source: source, window: window)
    usleep(12000)
  }
  usleep(20000)
  mouse(app, .leftMouseUp, at: to, source: source, window: window)
  return window
}
/** The app that owns the top normal window under a screen point (top-left origin); the helper's own windows don't count. */
func topWindowOwner(at point: CGPoint) -> pid_t? {
  let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
  for row in list where (row[kCGWindowLayer as String] as? Int) == 0 {
    guard let owner = (row[kCGWindowOwnerPID as String] as? Int).map({ pid_t($0) }), owner != getpid(), (row[kCGWindowAlpha as String] as? Double ?? 1) > 0.01,
          let bounds = row[kCGWindowBounds as String] as? NSDictionary, let box = CGRect(dictionaryRepresentation: bounds), box.contains(point) else { continue }
    return owner
  }
  return nil
}
/** #1232: why a drag can't reach the app in the background, or nil when it can. A drag is posted to the app; when the
 *  app has no window under its start, or another app's window is on top where it starts or ends, the app doesn't get it.
 *  The helper then posts nothing and says so. Muster never brings the window forward by itself: only the person does. */
func dragBlocked(_ app: AppRef, from: CGPoint, to: CGPoint) -> String? {
  if windowAt(from, pid: app.pid) == nil { return "no window" }
  for point in [from, to] { if let owner = topWindowOwner(at: point), owner != app.pid { return "covered" } }
  return nil
}
func scroll(_ app: AppRef, at point: CGPoint?, dx: Int32, dy: Int32, pixels: Bool) {
  guard let event = CGEvent(scrollWheelEvent2Source: CGEventSource(stateID: .privateState), units: pixels ? .pixel : .line, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) else { return }
  if let point { event.location = point }
  post(event, to: app, window: point.flatMap { windowAt($0, pid: app.pid) })
}

// MARK: - Values set through accessibility where posted events can't reach

/** The element under a screen point, then its parents: what a hit there lands in. */
func lineage(at point: CGPoint, pid: pid_t, from element: AXUIElement? = nil) -> [AXUIElement] {
  var hit: AXUIElement? = element
  if hit == nil { AXUIElementCopyElementAtPosition(AXUIElementCreateApplication(pid), Float(point.x), Float(point.y), &hit) }
  var nodes: [AXUIElement] = []
  while let node = hit, nodes.count < 12 { nodes.append(node); hit = axElement(attr(node, kAXParentAttribute)) }
  return nodes
}
func numberValue(_ element: AXUIElement) -> Double? { (attr(element, kAXValueAttribute) as? NSNumber)?.doubleValue }
/** Sets a number value; false when the element doesn't take one. */
func setNumber(_ element: AXUIElement, _ value: Double) -> Bool {
  var settable: DarwinBoolean = false
  guard AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success, settable.boolValue,
        AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, NSNumber(value: value)) == .success else { return false }
  return true
}
/** The slider a drag from `point` grabs, and the value the place where it ends stands for. */
func sliderTarget(from: CGPoint, to: CGPoint, pid: pid_t) -> (slider: AXUIElement, value: Double, range: Double)? {
  guard let slider = lineage(at: from, pid: pid).prefix(3).first(where: { str($0, kAXRoleAttribute) == "AXSlider" }),
        let box = frame(slider), box.width > 0, box.height > 0,
        let low = (attr(slider, kAXMinValueAttribute) as? NSNumber)?.doubleValue,
        let high = (attr(slider, kAXMaxValueAttribute) as? NSNumber)?.doubleValue, high > low else { return nil }
  let vertical = str(slider, kAXOrientationAttribute).map { $0 == "AXVerticalOrientation" } ?? (box.height > box.width)
  let along = vertical ? (box.maxY - to.y) / box.height : (to.x - box.minX) / box.width
  return (slider, low + (high - low) * Double(min(max(along, 0), 1)), high - low)
}
/** The scroll bar that scrolls an element (or the point) in a direction, and how far a point of scrolling moves it: its
 *  value runs from 0 to 1 over the part of the content that doesn't show. */
func scrollBar(for element: AXUIElement?, at point: CGPoint?, pid: pid_t, sideways: Bool) -> (bar: AXUIElement, perPoint: Double, shown: Double)? {
  guard element != nil || point != nil else { return nil }
  for node in lineage(at: point ?? .zero, pid: pid, from: element) where str(node, kAXRoleAttribute) == "AXScrollArea" {
    guard let bar = axElement(attr(node, sideways ? kAXHorizontalScrollBarAttribute : kAXVerticalScrollBarAttribute)),
          let box = frame(node), let content = ((attr(node, kAXContentsAttribute) as? [AXUIElement]) ?? []).compactMap(frame).first else { continue }
    let shown = Double(sideways ? box.width : box.height), whole = Double(sideways ? content.width : content.height)
    if whole > shown { return (bar, 1 / (whole - shown), shown) }
  }
  return nil
}
/** A line of scrolling, in points, when a scroll by lines goes through a scroll bar. */
let LINE_POINTS = 16.0

// MARK: - The person's own input

/** Notices the person's own clicks and keys and which app each went to: a click to the app that owns the window under
 *  the pointer, a key to the frontmost app. It samples the input system's hardware idle counters a few times a second,
 *  so it needs no permission, sees no content, and never counts the events Muster posts to an app (those come from a
 *  private event source). Pointer movement and scrolling are not counted. */
final class HumanInput {
  var lastAt: [pid_t: Double] = [:]
  var lastKey = 0.0, lastClick = 0.0
  var timer: Timer?
  static func since(_ types: [CGEventType]) -> Double { types.map { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) }.min() ?? .infinity }
  static let clickTypes: [CGEventType] = [.leftMouseDown, .rightMouseDown, .otherMouseDown]

  func start() {
    guard timer == nil else { return }
    let now = Date().timeIntervalSince1970
    lastKey = now - HumanInput.since([.keyDown]); lastClick = now - HumanInput.since(HumanInput.clickTypes)
    let sampler = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in self?.sample() }
    RunLoop.main.add(sampler, forMode: .common); timer = sampler
  }
  func sample() {
    let now = Date().timeIntervalSince1970
    let key = now - HumanInput.since([.keyDown])
    if key > lastKey + 0.05 { lastKey = key; if let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier { lastAt[pid] = key * 1000 } }
    let click = now - HumanInput.since(HumanInput.clickTypes)
    if click > lastClick + 0.05 { lastClick = click; if let pid = HumanInput.owner(under: NSEvent.mouseLocation) { lastAt[pid] = click * 1000 } }
  }
  /** The app owning the frontmost window under an AppKit screen point (Muster's own overlay excluded). */
  static func owner(under location: NSPoint) -> pid_t? {
    let point = CGPoint(x: location.x, y: flipY(location.y))
    let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
    for row in list {
      guard let owner = (row[kCGWindowOwnerPID as String] as? Int).map({ pid_t($0) }), owner != getpid(), (row[kCGWindowAlpha as String] as? Double ?? 1) > 0.01,
            (row[kCGWindowLayer as String] as? Int ?? 0) < 1000,
            let bounds = row[kCGWindowBounds as String] as? NSDictionary, let box = CGRect(dictionaryRepresentation: bounds), box.contains(point) else { continue }
      return owner
    }
    return nil
  }
  func report(_ pid: pid_t?) -> [String: Any] {
    start()
    let idle = min(HumanInput.since([.keyDown]), HumanInput.since(HumanInput.clickTypes))
    return ["lastInputAt": pid.flatMap { lastAt[$0] } ?? 0, "idleMs": idle.isFinite ? Int(idle * 1000) : -1]
  }
}
let humanInput = HumanInput()

// MARK: - Window capture (works when the window is covered)

func capture(_ app: AppRef, maxWidth: Int) throws -> [String: Any] {
  guard CGPreflightScreenCaptureAccess() else { throw Failure("Screen Recording is off for Muster. Turn it on in System Settings → Privacy & Security → Screen Recording, or work from the accessibility tree.") }
  let done = DispatchSemaphore(value: 0)
  var result: Result<[String: Any], Error> = .failure(Failure("No window to capture."))
  let pid = app.pid
  Task.detached {
    do {
      let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
      let mine = content.windows.filter { $0.owningApplication?.processID == pid && (0..<100).contains($0.windowLayer) && $0.frame.width > 40 && $0.frame.height > 40 }
      let ranked = mine.sorted { ($0.isOnScreen ? 1 : 0, ($0.title ?? "").isEmpty ? 0 : 1, $0.frame.width * $0.frame.height) > ($1.isOnScreen ? 1 : 0, ($1.title ?? "").isEmpty ? 0 : 1, $1.frame.width * $1.frame.height) }
      guard let window = ranked.first else { throw Failure("The app has no window to capture (it may be hidden or minimized).") }
      let filter = SCContentFilter(desktopIndependentWindow: window)
      let configuration = SCStreamConfiguration()
      let scale = min(1.0, Double(maxWidth) / Double(window.frame.width))
      configuration.width = Int(window.frame.width * scale); configuration.height = Int(window.frame.height * scale)
      configuration.showsCursor = false
      let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
      let rep = NSBitmapImageRep(cgImage: image)
      guard let png = rep.representation(using: .png, properties: [:]) else { throw Failure("Could not encode the capture.") }
      result = .success(["png": png.base64EncodedString(), "width": image.width, "height": image.height, "frame": [window.frame.origin.x, window.frame.origin.y, window.frame.width, window.frame.height]])
    } catch { result = .failure(error) }
    done.signal()
  }
  while done.wait(timeout: .now() + 0.05) == .timedOut { RunLoop.current.run(until: Date().addingTimeInterval(0.02)) }
  switch result { case .success(let row): return row; case .failure(let error): throw (error as? Failure) ?? Failure(error.localizedDescription) }
}

// MARK: - Agent cursor (the person sees where Muster works)

// A small orange arrow with a "Muster" pill shows where Muster acts, with a ripple when it presses, and fades once the
// agent goes quiet. It appears at the target at once: an action never waits for it, and no outline marks the window.
// The panel never takes input, never activates, sits just above the target window (so a covered window keeps its
// cursor covered too), and is excluded from every screen capture, so the model never sees it
// (MUSTER_COMPUTER_CURSOR_RECORDING=1 lets a demo recording include it). MUSTER_COMPUTER_CURSOR=0 turns it off.

let ACCENT = CGColor(red: 210 / 255, green: 148 / 255, blue: 62 / 255, alpha: 1)
let CURSOR_IDLE = 1.6, CURSOR_FADE = 0.52
/** The arrow's tip inside the cursor panel, from the panel's top-left corner. Layers use AppKit's y-up space, so
 *  `TIP_LAYER` is the same point measured from the bottom. */
let TIP = CGPoint(x: 26, y: 26), CURSOR_PANEL = NSSize(width: 150, height: 80)
let TIP_LAYER = CGPoint(x: TIP.x, y: CURSOR_PANEL.height - TIP.y)
let overlayEnabled = ProcessInfo.processInfo.environment["MUSTER_COMPUTER_CURSOR"] != "0"
func reduceMotion() -> Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
/** Accessibility points (top-left origin) to AppKit points (bottom-left origin of the main screen), and back. */
func flipY(_ y: CGFloat) -> CGFloat { (NSScreen.screens.first?.frame.height ?? 0) - y }

func overlayPanel(_ size: NSSize) -> NSPanel {
  let panel = NSPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
  panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = false
  panel.ignoresMouseEvents = true; panel.isReleasedWhenClosed = false; panel.hidesOnDeactivate = false
  panel.sharingType = ProcessInfo.processInfo.environment["MUSTER_COMPUTER_CURSOR_RECORDING"] == "1" ? .readOnly : .none
  panel.animationBehavior = .none
  panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle, .transient]
  panel.alphaValue = 0
  let root = CALayer()
  panel.contentView!.layer = root; panel.contentView!.wantsLayer = true
  return panel
}

final class AgentCursor {
  let panel = overlayPanel(CURSOR_PANEL)
  let arrow = CAShapeLayer()
  var point: CGPoint?            // tip position, accessibility points
  var visible = false
  var idle: Timer?
  var above: CGWindowID = 0
  var scale: CGFloat { NSScreen.main?.backingScaleFactor ?? 2 }

  init() {
    let root = panel.contentView!.layer!
    // The arrow is drawn top-down (tip at the top left) and flipped into the layer's y-up space, so it points up-left.
    let path = CGMutablePath(), down = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: 22)
    path.move(to: CGPoint(x: 1.5, y: 1.5), transform: down)
    for corner in [CGPoint(x: 1.5, y: 17.1), CGPoint(x: 5.8, y: 13), CGPoint(x: 8.7, y: 19.4), CGPoint(x: 11.5, y: 18.2), CGPoint(x: 8.7, y: 11.9), CGPoint(x: 14.7, y: 11.9)] { path.addLine(to: corner, transform: down) }
    path.closeSubpath()
    arrow.path = path; arrow.fillColor = ACCENT; arrow.strokeColor = .white; arrow.lineWidth = 1.4; arrow.lineJoin = .round
    arrow.bounds = CGRect(x: 0, y: 0, width: 20, height: 22); arrow.anchorPoint = CGPoint(x: 1.5 / 20, y: 20.5 / 22)
    arrow.position = TIP_LAYER
    arrow.shadowColor = .black; arrow.shadowOpacity = 0.32; arrow.shadowRadius = 2; arrow.shadowOffset = CGSize(width: 0, height: -1.5)
    arrow.contentsScale = scale
    let text = CATextLayer()
    text.string = NSAttributedString(string: "Muster", attributes: [.font: NSFont.systemFont(ofSize: 11, weight: .semibold), .foregroundColor: NSColor(red: 29 / 255, green: 20 / 255, blue: 6 / 255, alpha: 1), .kern: 0.1])
    text.contentsScale = scale; text.alignmentMode = .center
    let width = ceil(("Muster" as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 11, weight: .semibold)]).width) + 16
    let pill = CALayer()
    pill.frame = CGRect(x: TIP_LAYER.x + 13.5, y: TIP_LAYER.y - 17.5 - 19, width: width, height: 19); pill.cornerRadius = 9.5; pill.backgroundColor = ACCENT
    pill.borderColor = CGColor(gray: 1, alpha: 0.28); pill.borderWidth = 1
    pill.shadowColor = .black; pill.shadowOpacity = 0.22; pill.shadowRadius = 5; pill.shadowOffset = CGSize(width: 0, height: -2)
    text.frame = CGRect(x: 0, y: 2, width: width, height: 15)
    pill.addSublayer(text)
    root.addSublayer(pill); root.addSublayer(arrow)
  }

  func fade(to value: CGFloat, _ seconds: Double, done: (() -> Void)? = nil) {
    NSAnimationContext.runAnimationGroup({ context in
      context.duration = seconds
      context.timingFunction = value > 0 ? CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1) : CAMediaTimingFunction(controlPoints: 0.4, 0, 0.6, 1)
      panel.animator().alphaValue = value
    }, completionHandler: done)
  }

  /** Puts the tip on `target` straight away, just above `window`, fading in if it was hidden. Nothing waits for it. */
  func show(at target: CGPoint, above window: CGWindowID) {
    idle?.invalidate()
    above = window
    point = target
    panel.setFrameOrigin(NSPoint(x: target.x - TIP.x, y: flipY(target.y) - (panel.frame.height - TIP.y)))
    if above != 0 { panel.level = .normal; panel.order(.above, relativeTo: Int(above)) } else { panel.level = .floating; panel.orderFrontRegardless() }
    if !visible || panel.alphaValue < 0.99 { visible = true; fade(to: 1, 0.12) }
  }

  func press(double: Bool) {
    guard !reduceMotion() else { return }
    for n in 0..<(double ? 2 : 1) {
      let squeeze = CAKeyframeAnimation(keyPath: "transform.scale")
      squeeze.values = [1, 0.84, 1]; squeeze.keyTimes = [0, 0.33, 1]; squeeze.duration = 0.21; squeeze.beginTime = CACurrentMediaTime() + Double(n) * 0.17
      arrow.add(squeeze, forKey: "press\(n)")
      let ripple = CALayer()
      ripple.bounds = CGRect(x: 0, y: 0, width: 14, height: 14); ripple.position = TIP_LAYER; ripple.cornerRadius = 7
      ripple.borderColor = ACCENT; ripple.borderWidth = 2; ripple.opacity = 0
      panel.contentView!.layer!.insertSublayer(ripple, below: arrow)
      let grow = CABasicAnimation(keyPath: "transform.scale"); grow.fromValue = 0.4; grow.toValue = 2.6
      let fadeOut = CAKeyframeAnimation(keyPath: "opacity"); fadeOut.values = [0.9, 0.6, 0]; fadeOut.keyTimes = [0, 0.4, 1]
      let group = CAAnimationGroup(); group.animations = [grow, fadeOut]; group.duration = 0.42; group.beginTime = CACurrentMediaTime() + Double(n) * 0.17
      group.timingFunction = CAMediaTimingFunction(name: .easeOut)
      ripple.add(group, forKey: "ripple")
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { ripple.removeFromSuperlayer() }
    }
  }

  /** After a quiet moment the cursor fades; it comes back at the next action's target. */
  func rest() {
    idle?.invalidate()
    let timer = Timer(timeInterval: CURSOR_IDLE, repeats: false) { [weak self] _ in self?.fadeAll() }
    RunLoop.current.add(timer, forMode: .common); idle = timer
  }
  func fadeAll() {
    visible = false
    fade(to: 0, reduceMotion() ? 0.16 : CURSOR_FADE) { [weak self] in if let panel = self?.panel, panel.alphaValue < 0.01 { panel.orderOut(nil) } }
  }

  func debug() -> [String: Any] {
    ["enabled": true, "visible": visible && panel.isVisible, "alpha": Double(panel.alphaValue), "x": Double(point?.x ?? -1), "y": Double(point?.y ?? -1),
     "glideMs": 0, "outline": false, "shareable": panel.sharingType != .none, "reduceMotion": reduceMotion()]
  }
}
let agentCursor: AgentCursor? = overlayEnabled ? AgentCursor() : nil

/** The window an element lives in (or the app's focused window), with its window-server number for stacking. */
func targetWindow(_ app: AppRef, _ element: AXUIElement?) -> (CGRect, CGWindowID)? {
  let root = AXUIElementCreateApplication(app.pid)
  let candidates: [AnyObject?] = [element.flatMap { attr($0, kAXWindowAttribute) }, attr(root, kAXFocusedWindowAttribute), attr(root, kAXMainWindowAttribute), windows(root).first as AnyObject?]
  for case let window? in candidates where CFGetTypeID(window) == AXUIElementGetTypeID() {
    guard let rect = frame(window as! AXUIElement), rect.width > 40, rect.height > 40 else { continue }
    let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
    let id = list.first { row in
      guard (row[kCGWindowOwnerPID as String] as? Int).map({ pid_t($0) == app.pid }) == true, (row[kCGWindowLayer as String] as? Int) == 0,
            let bounds = row[kCGWindowBounds as String] as? NSDictionary, let box = CGRect(dictionaryRepresentation: bounds) else { return false }
      return abs(box.minX - rect.minX) < 2 && abs(box.minY - rect.minY) < 2 && abs(box.width - rect.width) < 2
    }.flatMap { $0[kCGWindowNumber as String] as? Int }
    return (rect, CGWindowID(id ?? 0))
  }
  return nil
}
/** Shows the cursor at `point` (or the middle of the app's window) as an action starts; never delays or fails it. */
func showCursor(_ app: AppRef, at point: CGPoint?, element: AXUIElement?, args: [String: Any]) {
  guard let cursor = agentCursor, (args["cursor"] as? Bool) != false else { return }
  let window = targetWindow(app, element)
  guard let spot = point ?? window.map({ CGPoint(x: $0.0.midX, y: $0.0.midY) }) else { return }
  cursor.show(at: spot, above: window?.1 ?? 0)
}
func cursorRest() { agentCursor?.rest() }

// MARK: - Commands

func offSpaceWindows(_ pid: pid_t) -> Int {
  guard let list = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return 0 }
  return list.filter { row in
    (row[kCGWindowOwnerPID as String] as? Int).map { pid_t($0) == pid } == true && (row[kCGWindowLayer as String] as? Int) == 0 && (row[kCGWindowIsOnscreen as String] as? Bool) != true && !((row[kCGWindowName as String] as? String) ?? "").isEmpty
  }.count
}
func screenLocked() -> Bool {
  guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
  return (session["CGSSessionScreenIsLocked"] as? Bool) == true || (session["CGSSessionScreenIsLocked"] as? Int) == 1
}
func appArg(_ args: [String: Any], open: Bool = false) throws -> AppRef {
  guard let name = args["app"] as? String, !name.isEmpty else { throw Failure("Name the app (name, bundle id, .app path or pid).") }
  if let app = findApp(name) { return AppRef(app: app) }
  guard open else { throw Failure("“\(name)” is not running. Read its state to open it in the background.") }
  return AppRef(app: try openApp(name, hidden: (args["hidden"] as? Bool) ?? false))
}
func int(_ value: Any?) -> Int? { (value as? NSNumber)?.intValue ?? (value as? String).flatMap { Int($0) } }
func number(_ value: Any?) -> Double? { (value as? NSNumber)?.doubleValue ?? (value as? String).flatMap { Double($0) } }

/** Finds `phrase` in `value` (UTF-16 ranges, as accessibility counts them), keeping only places with `prefix` right
 *  before and `suffix` right after. */
func occurrences(of phrase: String, in value: String, prefix: String, suffix: String) -> [NSRange] {
  let whole = value as NSString
  var found: [NSRange] = [], from = 0
  while from < whole.length {
    let hit = whole.range(of: phrase, options: [], range: NSRange(location: from, length: whole.length - from))
    if hit.location == NSNotFound { break }
    if (prefix.isEmpty || whole.substring(to: hit.location).hasSuffix(prefix)) && (suffix.isEmpty || whole.substring(from: hit.location + hit.length).hasPrefix(suffix)) { found.append(hit) }
    from = hit.location + 1
  }
  return found
}

// MARK: - Managed work window
// This helper instance has no route to the personal command dispatcher. The
// main process sends an opaque ID from a single start, never a path or PID.
let workOnly = ProcessInfo.processInfo.environment["MUSTER_WORK_COMPUTER"] == "1"
let workBundles: [String: String] = [
  "com.apple.TextEdit": "/System/Applications/TextEdit.app",
  "com.apple.Notes": "/System/Applications/Notes.app",
  "com.apple.Preview": "/System/Applications/Preview.app",
  "com.apple.iCal": "/System/Applications/Calendar.app",
  "com.apple.mail": "/System/Applications/Mail.app",
  "com.apple.reminders": "/System/Applications/Reminders.app",
  "com.apple.AddressBook": "/System/Applications/Contacts.app",
  "com.apple.iWork.Pages": "/Applications/Pages.app",
  "com.apple.iWork.Numbers": "/Applications/Numbers.app",
  "com.apple.iWork.Keynote": "/Applications/Keynote.app",
  "com.microsoft.Word": "/Applications/Microsoft Word.app",
  "com.microsoft.Excel": "/Applications/Microsoft Excel.app",
  "com.microsoft.Powerpoint": "/Applications/Microsoft PowerPoint.app",
  "com.microsoft.Outlook": "/Applications/Microsoft Outlook.app"
]
// Bind a standard install to a signed, running process. A matching name or
// a copied bundle identifier is not evidence of the application's identity.
func workSigned(_ pid: pid_t, bundle: String) -> Bool {
  var guest: SecCode?, requirement: SecRequirement?
  let attrs = [kSecGuestAttributePid as String: NSNumber(value: pid)] as CFDictionary
  let rule = "anchor apple generic and identifier \"\(bundle)\""
  guard SecCodeCopyGuestWithAttributes(nil, attrs, [], &guest) == errSecSuccess, let code = guest,
        SecRequirementCreateWithString(rule as CFString, [], &requirement) == errSecSuccess,
        let check = requirement else { return false }
  return SecCodeCheckValidity(code, [], check) == errSecSuccess
}
struct WorkTarget {
  let app: NSRunningApplication
  let launched: Date
  let bundle: String
  let name: String
  var pid: pid_t { app.processIdentifier }
  func valid() -> Bool {
    guard !app.isTerminated, !app.isHidden, app.activationPolicy == .regular,
      let current = NSRunningApplication(processIdentifier: pid), current == app,
      current.launchDate == launched, current.bundleIdentifier == bundle,
      let path = workBundles[bundle], current.bundleURL?.resolvingSymlinksInPath().path == path,
      let executable = current.executableURL?.resolvingSymlinksInPath().path,
      executable.hasPrefix(path + "/Contents/MacOS/"), getuid() != 0, geteuid() == getuid() else { return false }
    var proc = kinfo_proc()
    var length = MemoryLayout<kinfo_proc>.stride
    var keys: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
    guard sysctl(&keys, 4, &proc, &length, nil, 0) == 0, length == MemoryLayout<kinfo_proc>.stride else { return false }
    return proc.kp_eproc.e_ucred.cr_uid == geteuid() && proc.kp_eproc.e_pcred.p_ruid == getuid() &&
      proc.kp_eproc.e_pcred.p_svuid == getuid() && workSigned(pid, bundle: bundle)
  }
  func row(_ id: String) -> [String:Any] {
    ["id": id, "name": name, "bundleId": bundle, "owner": true, "pid": Int(pid)]
  }
}
func owned(_ element: AXUIElement, by target: WorkTarget) -> Bool {
  var pid: pid_t = 0
  return AXUIElementGetPid(element, &pid) == .success && pid == target.pid
}
func workWindow(_ target: WorkTarget) throws -> AXUIElement {
  guard target.valid(), AXIsProcessTrusted(), !screenLocked() else { throw Failure("Work app unavailable.") }
  let root = AXUIElementCreateApplication(target.pid)
  AXUIElementSetMessagingTimeout(root, 1.0)
  guard let window = axElement(attr(root, kAXFocusedWindowAttribute)) ?? axElement(attr(root, kAXMainWindowAttribute)),
    owned(window, by: target), str(window, kAXRoleAttribute) == "AXWindow",
    bool(window, kAXMinimizedAttribute) != true, bool(window, kAXModalAttribute) != true,
    let rect = frame(window), !rect.isEmpty,
    let (_, number) = targetWindow(AppRef(app:target.app), window), number != 0
    else { throw Failure("Open a document in the selected app.") }
  return window
}
struct WorkControl {
  let element: AXUIElement
  let role, title: String
  let value: String?
}
var workTargets: [String:WorkTarget] = [:]
var workSelected: String?
var workFront: AXUIElement?
var workControls: [Int:WorkControl] = [:]
let workButtons: Set<String> = ["AXButton","AXCheckBox","AXRadioButton"]
let workFields: Set<String> = ["AXTextField","AXTextArea"]

func workCommand(_ cmd: String, _ args: [String:Any]) throws -> Any {
  guard !screenLocked() else { throw Failure("Screen locked.") }
  if cmd == "work_list" {
    guard workTargets.isEmpty, workSelected == nil else { throw Failure("Start again.") }
    var apps: [[String:Any]] = []
    for app in runningApps() {
      guard let bundle = app.bundleIdentifier, workBundles[bundle] != nil, let launch = app.launchDate,
        let name = app.localizedName, !name.isEmpty else { continue }
      let target = WorkTarget(app: app, launched: launch, bundle: bundle, name: name)
      guard target.valid() else { continue }
      let id = UUID().uuidString
      workTargets[id] = target
      apps.append(target.row(id))
    }
    return ["apps": apps]
  }
  guard let id = args["id"] as? String, let target = workTargets[id] else { throw Failure("Unknown app.") }
  if cmd == "work_state" {
    guard workSelected == nil else { throw Failure("Start again for another read.") }
    workSelected = id
    workTargets = [id:target]
    let window = try workWindow(target)
    workFront = window
    var seen = Set<AXUIElement>(), lines: [String] = [], controls: [[String:Any]] = []
    var remaining = 3000
    let deadline = Date().addingTimeInterval(5)
    func visit(_ node: AXUIElement, _ depth: Int) {
      guard depth < 32, seen.count < 800, remaining > 16, Date() < deadline,
        seen.insert(node).inserted, owned(node, by: target), !secure(node),
        let role = str(node, kAXRoleAttribute), role != "AXMenuBar", role != "AXSheet",
        bool(node, "AXHidden") != true else { return }
      let title = label(node)
      let value = str(node, kAXValueAttribute)
      let number = lines.count + 1
      let short = role.hasPrefix("AX") ? String(role.dropFirst(2)) : role
      if !title.isEmpty || value?.isEmpty == false || workFields.contains(role) {
        var line = "[\(number)] \(short)"
        if !title.isEmpty { line += " \"\(title)\"" }
        if let value, !value.isEmpty, value != title { line += " value=\"\(clip(value, 400))\"" }
        if line.utf16.count < remaining {
          lines.append(line)
          remaining -= line.utf16.count + 1
          if (workButtons.contains(role) || workFields.contains(role)), bool(node,kAXEnabledAttribute) == true,
             (value?.utf16.count ?? 0) <= 400,
             axElement(attr(node,kAXWindowAttribute)) == window {
            controls.append(["element":number,"role":short])
            workControls[number] = WorkControl(element:node,role:role,title:title,value:value)
          }
        }
      }
      for child in children(node) {
        if seen.count >= 800 || remaining <= 16 || Date() >= deadline { break }
        visit(child,depth+1)
      }
    }
    visit(window,0)
    guard try workWindow(target) == window else { throw Failure("Window changed.") }
    return ["app":target.row(id), "state":1, "lines":lines, "controls":controls] as [String:Any]
  }
  guard (cmd == "work_press" || cmd == "work_set"), id == workSelected,
    int(args["state"]) == 1, let index = int(args["element"]), let control = workControls[index],
    let window = workFront else { throw Failure("No approved control.") }
  workControls.removeAll()
  let node = control.element
  guard try workWindow(target) == window, owned(node, by:target), !secure(node),
    str(node,kAXRoleAttribute) == control.role, axElement(attr(node,kAXWindowAttribute)) == window,
    bool(node,kAXEnabledAttribute) == true, bool(node,"AXHidden") != true,
    label(node) == control.title, str(node,kAXValueAttribute) == control.value else { throw Failure("Control changed.") }
  if cmd == "work_press" {
    guard workButtons.contains(control.role), actions(node).contains(kAXPressAction as String),
      target.valid(), !screenLocked(), AXUIElementPerformAction(node,kAXPressAction as CFString) == .success
      else { throw Failure("Control refused the press.") }
  } else {
    guard workFields.contains(control.role), let value = args["value"] as? String, !value.isEmpty,
      value.utf16.count <= 500, value.rangeOfCharacter(from:.controlCharacters) == nil,
      target.valid(), !screenLocked(), AXUIElementSetAttributeValue(node,kAXValueAttribute as CFString,value as CFString) == .success
      else { throw Failure("Control refused the text.") }
  }
  return ["done":true]
}

func handle(_ cmd: String, _ args: [String: Any]) throws -> Any {
  if workOnly { return try workCommand(cmd, args) }
  switch cmd {
  case "permissions":
    return ["accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess(), "locked": screenLocked()]
  case "request_permissions":
    let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    let ax = AXIsProcessTrustedWithOptions(options)
    let screen = CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess()
    return ["accessibility": ax, "screenRecording": screen]
  case "list_apps":
    return ["apps": runningApps().map(describe)]
  case "cursor_debug":
    return agentCursor?.debug() ?? ["enabled": false]
  case "human_input":
    return humanInput.report((args["app"] as? String).flatMap(findApp)?.processIdentifier)
  default: break
  }
  guard AXIsProcessTrusted() else { throw Failure("Accessibility is off for Muster. Turn it on in System Settings → Privacy & Security → Accessibility, then try again.") }
  if screenLocked() { throw Failure("The screen is locked, so Muster does not act on apps. Ask the person to unlock this computer.") }
  switch cmd {
  case "open_app":
    let app = AppRef(app: try openApp((args["app"] as? String) ?? "", hidden: (args["hidden"] as? Bool) ?? false))
    return describe(app.app)
  case "state":
    let app = try appArg(args, open: true)
    humanInput.start()
    if let minMs = int(args["settleMs"]), minMs > 0 { settle(app, minMs: minMs, maxMs: int(args["settleMaxMs"]) ?? 5000) }
    if (args["reset"] as? Bool) == true { registries[app.pid] = Registry() }
    let known = registry(app.pid)
    // A restarted helper starts numbering above every number the server has seen, so an old number never means a new element.
    if let from = int(args["numberFrom"]) { known.next = max(known.next, from) }
    let limit = int(args["limit"]) ?? 600
    let (state, list, lines) = snapshot(app, limit: limit, registry: known)
    if !list.isEmpty { known.prune(keepingWalks: 30) }
    known.state += 1
    var row: [String: Any] = ["state": known.state, "app": describe(app.app), "windows": list, "lines": lines, "truncated": state.count >= limit, "busy": state.busy]
    let away = list.isEmpty ? offSpaceWindows(app.pid) : 0
    if away > 0 { row["offSpaceWindows"] = away }
    else if !list.isEmpty && treeEnabler.thin(app.pid) { row["hint"] = "\(app.app.localizedName ?? "This app") shows only a few of its controls to accessibility, even after Muster asked for its full controls. Use the menu bar, keys and a screenshot, and click by point only where you must." }
    if let focused = focusedElement(app.pid), let index = known.byElement[focused] { row["focused"] = index }
    // A window on another Space cannot be read, but it can be seen: its picture comes with the state.
    if (args["screenshot"] as? Bool) == true || away > 0 { do { row["screenshot"] = try capture(app, maxWidth: int(args["maxWidth"]) ?? 1280) } catch { row["screenshotError"] = (error as? Failure)?.message ?? error.localizedDescription } }
    return row
  case "screenshot":
    return try capture(try appArg(args), maxWidth: int(args["maxWidth"]) ?? 1280)
  case "click":
    let app = try appArg(args)
    let button = (args["button"] as? String) ?? "left", count = int(args["clicks"]) ?? 1
    if let index = int(args["element"]) {
      let target = try element(app, index)
      showCursor(app, at: try? center(target), element: target, args: args); agentCursor?.press(double: count > 1)
      if button == "left" && count == 1 && actions(target).contains(kAXPressAction as String) && AXUIElementPerformAction(target, kAXPressAction as CFString) == .success { return ["via": "press"] }
      if button == "right" && actions(target).contains("AXShowMenu") && AXUIElementPerformAction(target, "AXShowMenu" as CFString) == .success { return ["via": "menu"] }
      click(app, at: try center(target), button: button, count: count); return ["via": "event"]
    }
    guard let x = number(args["x"]), let y = number(args["y"]) else { throw Failure("Give an element number, or x and y in screen points.") }
    showCursor(app, at: CGPoint(x: x, y: y), element: nil, args: args); agentCursor?.press(double: count > 1)
    click(app, at: CGPoint(x: x, y: y), button: button, count: count); return ["via": "event"]
  case "perform_action":
    let app = try appArg(args), target = try element(app, int(args["element"]) ?? -1)
    var name = (args["action"] as? String) ?? "AXPress"
    if !name.hasPrefix("AX") { name = "AX" + name }
    guard actions(target).contains(name) else { throw Failure("That element has no \(name) action. It has: \(actions(target).joined(separator: ", ")).") }
    showCursor(app, at: try? center(target), element: target, args: args); if name == "AXPress" { agentCursor?.press(double: false) }
    let code = AXUIElementPerformAction(target, name as CFString)
    guard code == .success else { throw Failure("The app refused \(name) (\(code.rawValue)).") }
    return ["via": name]
  case "set_value":
    let app = try appArg(args), target = try element(app, int(args["element"]) ?? -1)
    guard let value = args["value"] as? String else { throw Failure("Give the value as text.") }
    if secure(target) { throw Failure("Muster does not fill password fields. Ask the person to enter it.") }
    showCursor(app, at: try? center(target), element: target, args: args)
    let code = AXUIElementSetAttributeValue(target, kAXValueAttribute as CFString, value as CFString)
    guard code == .success else { throw Failure("The element did not accept a value (\(code.rawValue)). Click it and use type_text instead.") }
    return ["via": "value"]
  case "type_text":
    let app = try appArg(args)
    guard let text = args["text"] as? String else { throw Failure("Give the text to type.") }
    let target = try int(args["element"]).map { try element(app, $0) }
    let typingInto = target ?? focusedElement(app.pid)
    showCursor(app, at: typingInto.flatMap { try? center($0) }, element: typingInto, args: args)
    return ["via": try typeText(app, text, into: target)]
  case "paste":
    let app = try appArg(args)
    let plain = args["text"] as? String, html = args["html"] as? String, markdown = args["markdown"] as? String
    guard plain != nil || html != nil || markdown != nil else { throw Failure("Give text, html or markdown to paste.") }
    let target = try int(args["element"]).map { try element(app, $0) }
    let field = target ?? focusedElement(app.pid)
    if let field, secure(field) { throw Failure("Muster does not paste into password fields. Ask the person to enter it.") }
    showCursor(app, at: field.flatMap { try? center($0) }, element: field, args: args)
    if let target { AXUIElementSetAttributeValue(target, kAXFocusedAttribute as CFString, kCFBooleanTrue) }
    let before = field.flatMap(textState)
    let arrived: Bool? = try withClipboard(plain: plain ?? markdown ?? html.map { plainText(fromHTML: $0) }, html: html, markdown: markdown) {
      try pressKeys(app, "cmd+v")
      // The app reads the clipboard when it handles the keys; the person's clipboard goes back only after that.
      if let field, let before { return changes(field, from: before, within: 1.0) }
      RunLoop.current.run(until: Date().addingTimeInterval(0.4))
      return nil
    }
    if arrived == false { throw Failure("Nothing was pasted: \(named(field!)) did not change. Click into it first, or use type_text.") }
    return ["via": arrived == true ? "pasted" : "pasted, unchecked"]
  case "select_text":
    let app = try appArg(args), target = try element(app, int(args["element"]) ?? -1)
    guard let phrase = args["text"] as? String, !phrase.isEmpty else { throw Failure("Give the text to select.") }
    if secure(target) { throw Failure("Muster does not read password fields.") }
    guard let value = attr(target, kAXValueAttribute) as? String else { throw Failure("The text of \(named(target)) can't be read, so “\(phrase)” can't be found in it. Click into it and use keys instead.") }
    let prefix = (args["prefix"] as? String) ?? "", suffix = (args["suffix"] as? String) ?? ""
    let found = occurrences(of: phrase, in: value, prefix: prefix, suffix: suffix)
    guard !found.isEmpty else { throw Failure("“\(phrase)” is not in \(named(target))\(prefix.isEmpty && suffix.isEmpty ? "" : " with that prefix or suffix"). Read the app's state for its text.") }
    guard found.count == 1 else { throw Failure("“\(phrase)” appears \(found.count) times in \(named(target)); add a prefix or suffix (the text right before or after it) to pick one.") }
    let hit = found[0], mode = (args["selection"] as? String) ?? "text"
    var range = mode == "cursor_before" ? CFRange(location: hit.location, length: 0) : mode == "cursor_after" ? CFRange(location: hit.location + hit.length, length: 0) : CFRange(location: hit.location, length: hit.length)
    showCursor(app, at: try? center(target), element: target, args: args)
    AXUIElementSetAttributeValue(target, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    guard let selection = AXValueCreate(.cfRange, &range) else { throw Failure("Could not make the selection.") }
    let code = AXUIElementSetAttributeValue(target, kAXSelectedTextRangeAttribute as CFString, selection)
    guard code == .success else { throw Failure("\(named(target)) did not take the selection (\(code.rawValue)). Click into it and use keys instead.") }
    if let now = textState(target), now.location >= 0, now.location != range.location || now.length != range.length { throw Failure("\(named(target)) did not keep the selection. Click into it and use keys instead.") }
    return ["via": "selection"]
  case "drag":
    let app = try appArg(args)
    guard let fromX = number(args["from_x"]), let fromY = number(args["from_y"]), let toX = number(args["to_x"]), let toY = number(args["to_y"]) else { throw Failure("Give from_x, from_y, to_x and to_y in screen points.") }
    let from = CGPoint(x: fromX, y: fromY), to = CGPoint(x: toX, y: toY)
    let grabbed = sliderTarget(from: from, to: to, pid: app.pid)
    // A slider is set through accessibility below, which works in the background; any other drag needs the window in front.
    if grabbed == nil, let why = dragBlocked(app, from: from, to: to) { return ["refused": "needs_foreground", "app": app.app.localizedName ?? "", "why": why] }
    showCursor(app, at: from, element: nil, args: args); agentCursor?.press(double: false)
    let window = drag(app, from: from, to: to, steps: max(2, min(int(args["steps"]) ?? 16, 60)))
    if let cursor = agentCursor, cursor.visible { cursor.show(at: to, above: cursor.above) }
    // Some macOS versions end a slider's tracking at once when the real mouse button is up, so a posted drag leaves
    // the slider where it was. Then its value goes where the drag ended, through accessibility.
    var via = "drag"
    if let grabbed {
      usleep(50000)
      if numberValue(grabbed.slider).map({ abs($0 - grabbed.value) > grabbed.range * 0.05 }) ?? true, setNumber(grabbed.slider, grabbed.value) { via = "value" }
    }
    // Which window the events named, and whether their place in it was set: what to look at when a drag does nothing.
    return ["via": via, "window": window.map { Int($0.id) as Any } ?? NSNull(), "windowLocation": setWindowLocation != nil]
  case "press_key":
    let app = try appArg(args)
    try pressKeys(app, (args["keys"] as? String) ?? ""); return ["via": "event"]
  case "scroll":
    let app = try appArg(args)
    let direction = (args["direction"] as? String) ?? "down"
    let scrolled = try int(args["element"]).map { try element(app, $0) }
    // Aim at the part of the element that shows (a long text's middle can be far outside its scroll view), else the window.
    let area = scrolled.flatMap(visibleFrame) ?? targetWindow(app, nil)?.0
    let point = area.map { CGPoint(x: $0.midX, y: $0.midY) }
    showCursor(app, at: point, element: scrolled, args: args)
    let sign: Int32 = direction == "up" || direction == "left" ? 1 : -1, sideways = direction == "left" || direction == "right"
    // The scroll area's own scroll bar first: a scroll wheel posted to a process doesn't reach it on every macOS, and the
    // bar moves just that area. Wheel events stay for areas without a bar that takes a value (web content, custom views).
    if let found = scrollBar(for: scrolled, at: point, pid: app.pid, sideways: sideways), let now = numberValue(found.bar) {
      let points = number(args["pages"]).flatMap { $0 > 0 ? found.shown * 0.85 * min($0, 20) : nil } ?? Double(int(args["amount"]) ?? 5) * LINE_POINTS
      let target = min(max(now - Double(sign) * points * found.perPoint, 0), 1)
      if target != now, setNumber(found.bar, target), let moved = numberValue(found.bar), abs(moved - now) > 0.000_1 { return ["via": "value"] }
    }
    if let pages = number(args["pages"]), pages > 0 {
      let extent = Double((sideways ? area?.width : area?.height) ?? 600)
      var left = Int((extent * 0.85 * min(pages, 20)).rounded())
      while left > 0 {
        let step = Int32(min(400, left)); left -= Int(step)
        scroll(app, at: point, dx: sideways ? sign * step : 0, dy: sideways ? 0 : sign * step, pixels: true)
        usleep(12000)
      }
      return ["via": "event"]
    }
    let amount = Int32(int(args["amount"]) ?? 5)
    scroll(app, at: point, dx: sideways ? sign * amount : 0, dy: sideways ? 0 : sign * amount, pixels: false); return ["via": "event"]
  default:
    throw Failure("Unknown command \(cmd).")
  }
}

// MARK: - Loop

// AppKit runs on the main thread (the cursor animates there); stdin is read on its own thread and each request runs to
// completion on the main thread before the next is read, so commands never overlap.
setvbuf(stdout, nil, _IOLBF, 0)
let application = NSApplication.shared
application.setActivationPolicy(.accessory)
Thread.detachNewThread {
  let turn = DispatchSemaphore(value: 0)
  while let line = readLine(strippingNewline: true) {
    DispatchQueue.main.async {
      defer { turn.signal() }
      guard let data = line.data(using: .utf8), let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { reply(["id": NSNull(), "ok": false, "error": "Bad request."]); return }
      let id = request["id"] ?? NSNull(), cmd = (request["cmd"] as? String) ?? ""
      do { reply(["id": id, "ok": true, "result": try handle(cmd, (request["args"] as? [String: Any]) ?? [:])]) }
      catch let failure as Failure { reply(["id": id, "ok": false, "error": failure.message]) }
      catch { reply(["id": id, "ok": false, "error": error.localizedDescription]) }
      if cmd != "cursor_debug" && cmd != "human_input" && agentCursor?.visible == true { cursorRest() }
    }
    turn.wait()
  }
  DispatchQueue.main.sync { treeEnabler.restoreAll() }
  exit(0)
}
// Muster stops the helper with SIGTERM; settings it changed in other apps go back first.
signal(SIGTERM, SIG_IGN)
let terminate = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
terminate.setEventHandler { treeEnabler.restoreAll(); exit(0) }
terminate.resume()
application.run()
