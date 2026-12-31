/** The in-app browser tools the agent sees through the muster_browser MCP server. Pure: no Electron. */
import {HTML_PREVIEW_MAX_WIDTH, HTML_PREVIEW_MIN_WIDTH, HTML_RENDER_COLUMN_WIDTH, HTML_RENDER_LAYOUT_GUIDE, HTML_RENDER_MAX_FIT_HEIGHT, HTML_RENDER_MAX_HEIGHT, HTML_RENDER_MIN_HEIGHT, HTML_RENDER_NETWORK_GUIDE, HTML_RENDER_PAGE_RULES, HTML_RENDER_THEME_GUIDE} from '../../shared/html-render.ts';
export interface BrowserToolSpec { name: string; description: string; mutates: boolean; inputSchema: Record<string, unknown> }
/** #424: a sub-agent's own tab. Optional on every tool; without it the chat's main tab is used. */
const session = {session: {type: 'string', description: 'Own tab name for parallel sub-agents; omit for the chat tab.'}};
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({type: 'object', properties: {...properties, ...session}, ...(required.length ? {required} : {}), additionalProperties: false});
const target = {ref: {type: 'string', description: 'Ref from browser_snapshot, e.g. e12'}, element: {type: 'string', description: 'Description shown to the user'}, selector: {type: 'string', description: 'CSS selector if no ref'}};
export const MAX_FORM_FIELDS = 40, MAX_UPLOAD_FILES = 10, MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** What a refused form action tells the model: the cause and the fix, so it never reports "the browser has no writing tools". */
export const READ_ONLY_BROWSER_MESSAGE = 'This chat is in Plan/Ask mode or has Read-only access, so clicking, typing and form input in the browser are blocked. Ask the person to switch to Agent mode with Workspace access, then retry.';
export const BROWSER_TOOL_SPECS: readonly BrowserToolSpec[] = [
  {name: 'browser_navigate', mutates: false, description: 'Open a URL in the in-app browser the user watches. Returns a page snapshot.', inputSchema: obj({url: {type: 'string'}}, ['url'])},
  {name: 'browser_snapshot', mutates: false, description: 'Accessible page outline with [ref=eN] handles for interactive elements.', inputSchema: obj({})},
  {name: 'browser_click', mutates: true, description: 'Click an element by ref (preferred) or selector.', inputSchema: obj({...target, double: {type: 'boolean'}})},
  {name: 'browser_type', mutates: true, description: 'Type text into an element. secret:true hides the text from the transcript.', inputSchema: obj({...target, text: {type: 'string'}, submit: {type: 'boolean'}, clear: {type: 'boolean'}, secret: {type: 'boolean'}}, ['text'])},
  {name: 'browser_press_key', mutates: true, description: 'Press a key in the page, e.g. Enter, Escape, ArrowDown, Tab.', inputSchema: obj({key: {type: 'string'}}, ['key'])},
  {name: 'browser_hover', mutates: false, description: 'Hover over an element.', inputSchema: obj(target)},
  {name: 'browser_select_option', mutates: true, description: 'Choose options in a <select>.', inputSchema: obj({...target, values: {type: 'array', items: {type: 'string'}}}, ['values'])},
  {name: 'browser_fill_form', mutates: true, description: 'Fill several form fields in one call: text, rich-text (contenteditable), checkbox, radio, select, date/time, range and number inputs. Each field is {ref or selector, value}; type is optional (textbox, checkbox, radio, combobox, slider, date). Failed fields are reported; the rest still fill. secret:true keeps a field value out of the transcript (password fields are always hidden). Does not submit: click the submit button yourself.', inputSchema: obj({fields: {type: 'array', maxItems: MAX_FORM_FIELDS, description: `At most ${MAX_FORM_FIELDS} fields.`, items: {type: 'object', properties: {ref: {type: 'string'}, selector: {type: 'string'}, type: {type: 'string', enum: ['textbox', 'checkbox', 'radio', 'combobox', 'slider', 'date']}, value: {anyOf: [{type: 'string'}, {type: 'number'}, {type: 'boolean'}, {type: 'array', items: {type: 'string'}}], description: 'Text, number, true/false (checkbox, radio) or option label/value (select).'}, secret: {type: 'boolean'}}, required: ['value']}}}, ['fields'])},
  {name: 'browser_check', mutates: true, description: 'Set a checkbox, radio or switch to an exact state (checked defaults to true), not a toggle.', inputSchema: obj({...target, checked: {type: 'boolean'}})},
  {name: 'browser_file_upload', mutates: true, description: `Attach files to an <input type="file">. paths must be inside this chat's workspace folder (relative or absolute), else refused. At most ${MAX_UPLOAD_FILES} files, ${MAX_UPLOAD_BYTES / 1024 / 1024} MB in total.`, inputSchema: obj({...target, paths: {type: 'array', items: {type: 'string'}, maxItems: MAX_UPLOAD_FILES}}, ['paths'])},
  {name: 'browser_handle_dialog', mutates: true, description: 'Set how alert, confirm and prompt boxes are answered (action: accept or dismiss, promptText for prompts), or read the ones raised (action: status). Call it BEFORE the click that raises the dialog; it lasts until the page reloads or navigates.', inputSchema: obj({action: {type: 'string', enum: ['accept', 'dismiss', 'status']}, promptText: {type: 'string'}}, ['action'])},
  {name: 'browser_drag', mutates: true, description: 'Drag one element onto another (sliders, sortable lists, kanban cards, drop zones) with real mouse input. from and to are each {ref or selector}.', inputSchema: obj({from: {type: 'object', properties: {ref: {type: 'string'}, selector: {type: 'string'}}}, to: {type: 'object', properties: {ref: {type: 'string'}, selector: {type: 'string'}}}}, ['from', 'to'])},
  {name: 'browser_scroll', mutates: false, description: 'Scroll the page or an element.', inputSchema: obj({...target, direction: {type: 'string', enum: ['up', 'down', 'left', 'right']}, amount: {type: 'number', description: 'CSS pixels, default 600'}})},
  {name: 'browser_screenshot', mutates: false, description: 'Screenshot of the visible page.', inputSchema: obj({})},
  {name: 'browser_go_back', mutates: false, description: 'Go back in history.', inputSchema: obj({})},
  {name: 'browser_reload', mutates: false, description: 'Reload the page.', inputSchema: obj({})},
  {name: 'browser_wait_for', mutates: false, description: 'Wait for text to appear or disappear, or for a number of seconds (max 30).', inputSchema: obj({text: {type: 'string'}, textGone: {type: 'string'}, time: {type: 'number'}})},
  {name: 'browser_console_messages', mutates: false, description: 'Recent console and network errors of the page.', inputSchema: obj({})},
  // Previews and inline pages (#html-preview). Not browser actions: the bridge answers them itself.
  // #1249: the check step and the page, worded after the reference's html_preview and html_render.
  {name: 'preview_html', mutates: false, description: `Check HTML before render_html. Returns PNG, contentHeight, and console output. ${HTML_RENDER_PAGE_RULES} Theme and layout rules are in render_html.`, inputSchema: {type: 'object', properties: {
    html: {type: 'string', description: 'Complete self-contained HTML with inline <style>/<script>, max 512 KB.'},
    width: {type: 'integer', minimum: HTML_PREVIEW_MIN_WIDTH, maximum: HTML_PREVIEW_MAX_WIDTH, description: `CSS pixels, ${HTML_PREVIEW_MIN_WIDTH} to ${HTML_PREVIEW_MAX_WIDTH}. Default ${HTML_RENDER_COLUMN_WIDTH}. Use about 390 for phones.`},
    appearance: {type: 'string', enum: ['dark', 'light'], description: 'Override viewer mode.'},
    network: {type: 'boolean', description: 'Let the page load https resources, as render_html with network: true would (only in a Full access chat). Default false.'},
  }, required: ['html'], additionalProperties: false}},
  {name: 'render_html', mutates: false, description: `Show a finished HTML page (chart, diagram, mockup, dashboard, table) inline in this chat, above your final reply. Do not announce or restate the page. Frame fits height to ${HTML_RENDER_MAX_FIT_HEIGHT}px. On mobile, content past the given height scrolls. Check it with preview_html first. To change a page shown earlier, pass its reference as replaces (its card gets a new version). Sandboxed: no access to Muster, the user's files or (by default) the network. ${HTML_RENDER_LAYOUT_GUIDE} ${HTML_RENDER_THEME_GUIDE} ${HTML_RENDER_NETWORK_GUIDE}`, inputSchema: {type: 'object', properties: {
    html: {type: 'string', description: 'Complete self-contained HTML with inline <style>/<script>, max 512 KB.'},
    title: {type: 'string', description: 'Short name, shown in full screen and downloads.'},
    height: {type: 'integer', minimum: HTML_RENDER_MIN_HEIGHT, maximum: HTML_RENDER_MAX_HEIGHT, description: `Frame height in CSS pixels, ${HTML_RENDER_MIN_HEIGHT} to ${HTML_RENDER_MAX_HEIGHT}. Use the contentHeight from preview_html.`},
    network: {type: 'boolean', description: 'Ask the user to let the page load https resources (CDN library, remote images). Default false.'},
    replaces: {type: 'string', description: 'muster-html:<id> of an earlier page this one replaces (its card updates in place, keeping earlier versions). Omit for a new page.'},
    image: {type: 'boolean', description: 'Also save a PNG; the answer gives its path and ![title](path) Markdown. Default false.'},
  }, required: ['html', 'title', 'height'], additionalProperties: false}},
  {name: 'preview_open', mutates: false, description: 'Preview what you built: a local dev server or web URL (url, e.g. http://localhost:5173) opens in your browser tab with a live mini player in the chat; a self-contained .html workspace file (file) opens as a sandboxed page in the right pane. Start the dev server first (in the background) and pass the URL it prints. panel: true opens it in the right pane. Returns what loaded, or why not.', inputSchema: obj({url: {type: 'string', description: 'http(s) URL, usually http://localhost:<port>'}, file: {type: 'string', description: '.html file in the workspace'}, panel: {type: 'boolean', description: 'Open in the right pane, not the mini player'}})},
  {name: 'preview_close', mutates: false, description: 'Close the preview opened with preview_open (tab and mini player).', inputSchema: obj({})},
];
/** The bridge answers these itself; they never reach a page. */
export const PREVIEW_TOOL_NAMES: ReadonlySet<string> = new Set(['preview_html', 'render_html', 'preview_open', 'preview_close']);
export const BROWSER_TOOL_NAMES = new Set(BROWSER_TOOL_SPECS.map(tool => tool.name));
export type McpContent = {type: 'text'; text: string} | {type: 'image'; data: string; mimeType: string};
export interface McpToolResult { content: McpContent[]; isError?: boolean }
export const textResult = (text: string, isError = false): McpToolResult => ({content: [{type: 'text', text}], ...(isError ? {isError: true} : {})});

/** Isolated world shared by every agent script; refs live in its globals, never in the page's DOM. */
export const AGENT_WORLD = 1017;
/** Walks the visible page and assigns refs to interactive elements. Output is bounded. */
/** #843: a field holding a secret: a password field, a sign-in or one-time-code field, or one Muster filled from the
 *  person's password manager (remembered in this isolated world, so a page that turns it into plain text stays masked). */
const SECRET_FIELD = `el => el.type === 'password' || !!globalThis.__musterSecrets?.has(el) || /(^|\\s)(current-password|new-password|one-time-code)(\\s|$)/.test(el.autocomplete || '')`;
export const SNAPSHOT_SCRIPT = `(() => {
  const refs = new Map(); globalThis.__musterRefs = refs; let n = 0; const lines = []; const MAX = 400;
  const interactive = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[role=textbox],[role=combobox],[role=searchbox],[contenteditable=""],[contenteditable=true]';
  const secret = ${SECRET_FIELD};
  const visible = el => { const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  const name = el => (el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || el.innerText || (secret(el) ? '' : el.value) || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
  const role = el => el.getAttribute('role') || ({A:'link',BUTTON:'button',SELECT:'combobox',TEXTAREA:'textbox',SUMMARY:'button'})[el.tagName] || (el.tagName === 'INPUT' ? ({checkbox:'checkbox',radio:'radio',submit:'button',button:'button',range:'slider'})[el.type] || 'textbox' : el.isContentEditable ? 'textbox' : el.tagName.toLowerCase());
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
  for (let el = walker.currentNode; el && n < MAX; el = walker.nextNode()) {
    if (/^H[1-3]$/.test(el.tagName) && visible(el)) { lines.push('- heading "' + name(el) + '"'); continue; }
    if (!el.matches(interactive) || !visible(el)) continue;
    const ref = 'e' + (++n); refs.set(ref, new WeakRef(el));
    let line = '- ' + role(el) + ' "' + name(el) + '" [ref=' + ref + ']';
    if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) line += el.checked ? ' [checked]' : '';
    else if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.value) line += secret(el) ? ' value="••••••"' : ' value="' + String(el.value).slice(0, 60) + '"';
    if (el.disabled) line += ' [disabled]';
    lines.push(line);
  }
  const text = (document.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 3000);
  return {url: location.href, title: document.title, outline: lines.join('\\n'), truncated: n >= MAX, text};
})()`;
/** Resolves a ref or selector, scrolls it into view and returns its viewport centre in CSS pixels. */
export const resolveScript = (ref: string, selector: string) => `(() => {
  const ref = ${JSON.stringify(ref)}, selector = ${JSON.stringify(selector)};
  const el = ref ? globalThis.__musterRefs?.get(ref)?.deref() : selector ? document.querySelector(selector) : null;
  if (!el || !el.isConnected) return {error: ref ? 'Ref ' + ref + ' is stale or unknown. Take a new browser_snapshot.' : 'No element matches the selector.'};
  el.scrollIntoView({block: 'center', inline: 'center'});
  const r = el.getBoundingClientRect();
  return {x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName, type: el.type || '', password: el.type === 'password'};
})()`;
/** Script-level action for pages the user cannot see (untrusted events, still honoured by most pages). */
export const elementScript = (ref: string, selector: string, body: string) => `(() => {
  const ref = ${JSON.stringify(ref)}, selector = ${JSON.stringify(selector)};
  const el = ref ? globalThis.__musterRefs?.get(ref)?.deref() : selector ? document.querySelector(selector) : document.scrollingElement;
  if (!el || !el.isConnected) return {error: 'The element is stale or unknown. Take a new browser_snapshot.'};
  ${body}
})()`;
export const CLICK_BODY = `el.scrollIntoView({block:'center'}); if (el.focus) el.focus(); el.click(); return {ok: true};`;
export const DOUBLE_CLICK_BODY = `el.scrollIntoView({block:'center'}); el.click(); el.click(); el.dispatchEvent(new MouseEvent('dblclick', {bubbles: true})); return {ok: true};`;
export const HOVER_BODY = `for (const type of ['pointerover','mouseover','mouseenter','mousemove']) el.dispatchEvent(new MouseEvent(type, {bubbles: type !== 'mouseenter'})); return {ok: true};`;
/** Sets a value the way a person's typing would be seen by a framework: through the prototype's own setter (React and Vue track the
 *  instance property, so a plain `el.value = x` is invisible to them), then input and change events. */
const SET_VALUE = `const setValue = (target, v) => { let o = target; while (o) { const d = Object.getOwnPropertyDescriptor(o, 'value'); if (d && d.set && o !== target) { d.set.call(target, v); return; } o = Object.getPrototypeOf(o); } target.value = v; };
  const fire = (target, type) => target.dispatchEvent(new Event(type, {bubbles: true}));
  const rich = el.isContentEditable === true || ['', 'true', 'plaintext-only'].includes(el.getAttribute && el.getAttribute('contenteditable'));
  const kind = rich ? 'rich' : (el.type || el.tagName || '').toLowerCase();
  const secret = el.type === 'password' || !!globalThis.__musterSecrets?.has(el) || /pass|otp|token|secret/i.test(el.autocomplete || '');`;
/** Input types a person cannot type characters into: the value is set. */
export const SET_ONLY_TYPES = ['date', 'time', 'datetime-local', 'month', 'week', 'range', 'color'];
export const focusBody = (clear: boolean) => `${SET_VALUE}
  el.scrollIntoView({block:'center'}); el.focus();
  ${clear ? `if (rich) { el.textContent = ''; fire(el, 'input'); } else if ('value' in el) { setValue(el, ''); fire(el, 'input'); }` : ''}
  return {ok: document.activeElement === el || el.contains(document.activeElement), password: secret, setOnly: ${JSON.stringify(SET_ONLY_TYPES)}.includes(kind)};`;
/** One field of browser_fill_form / browser_check / typing into a date or range input. Reports what it could not do, never throws. */
export const fillBody = (value: unknown, secretFlag: boolean) => `${SET_VALUE}
  const value = ${JSON.stringify(value ?? '')}; ${secretFlag ? `(globalThis.__musterSecrets ||= new WeakSet()).add(el);` : ''}
  if (el.disabled || el.readOnly) return {error: 'The field is disabled or read-only.', password: secret};
  el.scrollIntoView({block:'center'}); if (el.focus) el.focus();
  const truthy = v => v === true || /^(true|yes|on|1|checked)$/i.test(String(v));
  if (kind === 'checkbox' || kind === 'radio') {
    const want = truthy(value);
    if (kind === 'radio' && !want) return {error: 'A radio button cannot be unchecked: check another one in its group.', password: false};
    if (!!el.checked !== want) { el.click(); if (!!el.checked !== want) { el.checked = want; fire(el, 'input'); fire(el, 'change'); } }
    return !!el.checked === want ? {ok: true, password: false} : {error: 'The page would not let this change.', password: false};
  }
  if (el.tagName === 'SELECT') {
    const wanted = (Array.isArray(value) ? value : [value]).map(String); let matched = 0;
    for (const option of el.options) { option.selected = wanted.includes(option.value) || wanted.includes(option.label) || wanted.includes(String(option.text ?? option.textContent ?? '').trim()); if (option.selected) matched++; }
    if (!matched) return {error: 'No option matches “' + wanted.join(', ').slice(0, 60) + '”. Options: ' + [...el.options].slice(0, 12).map(o => String(o.text ?? o.textContent ?? '').trim()).join(', '), password: false};
    fire(el, 'input'); fire(el, 'change'); return {ok: true, password: false};
  }
  if (rich) {
    el.focus(); let done = false;
    try { const range = document.createRange(); range.selectNodeContents(el); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); done = document.execCommand('insertText', false, String(value)) && el.textContent === String(value); } catch {}
    if (!done) { el.textContent = String(value); fire(el, 'input'); }
    return {ok: true, password: false};
  }
  if (!('value' in el)) return {error: 'The element is not a form field.', password: false};
  if (kind === 'file') return {error: 'Use browser_file_upload for a file input.', password: false};
  setValue(el, String(value)); fire(el, 'input'); fire(el, 'change');
  if (el.value !== String(value) && ${JSON.stringify(SET_ONLY_TYPES)}.includes(kind)) return {error: 'The ' + kind + ' input did not accept “' + String(value).slice(0, 40) + '” (wrong format?).', password: secret};
  return {ok: true, password: secret};`;
/** Puts files (base64) into an <input type=file> and tells the page. */
export const uploadBody = (files: Array<{name: string; type: string; base64: string}>) => `
  if (el.tagName !== 'INPUT' || el.type !== 'file') return {error: 'The element is not a file input.'};
  const dt = new DataTransfer(), list = ${JSON.stringify(files)};
  for (const f of list) { const bin = atob(f.base64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); dt.items.add(new File([bytes], f.name, {type: f.type})); }
  if (!el.multiple && list.length > 1) return {error: 'This input takes one file.'};
  try { el.files = dt.files; } catch {}
  if (!el.files || el.files.length !== list.length) return {error: 'The page would not take the files.'};
  el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true}));
  return {ok: true};`;
/** Runs in the page's own (main) world: replaces alert, confirm and prompt with answers chosen by the agent, and records them. */
export const dialogScript = (action: 'accept' | 'dismiss' | 'status', promptText: string) => `(() => {
  const g = globalThis, action = ${JSON.stringify(action)}, promptText = ${JSON.stringify(promptText)};
  let state = g.__musterDialogs;
  if (!state) {
    state = g.__musterDialogs = {log: [], action: action === 'accept' ? 'accept' : 'dismiss', promptText: ''};
    const note = (kind, message) => { if (state.log.length < 50) state.log.push({kind, message: String(message ?? '').slice(0, 300)}); };
    g.alert = message => { note('alert', message); };
    g.confirm = message => { note('confirm', message); return state.action === 'accept'; };
    g.prompt = (message, fallback) => { note('prompt', message); return state.action === 'accept' ? (state.promptText || fallback || '') : null; };
  }
  if (action !== 'status') { state.action = action; state.promptText = promptText; }
  return {action: state.action, log: state.log.slice()};
})()`;
/** #843: while the agent's screenshot is taken, filled secret fields the page shows as plain text are drawn as dots. */
export const secretMaskScript = (masked: boolean) => `(async () => {
  const fields = [...document.querySelectorAll('input,textarea')].filter(el => globalThis.__musterSecrets?.has(el) && el.type !== 'password');
  for (const el of fields) { if (${masked}) { el.dataset.musterMask = el.style.getPropertyValue('-webkit-text-security') || '-'; el.style.setProperty('-webkit-text-security', 'disc', 'important'); } else if (el.dataset.musterMask) { const prior = el.dataset.musterMask; delete el.dataset.musterMask; if (prior === '-') el.style.removeProperty('-webkit-text-security'); else el.style.setProperty('-webkit-text-security', prior); } }
  if (${masked} && fields.length) await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return fields.length;
})()`;
export const selectBody = (values: string[]) => `if (el.tagName !== 'SELECT') return {error: 'The element is not a <select>.'};
  const wanted = ${JSON.stringify(values)}; let matched = 0;
  for (const option of el.options) { option.selected = wanted.includes(option.value) || wanted.includes(option.label) || wanted.includes(option.text.trim()); if (option.selected) matched++; }
  el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true}));
  return matched ? {ok: true} : {error: 'None of the values match an option.'};`;
export const scrollBody = (dx: number, dy: number) => `(el === document.scrollingElement ? window : el).scrollBy({left: ${dx}, top: ${dy}, behavior: 'instant'}); return {ok: true};`;
export const textPresentScript = (text: string) => `(document.body?.innerText || '').includes(${JSON.stringify(text)})`;

/** Electron key names for sendInputEvent; single characters pass through. */
export function electronKey(key: string): string | undefined {
  const map: Record<string, string> = {enter: 'Enter', return: 'Enter', escape: 'Escape', esc: 'Escape', tab: 'Tab', backspace: 'Backspace', delete: 'Delete', space: 'Space', arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right', up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown'};
  const trimmed = key.trim();
  if (trimmed.length === 1) return trimmed;
  return map[trimmed.toLowerCase()] ?? (/^F([1-9]|1[0-2])$/.test(trimmed) ? trimmed : undefined);
}
/** Arguments are untrusted model output: strings are bounded, numbers finite. */
export function toolArgs(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export const argString = (args: Record<string, unknown>, key: string, max = 8192) => typeof args[key] === 'string' ? (args[key] as string).slice(0, max) : '';
export const argNumber = (args: Record<string, unknown>, key: string, fallback: number, min: number, max: number) => typeof args[key] === 'number' && Number.isFinite(args[key]) ? Math.min(max, Math.max(min, args[key] as number)) : fallback;
export function formatSnapshot(value: unknown): string {
  const page = toolArgs(value);
  const outline = argString(page, 'outline', 60_000);
  return [`Page: ${argString(page, 'title', 300) || '(untitled)'} — ${argString(page, 'url', 2000)}`, outline ? `Interactive elements:\n${outline}${page.truncated ? '\n… (more elements omitted; scroll and snapshot again)' : ''}` : 'No interactive elements are visible.', argString(page, 'text', 3000) ? `Visible text (excerpt):\n${argString(page, 'text', 3000)}` : ''].filter(Boolean).join('\n\n');
}
