import type {KeyboardInputEvent, MouseInputEvent} from 'electron';
import type {BrowserConsoleEntry, BrowserState} from '../../shared/browser-protocol.ts';
import {cursorHideScript, cursorToScript, type CursorMode} from './agent-cursor.ts';
import {AGENT_WORLD, BROWSER_TOOL_SPECS, CLICK_BODY, DOUBLE_CLICK_BODY, HOVER_BODY, MAX_FORM_FIELDS, READ_ONLY_BROWSER_MESSAGE, SNAPSHOT_SCRIPT, dialogScript, fillBody, uploadBody, argNumber, argString, electronKey, elementScript, focusBody, formatSnapshot, resolveScript, scrollBody, secretMaskScript, selectBody, textPresentScript, textResult, toolArgs, type McpToolResult} from './browser-tools.ts';

/** The narrow slice of WebContents the agent drives; tests pass a fake. */
export interface AgentContents {
  executeJavaScriptInIsolatedWorld(worldId: number, scripts: {code: string}[], userGesture?: boolean): Promise<unknown>;
  sendInputEvent(event: MouseInputEvent | KeyboardInputEvent): void;
  insertText(text: string): Promise<void>;
  isLoading(): boolean;
  getZoomFactor(): number;
}
export interface AgentPage { assertIdle?():void; sendAgentInput?:AgentContents['sendInputEvent']; contents: AgentContents; attached: boolean; fill: boolean; state(): BrowserState }
/** One chat's agent browser tab as main exposes it to the bridge. */
export interface AgentBrowserHost {
  has(): boolean;
  open(url?: string): BrowserState;
  page(): AgentPage;
  back(): BrowserState;
  reload(): BrowserState;
  console(): BrowserConsoleEntry[];
  screenshot(): Promise<{dataUrl: string; width: number; height: number} | null>;
}
export interface ToolOutcome { result: McpToolResult; action: string }
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function settle(page: AgentPage, maxMs: number): Promise<void> {
  await sleep(150);
  const end = Date.now() + maxMs;
  while (page.contents.isLoading() && Date.now() < end) await sleep(100);
}
const run = (page: AgentPage, code: string) => page.contents.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{code}], true);
async function snapshotText(page: AgentPage): Promise<string> {
  try { return formatSnapshot(await run(page, SNAPSHOT_SCRIPT)); }
  catch (error) { return `The page could not be read: ${error instanceof Error ? error.message : String(error)}`; }
}
const failed = (value: unknown): string | undefined => { const row = toolArgs(value); return typeof row.error === 'string' ? row.error : undefined; };
function sendAgentInput(page:AgentPage,event:MouseInputEvent|KeyboardInputEvent):void {
  if(page.sendAgentInput)page.sendAgentInput(event);
  else page.contents.sendInputEvent(event);
}
function key(page: AgentPage, name: string): void {
  const keyCode = electronKey(name);
  if (!keyCode) throw new Error(`Unknown key ${name}.`);
  sendAgentInput(page, {type: 'keyDown', keyCode});
  if (keyCode.length === 1 || keyCode === 'Enter') sendAgentInput(page, {type: 'char', keyCode: keyCode === 'Enter' ? '\r' : keyCode});
  sendAgentInput(page, {type: 'keyUp', keyCode});
}
const watched = (page: AgentPage) => page.attached && page.fill;
/** #721: in a page the person can see, the agent's cursor travels to the target first. Never blocks or fails the action. */
async function showCursor(page: AgentPage, ref: string, selector: string, mode: CursorMode): Promise<void> {
  if (!watched(page) || (!ref && !selector)) return;
  await Promise.race([run(page, cursorToScript(ref, selector, mode)).catch(() => undefined), sleep(1200)]);
}
/** Trusted input where the user can see the page; script events for a page that is not on screen. */
async function click(page: AgentPage, ref: string, selector: string, double: boolean): Promise<string | undefined> {
  if (watched(page)) {
    const point = toolArgs(await run(page, resolveScript(ref, selector)));
    if (typeof point.error === 'string') return point.error;
    await showCursor(page, ref, selector, double ? 'double' : 'click');
    const zoom = page.contents.getZoomFactor() || 1, x = Math.round(Number(point.x) * zoom), y = Math.round(Number(point.y) * zoom);
    sendAgentInput(page, {type: 'mouseMove', x, y});
    for (let count = 1; count <= (double ? 2 : 1); count++) {
      sendAgentInput(page, {type: 'mouseDown', x, y, button: 'left', clickCount: count});
      sendAgentInput(page, {type: 'mouseUp', x, y, button: 'left', clickCount: count});
    }
    return undefined;
  }
  return failed(await run(page, elementScript(ref, selector, double ? DOUBLE_CLICK_BODY : CLICK_BODY)));
}

/** Runs one tool call against the chat's browser. Read-only chats may look but not act. */
export async function runBrowserTool(host: AgentBrowserHost, tool: string, rawArgs: unknown, options: {readOnly: boolean; files?: (paths: unknown) => Promise<{files: Array<{name: string; type: string; base64: string}>} | {error: string}>}): Promise<ToolOutcome> {
  const spec = BROWSER_TOOL_SPECS.find(candidate => candidate.name === tool);
  if (!spec) return {result: textResult(`Unknown browser tool ${tool}.`, true), action: ''};
  if (spec.mutates && options.readOnly) return {result: textResult(READ_ONLY_BROWSER_MESSAGE, true), action: ''};
  const args = toolArgs(rawArgs), ref = argString(args, 'ref', 32), selector = argString(args, 'selector', 1024), element = argString(args, 'element', 200) || ref || selector;
  if (tool === 'browser_navigate') {
    const url = argString(args, 'url');
    host.open(url);
    const page = host.page();
    await settle(page, 20_000);
    return {result: textResult(await snapshotText(page)), action: `Opened ${url}`};
  }
  if (!host.has()) {
    if (tool === 'browser_snapshot' || tool === 'browser_screenshot') host.open();
    else return {result: textResult('No page is open. Call browser_navigate first.', true), action: ''};
  }
  const page = host.page();
  switch (tool) {
    case 'browser_snapshot': return {result: textResult(await snapshotText(page)), action: 'Read the page'};
    case 'browser_screenshot': {
      const hid = watched(page) && await run(page, cursorHideScript(true)).catch(() => null) === true;
      // #843: a filled password the page shows as text is drawn as dots for the agent's picture.
      const masked = Number(await run(page, secretMaskScript(true)).catch(() => 0)) > 0;
      let shot: Awaited<ReturnType<AgentBrowserHost['screenshot']>>;
      try { shot = await host.screenshot(); }
      finally {
        if (masked) await run(page, secretMaskScript(false)).catch(() => undefined);
        if (hid) await run(page, cursorHideScript(false)).catch(() => undefined);
      }
      if (!shot) return {result: textResult('The page could not be captured right now. Use browser_snapshot instead.', true), action: ''};
      const state = page.state();
      return {result: {content: [{type: 'image', data: shot.dataUrl.slice(shot.dataUrl.indexOf(',') + 1), mimeType: shot.dataUrl.slice(5, shot.dataUrl.indexOf(';'))}, {type: 'text', text: `${state.title || '(untitled)'} — ${state.url} (${shot.width}×${shot.height})`}]}, action: 'Took a screenshot'};
    }
    case 'browser_click': {
      const error = await click(page, ref, selector, args.double === true);
      if (error) return {result: textResult(error, true), action: ''};
      await settle(page, 5000);
      return {result: textResult(await snapshotText(page)), action: `Clicked “${element}”`};
    }
    case 'browser_hover': {
      if (watched(page)) {
        const point = toolArgs(await run(page, resolveScript(ref, selector)));
        if (typeof point.error === 'string') return {result: textResult(point.error, true), action: ''};
        await showCursor(page, ref, selector, 'hover');
        const zoom = page.contents.getZoomFactor() || 1;
        sendAgentInput(page, {type: 'mouseMove', x: Math.round(Number(point.x) * zoom), y: Math.round(Number(point.y) * zoom)});
      } else { const error = failed(await run(page, elementScript(ref, selector, HOVER_BODY))); if (error) return {result: textResult(error, true), action: ''}; }
      await sleep(200);
      return {result: textResult(await snapshotText(page)), action: `Hovered “${element}”`};
    }
    case 'browser_type': {
      const text = argString(args, 'text', 20_000);
      let secret = args.secret === true;
      if (ref || selector) {
        const focused = toolArgs(await run(page, elementScript(ref, selector, focusBody(args.clear === true))));
        if (typeof focused.error === 'string') return {result: textResult(focused.error, true), action: ''};
        secret ||= focused.password === true;
        await showCursor(page, ref, selector, 'type');
        // A date, time, range or colour input takes no typed characters: the value is set, the page is told.
        if (focused.setOnly === true) {
          const set = toolArgs(await run(page, elementScript(ref, selector, fillBody(text, secret))));
          if (typeof set.error === 'string') return {result: textResult(set.error, true), action: ''};
          await settle(page, 1000);
          return {result: textResult(await snapshotText(page)), action: `Set ${secret ? '••••••' : `“${text.slice(0, 40)}”`}${element ? ` in “${element}”` : ''}`};
        }
      }
      page.assertIdle?.();
      await page.contents.insertText(text);
      if (args.submit === true) key(page, 'Enter');
      await settle(page, args.submit === true ? 8000 : 1000);
      const shown = secret ? '••••••' : `“${text.slice(0, 40)}”`;
      return {result: textResult(await snapshotText(page)), action: `Typed ${shown}${element ? ` into “${element}”` : ''}`};
    }
    case 'browser_press_key': {
      const name = argString(args, 'key', 32);
      try { key(page, name); } catch (error) { return {result: textResult(error instanceof Error ? error.message : String(error), true), action: ''}; }
      await settle(page, 5000);
      return {result: textResult(await snapshotText(page)), action: `Pressed ${name}`};
    }
    case 'browser_select_option': {
      const values = Array.isArray(args.values) ? args.values.filter((value): value is string => typeof value === 'string').slice(0, 32).map(value => value.slice(0, 512)) : [];
      const error = failed(await run(page, elementScript(ref, selector, selectBody(values))));
      if (error) return {result: textResult(error, true), action: ''};
      await settle(page, 3000);
      return {result: textResult(await snapshotText(page)), action: `Selected ${values.join(', ')}`};
    }
    case 'browser_fill_form': {
      const fields = Array.isArray(args.fields) ? args.fields : [];
      if (!fields.length) return {result: textResult('Give at least one field: {ref or selector, value}.', true), action: ''};
      if (fields.length > MAX_FORM_FIELDS) return {result: textResult(`Fill at most ${MAX_FORM_FIELDS} fields per call; split the form.`, true), action: ''};
      const problems: string[] = [], names: string[] = [];
      let filled = 0;
      for (const [index, raw] of fields.entries()) {
        const field = toolArgs(raw), fRef = argString(field, 'ref', 32), fSelector = argString(field, 'selector', 1024), label = argString(field, 'element', 200) || fRef || fSelector || `field ${index + 1}`;
        if (!fRef && !fSelector) { problems.push(`${label}: give a ref or a selector.`); continue; }
        const value = field.value;
        if (!(typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || (Array.isArray(value) && value.every(item => typeof item === 'string')))) { problems.push(`${label}: value must be text, a number, true/false or a list of option names.`); continue; }
        const bounded = typeof value === 'string' ? value.slice(0, 20_000) : Array.isArray(value) ? value.slice(0, 32).map(item => item.slice(0, 512)) : value;
        try {
          const done = toolArgs(await run(page, elementScript(fRef, fSelector, fillBody(bounded, field.secret === true))));
          if (typeof done.error === 'string') { problems.push(`${label}: ${done.error}`); continue; }
          filled++; names.push(label);
          await showCursor(page, fRef, fSelector, 'type');
        } catch (error) { problems.push(`${label}: ${error instanceof Error ? error.message : String(error)}`); }
      }
      await settle(page, 1000);
      const snapshot = await snapshotText(page);
      const action = `Filled ${problems.length ? `${filled} of ${fields.length}` : filled} field${fields.length === 1 ? '' : 's'}${names.length ? ` (${names.slice(0, 6).join(', ')}${names.length > 6 ? ', …' : ''})` : ''}`;
      return {result: textResult(problems.length ? `${filled} of ${fields.length} fields filled. Could not fill:\n${problems.join('\n')}\n\n${snapshot}` : snapshot, problems.length > 0), action};
    }
    case 'browser_check': {
      const want = args.checked !== false;
      const done = toolArgs(await run(page, elementScript(ref, selector, fillBody(want, false))));
      if (typeof done.error === 'string') return {result: textResult(done.error, true), action: ''};
      await settle(page, 2000);
      return {result: textResult(await snapshotText(page)), action: `${want ? 'Checked' : 'Unchecked'} “${element}”`};
    }
    case 'browser_file_upload': {
      if (!options.files) return {result: textResult('This chat has no workspace folder, so there are no files to upload.', true), action: ''};
      const loaded = await options.files(args.paths);
      if ('error' in loaded) return {result: textResult(loaded.error, true), action: ''};
      const done = toolArgs(await run(page, elementScript(ref, selector, uploadBody(loaded.files))));
      if (typeof done.error === 'string') return {result: textResult(done.error, true), action: ''};
      await settle(page, 3000);
      return {result: textResult(await snapshotText(page)), action: `Attached ${loaded.files.map(file => file.name).join(', ').slice(0, 120)}${element ? ` to “${element}”` : ''}`};
    }
    case 'browser_handle_dialog': {
      const action = argString(args, 'action', 16);
      if (action !== 'accept' && action !== 'dismiss' && action !== 'status') return {result: textResult('action must be accept, dismiss or status.', true), action: ''};
      // World 0 is the page's own: its alert, confirm and prompt are the ones to answer.
      const state = toolArgs(await page.contents.executeJavaScriptInIsolatedWorld(0, [{code: dialogScript(action, argString(args, 'promptText', 1000))}], true));
      const log = Array.isArray(state.log) ? state.log.map(toolArgs) : [];
      const seen = log.length ? log.map(entry => `${argString(entry, 'kind', 16)}: ${argString(entry, 'message', 300)}`).join('\n') : 'none yet';
      const verb = state.action === 'accept' ? 'accepted' : 'dismissed';
      return {result: textResult(`Dialogs on this page are ${verb}${action === 'status' ? '' : ' from now on (until it reloads or navigates)'}. Dialogs seen:\n${seen}`), action: action === 'status' ? 'Read the page dialogs' : `Will ${action} page dialogs`};
    }
    case 'browser_drag': {
      const from = toolArgs(args.from), to = toolArgs(args.to);
      const point = async (target: Record<string, unknown>) => toolArgs(await run(page, resolveScript(argString(target, 'ref', 32), argString(target, 'selector', 1024))));
      if (!(argString(from, 'ref', 32) || argString(from, 'selector', 1024)) || !(argString(to, 'ref', 32) || argString(to, 'selector', 1024))) return {result: textResult('Give both from and to: {ref or selector}.', true), action: ''};
      const a = await point(from);
      if (typeof a.error === 'string') return {result: textResult(`from: ${a.error}`, true), action: ''};
      const b = await point(to);
      if (typeof b.error === 'string') return {result: textResult(`to: ${b.error}`, true), action: ''};
      const zoom = page.contents.getZoomFactor() || 1, at = (p: Record<string, unknown>, t = 0, q: Record<string, unknown> = p) => ({x: Math.round((Number(p.x) + (Number(q.x) - Number(p.x)) * t) * zoom), y: Math.round((Number(p.y) + (Number(q.y) - Number(p.y)) * t) * zoom)});
      page.assertIdle?.();
      const start = at(a), end = at(b, 1, b);
      sendAgentInput(page, {type: 'mouseMove', ...start});
      sendAgentInput(page, {type: 'mouseDown', ...start, button: 'left', clickCount: 1});
      for (let step = 1; step <= 8; step++) { const p = at(a, step / 8, b); sendAgentInput(page, {type: 'mouseMove', ...p, button: 'left'} as never); await sleep(20); }
      sendAgentInput(page, {type: 'mouseUp', ...end, button: 'left', clickCount: 1});
      await settle(page, 3000);
      return {result: textResult(await snapshotText(page)), action: `Dragged “${argString(from, 'element', 200) || argString(from, 'ref', 32) || argString(from, 'selector', 200)}” onto “${argString(to, 'element', 200) || argString(to, 'ref', 32) || argString(to, 'selector', 200)}”`};
    }
    case 'browser_scroll': {
      const amount = argNumber(args, 'amount', 600, 1, 20_000), direction = argString(args, 'direction', 8) || 'down';
      const dx = direction === 'left' ? -amount : direction === 'right' ? amount : 0, dy = direction === 'up' ? -amount : direction === 'down' ? amount : 0;
      const error = failed(await run(page, elementScript(ref, selector, scrollBody(dx, dy))));
      if (error) return {result: textResult(error, true), action: ''};
      await sleep(200);
      return {result: textResult(await snapshotText(page)), action: `Scrolled ${direction}`};
    }
    case 'browser_go_back': host.back(); await settle(page, 10_000); return {result: textResult(await snapshotText(host.page())), action: 'Went back'};
    case 'browser_reload': host.reload(); await settle(page, 20_000); return {result: textResult(await snapshotText(host.page())), action: 'Reloaded the page'};
    case 'browser_wait_for': {
      const text = argString(args, 'text', 500), gone = argString(args, 'textGone', 500), end = Date.now() + argNumber(args, 'time', text || gone ? 30 : 1, 0, 30) * 1000;
      if (!text && !gone) { await sleep(end - Date.now()); return {result: textResult(await snapshotText(page)), action: 'Waited'}; }
      while (Date.now() < end) {
        const present = await run(page, textPresentScript(text || gone)).catch(() => false) === true;
        if (text ? present : !present) return {result: textResult(await snapshotText(page)), action: `Waited for “${text || gone}”`};
        await sleep(250);
      }
      return {result: textResult(`Timed out waiting for “${text || gone}” to ${text ? 'appear' : 'disappear'}.`, true), action: ''};
    }
    case 'browser_console_messages': {
      const entries = host.console().slice(-100);
      return {result: textResult(entries.length ? entries.map(entry => `[${entry.level}] ${entry.message}${entry.source ? ` (${entry.source}:${entry.line})` : ''}`).join('\n') : 'No console messages.'), action: 'Read the console'};
    }
  }
  return {result: textResult(`Unknown browser tool ${tool}.`, true), action: ''};
}
