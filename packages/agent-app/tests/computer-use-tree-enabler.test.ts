/** #1244: the macOS helper asks Chromium and Electron apps for their full accessibility tree before reading them.
 *  The enabler block of src/native/computer-use-macos.swift uses Foundation only, so this test cuts it out of the shipped
 *  source and compiles it with a stand-in accessibility layer that logs every call. It runs wherever swiftc is installed
 *  (macOS and Linux); real apps are not involved. */
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'native', 'computer-use-macos.swift'), 'utf8');

const HARNESS = String.raw`
import Foundation
var log: [String] = []
struct FakeApp { var accepts: Set<String>; var values: [String: Bool]; var chromium: Bool; var tree: Int; var full: Int; var fillsOn: String? }
var apps: [Int32: FakeApp] = [
  101: FakeApp(accepts: ["AXManualAccessibility", "AXEnhancedUserInterface"], values: [:], chromium: true, tree: 3, full: 180, fillsOn: "AXManualAccessibility"),   // Electron
  202: FakeApp(accepts: ["AXEnhancedUserInterface"], values: ["AXEnhancedUserInterface": false], chromium: false, tree: 40, full: 40, fillsOn: nil),          // AppKit
  303: FakeApp(accepts: ["AXEnhancedUserInterface"], values: ["AXEnhancedUserInterface": false], chromium: true, tree: 4, full: 150, fillsOn: "AXEnhancedUserInterface"), // older Chromium
  404: FakeApp(accepts: ["AXEnhancedUserInterface"], values: ["AXEnhancedUserInterface": true], chromium: true, tree: 150, full: 150, fillsOn: nil),          // screen reader on
  505: FakeApp(accepts: ["AXManualAccessibility"], values: [:], chromium: true, tree: 3, full: 3, fillsOn: nil),                                               // never fills in
]
var filling: [Int32: Int] = [:]
let enabler = TreeEnabler(TreeAccess(
  set: { pid, name, on in
    log.append("set \(pid) \(name) \(on)")
    guard apps[pid]!.accepts.contains(name) else { return false }
    apps[pid]!.values[name] = on
    if on && apps[pid]!.fillsOn == name { filling[pid] = 2 }
    return true
  },
  get: { pid, name in log.append("get \(pid) \(name)"); return apps[pid]!.values[name] },
  count: { pid in
    log.append("count \(pid)")
    if let left = filling[pid] { if left == 0 { apps[pid]!.tree = apps[pid]!.full; filling[pid] = nil } else { filling[pid] = left - 1 } }
    return apps[pid]!.tree
  },
  chromium: { pid in apps[pid]!.chromium },
  pause: { ms in log.append("pause \(ms)") }
), waitMs: 1000, stepMs: 100)
/** As snapshot() does: prepare, then read. */
func snapshot(_ pid: Int32) { enabler.prepare(pid); log.append("read \(pid)") }
for pid: Int32 in [101, 101, 202, 303, 404, 505, 505] { snapshot(pid) }
let thin = ["101": enabler.thin(101), "505": enabler.thin(505)]
log.append("restore")
enabler.restoreAll()
let data = try! JSONSerialization.data(withJSONObject: ["log": log, "thin": thin], options: [])
print(String(data: data, encoding: .utf8)!)
`;

let dir: string | undefined;
after(() => { if (dir) fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}); });
let swiftc: string | undefined;
try { swiftc = execFileSync('which', [process.env.SWIFTC || 'swiftc']).toString().trim() || undefined; } catch {}

/** Compiles the shipped enabler block with the harness and runs it once. */
let ran: {log: string[]; thin: Record<string, boolean>} | undefined;
function run(t: test.TestContext) {
  if (!swiftc) { t.skip('swiftc is not installed'); return undefined; }
  if (ran) return ran;
  const block = source.match(/\/\/ BEGIN tree-enabler[\s\S]*?\/\/ END tree-enabler/)?.[0];
  assert.ok(block, 'computer-use-macos.swift has a tree-enabler block');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muster-tree-enabler-'));
  fs.writeFileSync(path.join(dir, 'enabler.swift'), `import Foundation\n${block}\n`);
  fs.writeFileSync(path.join(dir, 'main.swift'), HARNESS);
  execFileSync(swiftc, ['-o', path.join(dir, 'harness'), path.join(dir, 'enabler.swift'), path.join(dir, 'main.swift')], {cwd: dir, stdio: ['ignore', 'ignore', 'inherit']});
  ran = JSON.parse(execFileSync(path.join(dir, 'harness'), {cwd: dir}).toString());
  return ran;
}
const of = (log: string[], pid: number) => log.filter(line => line.split(' ')[1] === String(pid) || line === `read ${pid}`);

// Spec: MUS-SPEC-14-1244A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1244a)
test('MUS-SPEC-14-1244A: the first read of an Electron app sets AXManualAccessibility before reading, once per process, and waits for the tree', {timeout: 240_000}, t => {
  const result = run(t); if (!result) return;
  const {log} = result;
  const electron = log.slice(0, log.indexOf('read 101') + 1);
  assert.equal(electron[0], 'set 101 AXManualAccessibility true', `the first call for the app turns its tree on: ${electron.join(' | ')}`);
  assert.ok(electron.includes('pause 100'), 'it waits for the tree to fill in before the read');
  assert.ok(electron.filter(line => line === 'pause 100').length < 10, 'and stops waiting once the tree has filled in');
  assert.equal(log.filter(line => line.startsWith('set 101')).length, 1, 'a second read of the same process sets nothing again');
  assert.equal(log.filter(line => line === 'read 101').length, 2);
  assert.ok(!log.some(line => line.startsWith('set 101 AXEnhancedUserInterface')), 'an app that takes AXManualAccessibility is not given AXEnhancedUserInterface');
  assert.equal(result.thin['101'], false);

  // An AppKit app refuses AXManualAccessibility and is left alone: no other attribute, no wait.
  assert.deepEqual(of(log, 202), ['set 202 AXManualAccessibility true', 'read 202']);
});

// Spec: MUS-SPEC-14-1244B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1244b)
test('MUS-SPEC-14-1244B: older Chromium gets AXEnhancedUserInterface, which is turned off again, and a tree that stays thin is noted', {timeout: 240_000}, t => {
  const result = run(t); if (!result) return;
  const {log} = result;
  const restore = log.indexOf('restore');
  const older = of(log.slice(0, restore), 303);
  assert.deepEqual(older.slice(0, 3), ['set 303 AXManualAccessibility true', 'get 303 AXEnhancedUserInterface', 'set 303 AXEnhancedUserInterface true']);
  assert.equal(older.at(-1), 'read 303');
  assert.ok(log.slice(restore).includes('set 303 AXEnhancedUserInterface false'), 'what the helper turned on, it turns off when it ends');

  // A screen reader already turned it on: the helper neither sets it nor turns it off.
  assert.ok(!log.some(line => line.startsWith('set 404 AXEnhancedUserInterface')));

  // An app whose tree never fills in is waited for at most a second, once, and the answer says so.
  const thin = of(log, 505);
  assert.equal(thin.filter(line => line.startsWith('set')).length, 1);
  assert.equal(log.filter(line => line === 'pause 100').length - log.slice(0, log.indexOf('set 505 AXManualAccessibility true')).filter(line => line === 'pause 100').length, 10);
  assert.equal(result.thin['505'], true);
  assert.deepEqual(log.slice(restore), ['restore', 'set 303 AXEnhancedUserInterface false']);
});

// Spec: MUS-SPEC-14-1244C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1244c)
test('MUS-SPEC-14-1244C: the shipped helper prepares every app before it reads it and restores on SIGTERM and at the end of input', () => {
  const snapshot = source.match(/func snapshot\([^)]*\)[^{]*\{\n([^\n]*)/)?.[1] ?? '';
  assert.match(snapshot, /^\s*treeEnabler\.prepare\(app\.pid\)/, 'the first line of snapshot() prepares the app');
  assert.match(source, /makeSignalSource\(signal: SIGTERM[\s\S]*?treeEnabler\.restoreAll\(\)/, 'SIGTERM (how Muster stops the helper) restores first');
  assert.match(source, /treeEnabler\.restoreAll\(\) \}\n\s*exit\(0\)/, 'so does the end of input');
  assert.match(source, /row\["hint"\] = [^\n]*treeEnabler|treeEnabler\.thin\(app\.pid\)\s*\{\s*row\["hint"\]/, 'a thin tree becomes the hint the MCP shows');
});
