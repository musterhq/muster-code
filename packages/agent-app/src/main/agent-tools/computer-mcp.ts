/** The muster_computer MCP server (#721, #906): newline-delimited JSON-RPC on stdio. It owns one native helper process
 *  (dist/main/muster-computer on macOS) and turns its JSON-lines protocol into a small, model-friendly tool set.
 *  Every action waits for the app to settle and answers with what changed, and a read answers with the changes since the
 *  last read, so the model reads each state once. A read-only chat gets the read tools only.
 *
 *  It keeps a run going through what happens on a real desktop: while the person has control (Take control, or their own
 *  click or key in the driven app) no action is carried out and the step waits for them; a locked screen holds the step
 *  until it is unlocked; a helper that stops is started again without ever sending an action twice; and a window on
 *  another Space still answers with its menu bar and a screenshot. */
import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process';
import fs from 'node:fs';
import type {McpToolResult} from './browser-tools.ts';
import {COMPUTER_PACK, LAZY_TOOLS_ENV, proxySpec, resolveProxyCall} from '../../shared/tool-packs.ts';

type Message = {jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown>};
type Schema = Record<string, unknown>;
export interface ComputerToolSpec { name: string; description: string; mutates: boolean; inputSchema: Schema }
const obj = (properties: Schema, required: string[] = []): Schema => ({type: 'object', properties, required, additionalProperties: false});
const app = {app: {type: 'string', description: 'App name, bundle id, .app path or pid.'}};
const element = {element: {type: 'integer', description: 'Element number from the latest state of this app.'}};
const point = (what: string) => ({type: 'number', description: `${what}, in screen points (window frames in get_app_state use the same space).`});

export const COMPUTER_TOOL_SPECS: ComputerToolSpec[] = [
  {name: 'list_apps', mutates: false, description: 'Running apps with their names, bundle ids and pids.', inputSchema: obj({})},
  {name: 'get_app_state', mutates: false, description: 'The app\'s windows and accessibility tree as numbered lines ([N] Role "title"). The first read of an app is the whole tree with its window frames; later reads list only what changed since the last read (full:true gives the whole tree again). Opens the app in the background if it is not running. screenshot:true adds an image of its front window.', inputSchema: obj({...app, full: {type: 'boolean', description: 'The whole tree, not only the changes.'}, screenshot: {type: 'boolean'}}, ['app'])},
  {name: 'click', mutates: true, description: 'Click an element by number (preferred) or at x,y screen points. Returns what changed.', inputSchema: obj({...app, ...element, x: {type: 'number'}, y: {type: 'number'}, button: {type: 'string', enum: ['left', 'right']}, clicks: {type: 'integer', minimum: 1, maximum: 3}}, ['app'])},
  {name: 'type_text', mutates: true, description: 'Type text into an element, or at the caret of the focused field (or over what select_text selected) when no element is given. A newline is typed as Return. Checks that the text arrived. Returns what changed.', inputSchema: obj({...app, ...element, text: {type: 'string'}}, ['app', 'text'])},
  {name: 'paste', mutates: true, description: 'Paste text, HTML or Markdown into an element or the focused field, as the app\'s own Paste does: keeps formatting in rich text editors and is quicker than typing long text. Give text as well as html or markdown for apps that only take plain text. The person\'s clipboard is put back afterwards. Returns what changed.', inputSchema: obj({...app, ...element, text: {type: 'string'}, html: {type: 'string'}, markdown: {type: 'string'}}, ['app'])},
  {name: 'set_value', mutates: true, description: 'Set a text field\'s or control\'s value directly. Returns what changed.', inputSchema: obj({...app, ...element, value: {type: 'string'}}, ['app', 'element', 'value'])},
  {name: 'select_text', mutates: true, description: 'Select a phrase in a text element (selection "text", the default), or put the caret just before or after it ("cursor_before", "cursor_after"), so the next type_text or paste replaces or extends it. When the phrase appears more than once, add the text right before it (prefix) or after it (suffix). Returns what changed.', inputSchema: obj({...app, ...element, text: {type: 'string'}, prefix: {type: 'string'}, suffix: {type: 'string'}, selection: {type: 'string', enum: ['text', 'cursor_before', 'cursor_after']}}, ['app', 'element', 'text'])},
  {name: 'press_key', mutates: true, description: 'Press keys in the app, e.g. "Return", "cmd+s", "shift+tab". Goes to the app, not to global shortcuts. Returns what changed.', inputSchema: obj({...app, keys: {type: 'string'}}, ['app', 'keys'])},
  {name: 'perform_action', mutates: true, description: 'Run an accessibility action on an element, e.g. AXPress, AXShowMenu, AXIncrement. Returns what changed.', inputSchema: obj({...app, ...element, action: {type: 'string'}}, ['app', 'element', 'action'])},
  {name: 'scroll', mutates: false, description: 'Scroll an element or the front window, by amount lines (default 5) or by pages. Returns what changed.', inputSchema: obj({...app, ...element, direction: {type: 'string', enum: ['up', 'down', 'left', 'right']}, amount: {type: 'integer'}, pages: {type: 'number', minimum: 0.1, maximum: 20, description: 'Pages of the element\'s visible height; use instead of amount.'}}, ['app'])},
  {name: 'drag', mutates: true, description: 'Drag from one screen point to another, e.g. a slider thumb, a splitter or an item into a list. Goes to the app, not the person\'s pointer. Returns what changed.', inputSchema: obj({...app, from_x: point('Start x'), from_y: point('Start y'), to_x: point('End x'), to_y: point('End y')}, ['app', 'from_x', 'from_y', 'to_x', 'to_y'])},
  {name: 'screenshot', mutates: false, description: 'Image of the app\'s front window. Prefer get_app_state: it is cheaper and gives element numbers.', inputSchema: obj(app, ['app'])},
];
/** The tools that act on an app. Each waits while the person has control; reads never wait. */
const ACTIONS = new Set(['click', 'type_text', 'paste', 'set_value', 'select_text', 'press_key', 'perform_action', 'scroll', 'drag']);
export const COMPUTER_INSTRUCTIONS = 'Drives macOS apps through their accessibility tree; input goes to the target app, so the person keeps their pointer, focus and clipboard. Loop: get_app_state, act on [N] element numbers, read the changes each action returns. Element numbers belong to the latest state: after an action, use the numbers it returns. get_app_state lists only what changed since the last read; full:true gives the whole tree. Never sleep; actions already wait for the app to settle. A sheet or dialog shows up in the changes: handle it before going on. For long or formatted text use paste; to replace or extend part of a field, select_text and then type_text or paste; drag takes screen points from the window frames. When an answer says the person has control, they are using the app themselves: wait for them and never work around it. The step carries on with a fresh read once they hand it back. A drag that answers needs_foreground cannot reach the window: never bring the app forward yourself.';

/** What the helper answers: a JSON object, or an error message. */
export type HelperCall = ((cmd: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>) & {generation?(): number};
/** The helper stopped with this request outstanding. `delivered` is false only when the request certainly never reached
 *  it, so an action may be sent again; otherwise it may have been carried out. */
export class HelperStopped extends Error { constructor(message: string, readonly delivered: boolean) { super(message); } }

export interface ComputerLease { owner: 'agent' | 'user'; reason?: 'input' }
/** The chat's take-control lease in Muster. Undefined answers mean Muster could not be reached: the agent goes on. */
export interface LeaseClient {
  lease(): Promise<ComputerLease | undefined>;
  control(owner: 'agent' | 'user', reason?: 'input', onlyIfAuto?: boolean): Promise<ComputerLease | undefined>;
  /** #906: the wait for Hand back ran out; Muster pauses the run until the person hands control back. */
  park?(): Promise<{paused: boolean; expiresAt?: string} | undefined>;
}
export interface ComputerToolsOptions {
  readOnly?: boolean;
  lease?: LeaseClient;
  /** How often a waiting step looks again (lease, idle, lock), in ms. */
  pollMs?: number;
  /** How long an action waits for the person to hand control back. */
  waitMs?: number;
  /** How long the person must leave the driven app alone before a pause their own input started ends by itself. */
  idleMs?: number;
  /** How long a step waits for the screen to unlock. */
  lockWaitMs?: number;
}
type Progress = (message: string) => void;
interface AppMemory { lines: string[]; state: number; offSpace: boolean; needsFull: boolean; name: string }

/** Every wait inside one tool call stays under this, so the answer beats the agent's tool timeout (90 s for muster_computer). */
const CALL_BUDGET_MS = 70_000;
const HELPER_TIMEOUT_MS = 40_000;
const SETTLE_MS = 250;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const elementNumber = (line: string) => /^\s*\[(\d+)\]/.exec(line)?.[1];
/** Line-level change set between two states of one app: kept lines are not repeated, and an element whose line changed
 *  (same [N], new value or title) is reported once, as its new line. */
export function stateDelta(before: readonly string[], after: readonly string[]): {changed: string[]; added: string[]; removed: string[]} {
  const old = new Map<string, number>(), next = new Map<string, number>();
  for (const line of before) old.set(line, (old.get(line) ?? 0) + 1);
  const fresh: string[] = [];
  for (const line of after) { const left = old.get(line) ?? 0; if (left > 0) old.set(line, left - 1); else fresh.push(line); next.set(line, (next.get(line) ?? 0) + 1); }
  const stale: string[] = [];
  for (const line of before) { const left = next.get(line) ?? 0; if (left > 0) next.set(line, left - 1); else stale.push(line); }
  const staleNumbers = new Set(stale.map(elementNumber).filter(Boolean)), freshNumbers = new Set(fresh.map(elementNumber).filter(Boolean));
  const same = (line: string, other: Set<string | undefined>) => { const number = elementNumber(line); return !!number && other.has(number); };
  return {changed: fresh.filter(line => same(line, staleNumbers)), added: fresh.filter(line => !same(line, staleNumbers)), removed: stale.filter(line => !same(line, freshNumbers))};
}

const text = (value: string, isError = false): McpToolResult => ({content: [{type: 'text', text: value}], ...(isError ? {isError: true} : {})});
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);
const header = (row: Record<string, unknown>) => {
  const info = (row.app ?? {}) as Record<string, unknown>;
  const windows = Array.isArray(row.windows) ? row.windows.length : 0;
  return `${String(info.name ?? 'App')} · state ${String(row.state)} · ${windows} window${windows === 1 ? '' : 's'}${typeof row.focused === 'number' ? ` · focused [${row.focused}]` : ''}${row.busy ? ' · still loading' : ''}${row.truncated ? ' · tree truncated' : ''}`;
};
/** `Windows: "Title" x=0 y=25 w=800 h=600`: where each window is, in the screen points click and drag take. */
const windowFrames = (windows: Array<Record<string, unknown>>) => {
  const rows = windows.flatMap(row => Array.isArray(row.frame) && row.frame.length === 4 && row.frame.every(value => typeof value === 'number')
    ? [`"${String(row.title ?? '')}" ${(row.frame as number[]).map((value, index) => `${'xywh'[index]}=${Math.round(value)}`).join(' ')}`] : []);
  return rows.length ? `Windows: ${rows.join('; ')}` : '';
};

/** Holds the per-app memory that makes each answer a delta, and the waits that keep a run going. Exported for tests. */
export class ComputerTools {
  private readonly memory = new Map<string, AppMemory>();
  /** The name the model used for an app, mapped to the pid its states are kept under. */
  private readonly aliases = new Map<string, string>();
  /** Per app (as the model names it): from when the person's own input there pauses the session. */
  private readonly since = new Map<string, number>();
  /** The highest element number any state showed, so a restarted helper never reuses one. */
  private highest = 0;
  private generation = 0;
  private readonly readOnly: boolean;
  private readonly pollMs: number;
  private readonly waitMs: number;
  private readonly idleMs: number;
  private readonly lockWaitMs: number;
  constructor(private readonly helper: HelperCall, private readonly options: ComputerToolsOptions = {}) {
    this.readOnly = options.readOnly ?? false;
    this.pollMs = options.pollMs ?? 500;
    this.waitMs = options.waitMs ?? 45_000;
    this.idleMs = options.idleMs ?? 5000;
    this.lockWaitMs = options.lockWaitMs ?? 45_000;
  }
  specs(): ComputerToolSpec[] { return this.readOnly ? COMPUTER_TOOL_SPECS.filter(spec => !spec.mutates) : COMPUTER_TOOL_SPECS; }

  async call(name: string, raw: unknown, progress?: Progress): Promise<McpToolResult> {
    const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? {...raw as Record<string, unknown>} : {};
    const spec = COMPUTER_TOOL_SPECS.find(row => row.name === name);
    if (!spec) return text(`Unknown tool ${name}.`, true);
    if (spec.mutates && this.readOnly) return text('This chat is read-only, so Muster does not click, type or change apps here.', true);
    const appName = String(args.app ?? ''), started = Date.now();
    try {
      if (name === 'list_apps') {
        const apps = ((await this.run(name, 'list_apps', {}, 'read', started, progress)).apps ?? []) as Array<Record<string, unknown>>;
        return text(apps.map(row => `${String(row.name)}${row.bundleId ? ` (${String(row.bundleId)})` : ''} pid ${String(row.pid)}${row.active ? ' · front' : ''}`).join('\n') || 'No apps are running.');
      }
      if (name === 'screenshot') return this.image(await this.run(name, 'screenshot', {app: args.app}, 'read', started, progress));
      if (name === 'get_app_state') {
        const lease = await this.options.lease?.lease();
        const result = await this.state(name, appName, args.full === true ? 'full' : 'read', args.screenshot === true, started, progress);
        if (lease?.owner === 'user') result.content.unshift({type: 'text', text: 'The person has control right now: reading works, and actions wait until they hand it back.'});
        return result;
      }
      if (!ACTIONS.has(name)) return text(`Unknown tool ${name}.`, true);
      const paused = await this.gate(name, appName, started, progress);
      if (paused) return paused;
      const target = this.describe(appName, args.element);
      const via = await this.run(name, name, args, 'action', started, progress);
      // #1232: the helper posted nothing, because the drag can't reach the window in the background. Never "Done".
      if (via.refused === 'needs_foreground') return this.needsForeground(String(via.app || this.label(appName)), via.why === 'no window');
      const done = `Done (${String(via.via ?? 'ok')})${target ? ` · ${target}` : ''}`;
      let result: McpToolResult;
      try { result = await this.state(name, appName, 'action', false, started, progress); } catch (error) { return text(`${done}\nThe app could not be read afterwards: ${messageOf(error)}`); }
      result.content.unshift({type: 'text', text: done});
      return result;
    } catch (error) {
      return text(messageOf(error), true);
    }
  }

  /** #1232: an honest failure for a drag the app's window must be in front for. Muster never brings it forward by
   *  itself, in Full access too: only the person does. */
  private needsForeground(app: string, noWindow: boolean): McpToolResult {
    const why = noWindow ? `${app} has no window where the drag starts (it may be hidden or minimized)` : `${app}'s window is behind other windows`;
    return text([
      `Couldn't drag: ${why}, and a drag only reaches the window in front. Nothing was moved (needs_foreground).`,
      `Don't bring ${app} forward yourself. Do it another way that works in the background (a menu item, keys, perform_action or set_value), or ask the person to bring ${app} to the front and then drag again.`,
    ].join('\n'), true);
  }

  /** `Button "Add one"` for an element number of the app's latest state; the transcript names the step with it. */
  private describe(appName: string, element: unknown): string {
    if (typeof element !== 'number') return '';
    const lines = this.memory.get(this.key(appName))?.lines ?? [];
    const line = lines.find(row => elementNumber(row) === String(element));
    const match = line && /^\s*\[\d+\]\s+(\S+)(?:\s+"([^"]*)")?/.exec(line);
    return match ? (match[2] ? `${match[1]} "${match[2]}"` : match[1]!) : '';
  }
  private key(appName: string) { return this.aliases.get(appName) ?? appName; }
  private label(appName: string) { return this.memory.get(this.key(appName))?.name ?? appName; }
  private markFull(appName: string) { const row = this.memory.get(this.key(appName)); if (row) row.needsFull = true; }
  private markAllFull() { for (const row of this.memory.values()) row.needsFull = true; }

  private image(row: Record<string, unknown>): McpToolResult {
    if (typeof row.png !== 'string') return text('No image came back.', true);
    return {content: [{type: 'image', data: row.png, mimeType: 'image/png'} as never, {type: 'text', text: `${String(row.width)}×${String(row.height)} px`}]};
  }

  /** One helper request, kept going through a locked screen and a helper that stopped. A read is retried once on a new
   *  helper; an action only when the old helper certainly never got it, so nothing is ever done twice. */
  private async run(name: string, cmd: string, args: Record<string, unknown>, kind: 'read' | 'action', started: number, progress?: Progress): Promise<Record<string, unknown>> {
    let retried = false, lockDeadline: number | undefined;
    for (;;) {
      try {
        return await this.helper(cmd, args);
      } catch (error) {
        if (error instanceof HelperStopped) {
          this.markAllFull();
          if (!retried && (kind === 'read' || !error.delivered)) { retried = true; continue; }
          if (kind === 'read') throw new Error(`The computer-use helper stopped twice while answering ${name}, so nothing came back. Try ${name} again.`);
          if (!error.delivered) throw new Error(`The computer-use helper could not be started again, so the ${name} was not done. Try again.`);
          throw new Error(`The computer-use helper restarted while doing ${name}, so it may or may not have happened. Read the app again with get_app_state before acting.`);
        }
        if (!/screen is locked/i.test(messageOf(error))) throw error;
        if (lockDeadline === undefined) {
          lockDeadline = Math.min(Date.now() + this.lockWaitMs, started + CALL_BUDGET_MS);
          progress?.('Waiting for the screen to unlock');
        }
        await this.untilUnlocked(name, kind, lockDeadline);
        this.markAllFull();
      }
    }
  }

  private async untilUnlocked(name: string, kind: 'read' | 'action', deadline: number): Promise<void> {
    while (Date.now() < deadline) {
      await sleep(Math.max(10, Math.min(this.pollMs, deadline - Date.now())));
      try { if ((await this.helper('permissions', {})).locked !== true) return; } catch {}
    }
    throw new Error(`Still waiting for the screen to unlock, so ${kind === 'read' ? 'the app was not read' : 'nothing was done'}. Call ${name} again to keep waiting; only the person can unlock it.`);
  }

  /** When the person last clicked or typed in the app themselves (epoch ms; 0 when unknown). */
  private async lastInput(appName: string): Promise<number> {
    try { return Number((await this.helper('human_input', {app: appName})).lastInputAt) || 0; } catch { return 0; }
  }

  /** Holds an action while the person has control. Their own click or key in the driven app takes control for them (the
   *  picture-in-picture then shows Hand back); Hand back, or leaving that app alone for a moment, gives it back. A held
   *  action is never carried out afterwards: its numbers are from before, so the answer is a fresh full read instead. */
  private async gate(name: string, appName: string, started: number, progress?: Progress): Promise<McpToolResult | undefined> {
    const lease = this.options.lease;
    if (!lease) return undefined;
    let current = await lease.lease();
    if (!current) return undefined;
    if (current.owner === 'agent') {
      const since = this.since.get(appName);
      if (since === undefined) { this.since.set(appName, Date.now()); return undefined; }
      if (!(await this.lastInput(appName) > since)) return undefined;
      current = await lease.control('user', 'input');
      if (current?.owner !== 'user') return undefined;
    }
    const shown = this.label(appName);
    progress?.(`The person has control of ${shown}; waiting for them to hand it back.`);
    this.markFull(appName);
    const deadline = Math.min(Date.now() + this.waitMs, started + CALL_BUDGET_MS);
    while (Date.now() < deadline) {
      await sleep(Math.max(10, Math.min(this.pollMs, deadline - Date.now())));
      const now = await lease.lease();
      if (!now || now.owner === 'agent') return this.resumed(name, appName, 'handback', started, progress);
      if (now.reason === 'input' && Date.now() - await this.lastInput(appName) >= this.idleMs) {
        const back = await lease.control('agent', undefined, true);
        if (!back || back.owner === 'agent') return this.resumed(name, appName, 'idle', started, progress);
      }
    }
    // #906: a Take control the person pressed pauses the run instead of ending it (Muster checks which kind it is), and
    // Hand back carries it on in this chat.
    const parked = await lease.park?.();
    if (parked?.paused) return text(`The person still has control of ${shown}. Nothing was done. Muster paused this run: it carries on in this chat when they hand control back, and then you read the app again with get_app_state before acting. Stop now: end your turn with one short line saying you are waiting for them, and call no more tools.`, true);
    return text(`The person still has control of ${shown}. Nothing was done. Read the app again with get_app_state once they hand it back.`, true);
  }

  private async resumed(name: string, appName: string, why: 'handback' | 'idle', started: number, progress?: Progress): Promise<McpToolResult> {
    this.since.set(appName, Date.now());
    this.markFull(appName);
    const result = await this.state(name, appName, 'full', false, started, progress);
    const lead = why === 'idle' ? `The person stopped using ${this.label(appName)}, so control is back with Muster.` : 'Control is back with Muster.';
    result.content.unshift({type: 'text', text: `${lead} The ${name} was not done, because the person may have changed the app while they had it. Here is the app now; act on these numbers.`});
    return result;
  }

  /** Reads the app. `read` answers with the changes since the last read, `action` with what the action changed, `full`
   *  with the whole tree. The first read of an app, and the first after a pause, a locked screen, a helper restart or
   *  the window moving to or from another Space, is always the whole tree. */
  private async state(name: string, appName: string, mode: 'read' | 'action' | 'full', screenshot: boolean, started: number, progress?: Progress): Promise<McpToolResult> {
    const row = await this.run(name, 'state', {app: appName, settleMs: SETTLE_MS, numberFrom: this.highest + 1, ...(screenshot ? {screenshot: true} : {})}, 'read', started, progress);
    const generation = this.helper.generation?.() ?? 0;
    if (generation !== this.generation) { this.generation = generation; this.markAllFull(); }
    const lines = Array.isArray(row.lines) ? row.lines.map(String) : [];
    const info = (row.app ?? {}) as Record<string, unknown>;
    const key = String(info.pid ?? appName), shown = String(info.name ?? appName);
    this.aliases.set(appName, key);
    if (!this.since.has(appName)) this.since.set(appName, Date.now());
    for (const line of lines) this.highest = Math.max(this.highest, Number(elementNumber(line) ?? 0));
    const windows = Array.isArray(row.windows) ? row.windows as Array<Record<string, unknown>> : [];
    const offSpace = !windows.length && Number(row.offSpaceWindows) > 0;
    const before = this.memory.get(key);
    this.memory.set(key, {lines, state: Number(row.state) || 0, offSpace, needsFull: false, name: shown});
    const parts: string[] = [header(row)];
    if (offSpace) parts.push(`${shown}'s window is on another Space, so its controls can't be read from here. The menu bar and a screenshot still work, and its element numbers come back once the window is on this Space. Keep going with the menu bar, keys or other work; ask the person to bring the window here only if you must act inside it now.`);
    else if (typeof row.hint === 'string') parts.push(row.hint);
    const frames = windowFrames(windows);
    if (mode === 'full' || !before || before.needsFull || before.offSpace !== offSpace) parts.push(...(frames ? [frames] : []), lines.join('\n'));
    else {
      const {changed, added, removed} = stateDelta(before.lines, lines);
      const total = changed.length + added.length + removed.length;
      if (!total) parts.push(mode === 'read' ? `No change since state ${before.state}.` : 'No visible change.');
      else if (total > Math.max(40, lines.length * 0.6)) parts.push('Most of the window changed:', ...(frames ? [frames] : []), lines.join('\n'));
      else parts.push(...(mode === 'read' ? [`Changes since state ${before.state}:`] : []), ...(changed.length ? ['Changed:', ...changed] : []), ...(added.length ? ['Appeared:', ...added] : []), ...(removed.length ? ['Gone:', ...removed] : []));
    }
    const result = text(parts.join('\n'));
    if ((screenshot || offSpace) && row.screenshot && typeof row.screenshot === 'object') result.content.push(...this.image(row.screenshot as Record<string, unknown>).content);
    else if (typeof row.screenshotError === 'string') result.content.push({type: 'text', text: row.screenshotError});
    return result;
  }
}

/** One JSON-RPC message in, zero or one response out (plus progress notifications while a step waits). Exported for tests. */
/** `lazy` (F06): list only the computer_tool proxy; it runs the same tools, with the same read-only rule. */
export async function handleComputerMessage(message: Message, tools: ComputerTools, write: (line: string) => void, lazy = false): Promise<void> {
  const respond = (body: Record<string, unknown>) => { if (message.id !== undefined && message.id !== null) write(JSON.stringify({jsonrpc: '2.0', id: message.id, ...body})); };
  switch (message.method) {
    case 'initialize': respond({result: {protocolVersion: typeof message.params?.protocolVersion === 'string' ? message.params.protocolVersion : '2025-06-18', capabilities: {tools: {listChanged: false}}, serverInfo: {name: 'muster_computer', title: 'Muster computer use', version: '1.1.0'}, instructions: COMPUTER_INSTRUCTIONS}}); return;
    case 'ping': respond({result: {}}); return;
    case 'tools/list': respond({result: {tools: (lazy ? [proxySpec(COMPUTER_PACK)] : tools.specs()).map(({name, description, inputSchema}) => ({name, description, inputSchema}))}}); return;
    case 'tools/call': {
      const token = (message.params?._meta as Record<string, unknown> | undefined)?.progressToken;
      let step = 0;
      const progress = typeof token === 'string' || typeof token === 'number'
        ? (note: string) => write(JSON.stringify({jsonrpc: '2.0', method: 'notifications/progress', params: {progressToken: token, progress: ++step, message: note}}))
        : undefined;
      let name = typeof message.params?.name === 'string' ? message.params.name : '', args: unknown = message.params?.arguments ?? {};
      if (lazy && name === COMPUTER_PACK.proxy) {
        // The index lists what this chat may run; a named tool resolves against all, so a read-only chat hears why it cannot click.
        const named = !!args && typeof args === 'object' && typeof (args as Record<string, unknown>).tool === 'string';
        const resolved = resolveProxyCall(named ? COMPUTER_TOOL_SPECS : tools.specs(), args);
        if ('answer' in resolved) { respond({result: text(resolved.answer, resolved.isError)}); return; }
        name = resolved.run; args = resolved.arguments;
      }
      respond({result: await tools.call(name, args, progress)});
      return;
    }
    default:
      if (message.method?.startsWith('notifications/')) return;
      respond({error: {code: -32601, message: `Method not found: ${String(message.method)}`}});
  }
}

/** The helper process, started on first use and again on the next call after it stops. Requests run one at a time, as
 *  the helper does. A request outstanding when it stops fails with HelperStopped. */
export function helperProcess(binary: string, env: NodeJS.ProcessEnv = process.env): HelperCall & {close(): void; generation(): number} {
  let child: ChildProcessWithoutNullStreams | undefined, buffer = '', next = 1, starts = 0;
  type Pending = {proc: ChildProcessWithoutNullStreams; delivered: boolean; resolve(row: Record<string, unknown>): void; reject(error: Error): void};
  const waiting = new Map<number, Pending>();
  const start = () => {
    const proc = spawn(binary, [], {stdio: ['pipe', 'pipe', 'pipe'], env});
    starts += 1; buffer = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      if (child !== proc) return;
      buffer += chunk;
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
        let reply: {id?: number; ok?: boolean; result?: Record<string, unknown>; error?: string};
        try { reply = JSON.parse(line); } catch { continue; }
        const pending = typeof reply.id === 'number' ? waiting.get(reply.id) : undefined;
        if (!pending) continue;
        waiting.delete(reply.id!);
        if (reply.ok) pending.resolve(reply.result ?? {}); else pending.reject(new Error(reply.error || 'The computer-use helper failed.'));
      }
    });
    proc.stderr.resume();
    // A write to a helper that already stopped fails here and in the write's callback; 'close' settles the request.
    proc.stdin.on('error', () => undefined);
    let settled = false;
    const fail = (error: (pending: Pending) => Error) => {
      if (settled) return;
      settled = true;
      if (child === proc) { child = undefined; buffer = ''; }
      for (const [id, pending] of waiting) if (pending.proc === proc) { waiting.delete(id); pending.reject(error(pending)); }
    };
    // 'close' comes after the helper's output is fully read, so an answer written just before it stopped still counts.
    proc.on('close', code => fail(pending => new HelperStopped(`The computer-use helper stopped (${code ?? 'signal'}).`, pending.delivered)));
    proc.on('error', error => fail(() => new Error(`The computer-use helper could not start: ${error.message}`)));
    child = proc;
    return proc;
  };
  let queue: Promise<unknown> = Promise.resolve();
  const call = ((cmd, args) => {
    const run = () => new Promise<Record<string, unknown>>((resolve, reject) => {
      const proc = child ?? start(), id = next++;
      const timer = setTimeout(() => {
        if (!waiting.delete(id)) return;
        if (child === proc) child = undefined;
        proc.kill();
        reject(new Error(`${cmd} got no answer within ${HELPER_TIMEOUT_MS / 1000} s, so the computer-use helper was restarted. Read the app again with get_app_state before acting.`));
      }, HELPER_TIMEOUT_MS);
      // Counted as delivered unless the write certainly failed, so an action is never sent twice.
      const pending: Pending = {proc, delivered: proc.stdin.writable, resolve: row => { clearTimeout(timer); resolve(row); }, reject: error => { clearTimeout(timer); reject(error); }};
      waiting.set(id, pending);
      if (!pending.delivered) { proc.kill(); return; }
      proc.stdin.write(JSON.stringify({id, cmd, args}) + '\n', error => { if (error) pending.delivered = false; });
    });
    const result = queue.then(run, run);
    queue = result.catch(() => undefined);
    return result;
  }) as HelperCall & {close(): void; generation(): number};
  call.close = () => { child?.kill(); child = undefined; };
  call.generation = () => starts;
  return call;
}

/** The chat's lease, through Muster's local endpoint: the file named by MUSTER_COMPUTER_ENDPOINT holds its address and
 *  token, and is read on each call so a restarted Muster is picked up. */
export function leaseClient(file: string | undefined, chatId: string | undefined): LeaseClient | undefined {
  if (!file || !chatId) return undefined;
  const request = async (route: 'lease' | 'control' | 'park', body: Record<string, unknown>): Promise<Record<string, unknown> | undefined> => {
    try {
      const {url, token} = JSON.parse(fs.readFileSync(file, 'utf8')) as {url?: unknown; token?: unknown};
      if (typeof url !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{1,5}\/v1\/$/.test(url) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return undefined;
      const response = await fetch(url + route, {method: 'POST', headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'}, body: JSON.stringify({chatId, ...body}), signal: AbortSignal.timeout(2000)});
      if (!response.ok) return undefined;
      const row = await response.json() as unknown;
      return row && typeof row === 'object' ? row as Record<string, unknown> : undefined;
    } catch { return undefined; }
  };
  const post = async (route: 'lease' | 'control', body: Record<string, unknown>): Promise<ComputerLease | undefined> => {
    const row = await request(route, body);
    return row?.owner === 'user' ? {owner: 'user', ...(row.reason === 'input' ? {reason: 'input' as const} : {})} : row?.owner === 'agent' ? {owner: 'agent'} : undefined;
  };
  return {
    lease: () => post('lease', {}),
    control: (owner, reason, onlyIfAuto) => post('control', {owner, ...(reason ? {reason} : {}), ...(onlyIfAuto ? {onlyIfAuto: true} : {})}),
    park: async () => { const row = await request('park', {}); return row ? {paused: row.paused === true, ...(typeof row.expiresAt === 'string' ? {expiresAt: row.expiresAt} : {})} : undefined; },
  };
}

function main(binary: string): void {
  const helper = helperProcess(binary);
  const ms = (name: string, fallback: number) => { const value = Number(process.env[name]); return Number.isFinite(value) && value > 0 ? value : fallback; };
  const tools = new ComputerTools(helper, {
    readOnly: process.env.MUSTER_COMPUTER_READ_ONLY === '1',
    lease: leaseClient(process.env.MUSTER_COMPUTER_ENDPOINT, process.env.MUSTER_CHAT_ID),
    pollMs: ms('MUSTER_COMPUTER_POLL_MS', 500),
    waitMs: ms('MUSTER_COMPUTER_WAIT_MS', 45_000),
    idleMs: ms('MUSTER_COMPUTER_IDLE_MS', 5000),
    lockWaitMs: ms('MUSTER_COMPUTER_LOCK_WAIT_MS', 45_000),
  });
  const write = (line: string) => { process.stdout.write(line + '\n'); };
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buffer += chunk;
    if (buffer.length > 8 * 1024 * 1024) buffer = '';
    let index: number;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim(); buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message: Message;
      try { message = JSON.parse(line); } catch { write(JSON.stringify({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Parse error'}})); continue; }
      void handleComputerMessage(message, tools, write, process.env[LAZY_TOOLS_ENV] === '1');
    }
  });
  process.stdin.on('end', () => { helper.close(); process.exit(0); });
}
if (process.argv[1] && /computer-mcp\.(c?js|ts)$/.test(process.argv[1]) && process.argv[2]) main(process.argv[2]);
