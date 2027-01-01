#!/usr/bin/env node
// Stand-in for the native computer-use helper (#906): the same JSON-lines protocol on stdin/stdout, driven by a control
// file the test rewrites (FAKE_HELPER_CONTROL) and logging every request it receives, before answering, to FAKE_HELPER_LOG
// (a request refused because the screen is locked is logged with `refused: true`: it reached the helper but did nothing).
// It lets the workflow tests start the shipped dist/main/computer-mcp.cjs on any machine and play the parts of the
// desktop that a test cannot stage safely: the person's own input, a locked screen, another Space, a helper that dies.
//
// Control file (all optional):
//   lines            state lines, as the helper prints them
//   windows          number of windows on this Space (default 1)
//   offSpaceWindows  windows on another Space
//   locked           the screen is locked: everything except permissions, list_apps and human_input is refused
//   human            {app, at}: the person's last click or key went to `app` at `at` (epoch ms)
//   dieOn            {cmd}: exit without answering when this command arrives (once per control file)
//   exitAfter        {cmd}: answer this command, then exit (once per control file)
//   needsForeground  the app's window is behind another window: a drag posts nothing and answers needs_foreground
import fs from 'node:fs';
import readline from 'node:readline';

const controlFile = process.env.FAKE_HELPER_CONTROL, logFile = process.env.FAKE_HELPER_LOG;
const DEFAULT_LINES = ['[1] Window "Fixture" actions=Raise', '  [2] TextArea "Notes" focused', '  [3] Button "Add one"', '  [4] StaticText value="Count 0"', '[5] MenuBarItem "Fixture"'];
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const control = () => { try { return JSON.parse(fs.readFileSync(controlFile, 'utf8')); } catch { return {}; } };
/** A one-shot fault fires once per control file: a marker next to the file remembers it across restarts. */
const once = (kind, cmd) => { const marker = `${controlFile}.${kind}-${cmd}`; if (fs.existsSync(marker)) return false; fs.writeFileSync(marker, String(process.pid)); return true; };
let state = 0;

const answer = (id, result) => process.stdout.write(JSON.stringify({id, ok: true, result}) + '\n');
const refuse = (id, error) => process.stdout.write(JSON.stringify({id, ok: false, error}) + '\n');

readline.createInterface({input: process.stdin}).on('line', line => {
  let request;
  try { request = JSON.parse(line); } catch { refuse(null, 'Bad request.'); return; }
  const {id, cmd, args = {}} = request, now = control();
  // Like the native helper, a locked screen refuses a command before it does anything; the log marks it as refused.
  const refused = !!now.locked && !['permissions', 'list_apps', 'human_input'].includes(cmd);
  if (logFile) fs.appendFileSync(logFile, JSON.stringify({cmd, args, pid: process.pid, at: Date.now(), ...(refused ? {refused: true} : {})}) + '\n');
  if (now.dieOn?.cmd === cmd && once('died', cmd)) process.exit(3);
  const app = {name: String(args.app ?? 'Fixture'), pid: 4242, bundleId: 'dev.themuster.fixture.fake'};
  if (cmd === 'permissions') return answer(id, {accessibility: true, screenRecording: true, locked: !!now.locked});
  if (cmd === 'list_apps') return answer(id, {apps: [{...app, name: 'Fixture', active: false}]});
  if (cmd === 'human_input') return answer(id, {lastInputAt: now.human && now.human.app === args.app ? now.human.at : 0, idleMs: now.human ? Date.now() - now.human.at : 3_600_000});
  if (refused) return refuse(id, 'The screen is locked, so Muster does not act on apps. Ask the person to unlock this computer.');
  let result;
  if (cmd === 'state') {
    state += 1;
    const windows = now.windows ?? 1;
    result = {state, app, windows: Array.from({length: windows}, () => ({title: 'Fixture', frame: [0, 380, 420, 290]})), lines: now.lines ?? DEFAULT_LINES, truncated: false, busy: false};
    if (now.offSpaceWindows) { result.offSpaceWindows = now.offSpaceWindows; result.lines = (now.lines ?? DEFAULT_LINES).filter(row => row.includes('MenuBarItem')); result.screenshot = {png: PNG, width: 1, height: 1}; }
  } else if (cmd === 'screenshot') result = {png: PNG, width: 1, height: 1};
  else if (cmd === 'drag' && now.needsForeground) result = {refused: 'needs_foreground', app: app.name, why: 'covered'};
  else if (['click', 'perform_action', 'select_text', 'drag'].includes(cmd)) result = {via: cmd === 'click' ? 'press' : cmd};
  else if (['type_text', 'set_value', 'paste'].includes(cmd)) result = {via: cmd === 'paste' ? 'pasted' : 'inserted'};
  else if (['press_key', 'scroll'].includes(cmd)) result = {via: 'event'};
  else return refuse(id, `Unknown command ${cmd}.`);
  answer(id, result);
  if (now.exitAfter?.cmd === cmd && once('exited', cmd)) setTimeout(() => process.exit(0), 20);
});
