import React from 'react';
import {check as domCheck} from './dom-check.ts';
import {applyThemeTokens, MUSTER_DARK, MUSTER_LIGHT} from '../src/shared/theme';
import '../src/renderer/styles.css';

/** #1262: typing and streaming in a long chat cost about what they cost in an empty chat. The whole app is drawn with its real
 *  stylesheet in real Chrome, once with an empty chat and once with five long replies (synthetic text). Each key and each streamed
 *  chunk is timed from the event to the end of the next frame; the time budgets are ratios, so a slow machine slows both chats alike.
 *  The work behind them is also counted, which does not depend on the machine: size reads made from script, and transcript rows that
 *  React renders. `mode=capture&shot=…` draws one scene at rest for the before/after screenshots. */

/** Which components did work in each React commit, read the way React DevTools reads it: a component rendered when its fiber has the
 *  PerformedWork flag, and a subtree whose child list is the same object as before was skipped whole. Installed before react-dom loads. */
const rendered = new Map<string, number>();
const PERFORMED_WORK = 1;
function visit(next: any, prev: any) {
  if (typeof next.type === 'function' && (!prev || (next.flags & PERFORMED_WORK))) {
    if (next.memoizedProps?.area === 'this message') rendered.set('row', (rendered.get('row') ?? 0) + 1);
  }
  if (prev && next.child === prev.child) return;
  for (let child = next.child; child; child = child.sibling) visit(child, prev ? child.alternate : null);
}
(globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {supportsFiber: true, renderers: new Map(), inject: () => 1, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
  onCommitFiberRoot(_id: number, root: any) { visit(root.current, root.current.alternate); }};

/** Size reads from script. Each one forces a style and layout pass when the page changed since the last frame. `pin` counts the
 *  transcript's own height read outside the scroll events it causes. */
const reads = {size: 0, pin: 0};
const scrollHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')!;
Object.defineProperty(Element.prototype, 'scrollHeight', {...scrollHeight, get(this: Element) {
  reads.size++;
  if ((window as any).event?.type !== 'scroll' && this.classList.contains('timeline')) reads.pin++;
  return scrollHeight.get!.call(this);
}});
const computedStyle = window.getComputedStyle.bind(window);
window.getComputedStyle = ((element: Element, pseudo?: string | null) => { reads.size++; return computedStyle(element, pseudo); }) as typeof window.getComputedStyle;

const params = new URLSearchParams(location.search);
const capture = params.get('mode') === 'capture';
const shot = params.get('shot') ?? 'long';
const html = document.documentElement;
html.dataset.theme = params.get('theme') ?? 'dark';
applyThemeTokens(html, html.dataset.theme === 'dark' ? MUSTER_DARK : MUSTER_LIGHT);
if (capture) {
  // A screenshot must not depend on the caret's blink or the clock.
  const style = document.createElement('style'); style.textContent = '* { caret-color: transparent !important; }'; document.head.append(style);
  const fixed = Date.UTC(2026, 11, 31, 10, 0); const RealDate = Date;
  globalThis.Date = class extends RealDate { constructor(...args: any[]) { super(...(args.length ? args : [fixed]) as []); } static now() { return fixed; } } as DateConstructor;
}
const folder = {id: 'studio', name: 'Studio', path: '/fixture/studio'};
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 31, 9, minutes)).toISOString();
const mkChat = (id: string, title: string, minutes: number) => ({id, title, folderId: folder.id, status: 'completed', pinned: false, updatedAt: at(minutes), archived: false, draft: '', model: 'fixture', mode: 'agent', providerId: 'fixture'});
const chats = [mkChat('empty', 'Empty chat', 50), mkChat('long', 'Release notes review', 40), mkChat('stream-empty', 'Streaming alone', 30), mkChat('stream-long', 'Streaming after a long chat', 20), mkChat('rich', 'Order charts', 10)];

/** A long synthetic reply: headings, paragraphs, lists, tables and code, the way a model writes a long report. */
function longReply(turn: number): string {
  const parts: string[] = [`## Part ${turn + 1}: findings`];
  for (let section = 0; section < 48; section++) {
    parts.push(`### Section ${turn + 1}.${section + 1}`);
    parts.push(`The batch **${section + 1}** of run ${turn + 1} moved through intake, checks and review. Each step kept its own log, and the totals match the ledger for every day of the week. The *one* exception is listed below with the reason, the owner and the follow-up.`);
    parts.push(['- intake: 1,204 orders', '- checks: 1,198 passed, 6 held for review', '- review: `held-orders.csv` has the six rows', '- owner: the fixture team'].join('\n'));
    if (section % 3 === 0) parts.push('| Day | Orders | Held |\n|---|---:|---:|\n| Mon | 240 | 1 |\n| Tue | 251 | 2 |\n| Wed | 238 | 0 |\n| Thu | 244 | 3 |');
    if (section % 4 === 1) parts.push('```text\nbatch ' + (section + 1) + ' ok\ntotals match ledger\nheld 6 for review\n```');
  }
  return parts.join('\n\n');
}
const longItems = (chatId: string) => Array.from({length: 5}, (_, turn) => [
  {id: `u${turn}`, chatId, kind: 'user', text: `Summarise run ${turn + 1} for the release notes.`, createdAt: at(turn * 2), status: 'completed'},
  {id: `a${turn}`, chatId, kind: 'assistant', text: longReply(turn), createdAt: at(turn * 2 + 1), status: 'completed'},
]).flat();
const richReply = [
  'Here are the order counts and the flow they went through.',
  '```chart\n{"type":"bar","title":"Order counts","x":"batch","y":"orders","data":[{"batch":"A","orders":3},{"batch":"B","orders":5},{"batch":"C","orders":2}]}\n```',
  '```mermaid\nflowchart LR\n A[Receive] --> B[Count orders] --> C[Review] --> D[Ship]\n```',
  'The held orders are listed in the review file.',
].join('\n\n');
const timelines: Record<string, any[]> = {
  empty: [], long: longItems('long'), 'stream-empty': [], 'stream-long': longItems('stream-long'),
  rich: [{id: 'ru', chatId: 'rich', kind: 'user', text: 'Chart the order counts.', createdAt: at(1), status: 'completed'}, {id: 'ra', chatId: 'rich', kind: 'assistant', text: richReply, createdAt: at(2), status: 'completed'}],
};
/** The runtime's revision of each chat, so a chat reopened after a stream reads the streamed rows back. */
const revisions: Record<string, number> = {};
let streams = 0;
const listeners = new Set<(event: any) => void>();
const emit = (event: any) => { for (const listener of listeners) listener(event); };
window.muster = {
  subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  invoke: (async (command: string, input: any) => {
    switch (command) {
      case 'app.snapshot': return {version: 1, chats, folders: [folder], projects: [], activeChatId: params.get('chat') ?? 'empty'};
      case 'chat.timeline': return {items: timelines[input.id] ?? [], revision: revisions[input.id] ?? 1};
      case 'chat.defaults': return {providerId: 'fixture', model: 'fixture', source: 'runtime'};
      case 'chat.contextTelemetry': return {usedTokens: null, windowTokens: null, source: null, compacted: false, updatedAt: null};
      case 'providers.list': return [{id: 'fixture', name: 'Fixture', available: true, models: [{id: 'fixture', name: 'Fixture'}]}];
      case 'settings.get': return {values: {}};
      case 'artifacts.sideChat.list': return {sideChats: []};
      case 'checkout.leases': return {leases: []};
      case 'processes.list': case 'processes.attach': return {sessions: []};
      case 'files.search': return {entries: [], truncated: false};
      case 'files.list': return ['src', 'README.md'].map(name => ({name, path: name, kind: name === 'src' ? 'directory' : 'file'}));
      case 'chat.editOwners': case 'git.changes': case 'plugins.list': case 'plugins.inventory': case 'skills.list': return [];
    }
  }) as typeof window.muster.invoke,
};

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
/** Resolves once the next frame is produced: a task queued from requestAnimationFrame runs after that frame's style, layout and paint. */
const painted = () => new Promise<void>(resolve => requestAnimationFrame(() => { const channel = new MessageChannel(); channel.port1.onmessage = () => resolve(); channel.port2.postMessage(0); }));
async function settle(n = 3) { for (let i = 0; i < n; i++) await frame(); }
const until = async (ok: () => unknown, what: string) => { for (let i = 0; i < 600 && !ok(); i++) await new Promise(resolve => setTimeout(resolve, 20)); if (!ok()) throw new Error(what); };
/** The lower quartile: a busy shared machine lengthens some keys and chunks, never all of them, so this reads the cost each one pays. */
/** Long chat against empty chat. Before #1262 typing measured 4.3 to 5.6 and streaming 3.4 to 3.6; after, 0.8 to 1.9 even with the CPU
 *  busy. Frame times come in 16.7 ms steps, so the budget leaves room for one extra frame. */
const RATIO = 2.5;
const quartile = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 4)];
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
function expect(ok: unknown, message: string) { if (!ok) throw new Error(message); }
const failures: {name: string; error: string}[] = [];
const measured: Record<string, unknown> = {};
const check = async (name: string, body: () => unknown | Promise<unknown>) => { await domCheck(name, body).catch(error => { failures.push({name, error: String(error?.message ?? error)}); }); };

/** Waits until ten frames in a row come within 25 ms of each other, so highlighting or measuring left over from opening a chat
 *  does not land in the timed keys. */
async function quiet() {
  const end = performance.now() + 15_000;
  let calm = 0, last = performance.now();
  while (calm < 10 && performance.now() < end) { await frame(); const now = performance.now(); calm = now - last < 25 ? calm + 1 : 0; last = now; }
}
let store: typeof import('../src/renderer/store');
async function open(chatId: string) {
  await store.selectChat(chatId);
  await until(() => document.querySelector('[data-testid="composer-input"]') && (timelines[chatId].length === 0 || document.querySelectorAll('.timeline-row').length >= 2), `chat ${chatId} did not open`);
  await settle(6);
  await quiet();
}
const field = () => document.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]')!;
const setNative = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
function typeText(text: string) { const input = field(); setNative.call(input, text); input.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText'})); }
/** Types `count` characters into the composer one key at a time. Returns the lower-quartile key-to-frame time in ms and each key's size reads. */
async function typeKeys(count: number): Promise<{ms: number; reads: number[]}> {
  field().focus();
  const times: number[] = [], perKey: number[] = [];
  for (let i = 0; i < count; i++) {
    await painted();
    reads.size = 0;
    const start = performance.now();
    typeText(field().value + 'abcdefghij'[i % 10]);
    await painted();
    times.push(performance.now() - start);
    perKey.push(reads.size);
  }
  typeText('');
  await settle();
  return {ms: quartile(times), reads: perKey};
}
let snapshotVersion = 1;
function setStatus(chatId: string, status: string) {
  chats.find(item => item.id === chatId)!.status = status;
  emit({type: 'snapshot', snapshot: {version: ++snapshotVersion, chats: chats.map(item => ({...item})), folders: [folder], projects: [], activeChatId: chatId}});
}
/** Streams a reply in `count` chunks into the open chat, the way the runtime patches a running turn. Returns the lower-quartile chunk-to-frame
 *  time in ms and, for each chunk after the first two, the rows React rendered and the pin's reads of the transcript height. */
async function stream(chatId: string, count: number, {finish = true} = {}): Promise<{ms: number; rows: number[]; pins: number[]}> {
  setStatus(chatId, 'running');
  await settle();
  const turn = ++streams;
  const user = {id: `su${turn}`, chatId, kind: 'user', text: 'Write the summary.', createdAt: at(55), status: 'completed'};
  const reply = (text: string, status: string) => ({id: `sa${turn}`, chatId, kind: 'assistant', text, createdAt: at(56), status});
  timelines[chatId] = [...timelines[chatId], user];
  let text = '', revision = revisions[chatId] ?? 1;
  const times: number[] = [], rows: number[] = [], pins: number[] = [];
  for (let i = 0; i < count; i++) {
    // The window covers the whole cycle up to the next chunk, so reads made by the scroll the chunk causes count too.
    reads.pin = 0;
    await painted();
    text += `Sentence ${i + 1} of the streamed summary keeps the totals and the owners together. `;
    if (i % 6 === 5) text += '\n\n';
    rendered.clear();
    const start = performance.now();
    revisions[chatId] = revision + 1;
    emit({type: 'timelinePatch', chatId, patch: {after: revision, revision: ++revision, items: [...(i === 0 ? [user] : []), reply(text, 'running')]}});
    await painted();
    times.push(performance.now() - start);
    await painted();
    if (i >= 2) { rows.push(rendered.get('row') ?? 0); pins.push(reads.pin); }
  }
  timelines[chatId] = [...timelines[chatId], reply(text, 'completed')];
  if (finish) {
    revisions[chatId] = revision + 1;
    emit({type: 'timelinePatch', chatId, patch: {after: revision, revision: ++revision, items: [reply(text, 'completed')]}});
    setStatus(chatId, 'completed');
    await settle();
  }
  return {ms: quartile(times), rows, pins};
}

async function scene() {
  if (shot === 'typed') { field().focus(); typeText('Summarise the held orders for Thursday.\nList the owners next to each order.\nKeep the totals from the ledger.'); }
  if (shot === 'overflow') { field().focus(); typeText(Array.from({length: 14}, (_, i) => `Line ${i + 1} of a long draft for the release notes.`).join('\n')); }
  if (shot === 'streaming') await stream('stream-long', 12, {finish: false});
  if (shot === 'rich') await until(() => document.querySelector('.rich-chart-canvas[data-ready="true"] svg') && document.querySelector('.inline-workflow svg'), 'the chart and the workflow did not draw');
  if (shot === 'pane' || shot === 'compact' || shot === 'maximized') {
    store.openFilesTab(folder.id, folder.name);
    await until(() => document.querySelector('.workspace:not([hidden]), .resource-compact-open'), 'the resource pane did not open');
    await settle(6);
    const maximized = () => document.querySelector('.workspace[data-maximized="true"]');
    if ((shot === 'maximized') !== !!maximized()) document.querySelector<HTMLElement>('.resource-maximize')?.click();
    if (shot === 'compact' && !params.get('nowait')) await until(() => document.querySelector('.resource-compact-open'), 'no compact pane button');
  }
  await settle(10);
  await Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().endTime !== Infinity).map(animation => animation.finished.catch(() => undefined)));
  await settle(4);
}

async function run() {
  store = await import('../src/renderer/store');
  const {App} = await import('../src/renderer/App');
  const {createRoot} = await import('react-dom/client');
  createRoot(document.getElementById('root')!).render(<App/>);
  await store.boot();
  await open(params.get('chat') ?? 'empty');
  if (capture) {
    await scene();
    (globalThis as any).testResult = {ok: true, shot, chat: params.get('chat'), elements: document.querySelectorAll('*').length};
    return;
  }

  // Spec: MUS-SPEC-20-1262A (docs/spec/clauses/20-performance.md#mus-spec-20-1262a)
  await check('typing in a long chat costs about what it costs in an empty chat', async () => {
    await open('empty');
    await typeKeys(3);
    const empty = await typeKeys(20);
    await open('long');
    const elements = document.querySelectorAll('*').length;
    expect(elements > 6000, `the long chat drew only ${elements} elements`);
    await typeKeys(3);
    const long = await typeKeys(20);
    Object.assign(measured, {typingEmptyMs: +empty.ms.toFixed(1), typingLongMs: +long.ms.toFixed(1), typingRatio: +(long.ms / empty.ms).toFixed(2), longChatElements: elements});
    expect(long.ms / empty.ms <= RATIO, `a key takes ${long.ms.toFixed(1)} ms in the long chat and ${empty.ms.toFixed(1)} ms in the empty chat (ratio ${(long.ms / empty.ms).toFixed(2)}, budget ${RATIO})`);
  });

  // Spec: MUS-SPEC-20-1262B (docs/spec/clauses/20-performance.md#mus-spec-20-1262b)
  await check('a key typed in the composer reads no sizes from the page', async () => {
    await open('long');
    const {reads: perKey} = await typeKeys(10);
    measured.sizeReadsPerKey = perKey;
    expect(sum(perKey) === 0, `typing 10 keys read sizes ${sum(perKey)} times (${perKey.join(', ')} per key); each read lays out the whole window`);
  });

  // Spec: MUS-SPEC-20-1262C (docs/spec/clauses/20-performance.md#mus-spec-20-1262c)
  await check('a streamed chunk in a long chat costs about what it costs in an empty chat', async () => {
    await open('stream-empty');
    const empty = await stream('stream-empty', 20);
    await open('stream-long');
    const long = await stream('stream-long', 20);
    Object.assign(measured, {streamEmptyMs: +empty.ms.toFixed(1), streamLongMs: +long.ms.toFixed(1), streamRatio: +(long.ms / empty.ms).toFixed(2)});
    expect(long.ms / empty.ms <= RATIO, `a chunk takes ${long.ms.toFixed(1)} ms in the long chat and ${empty.ms.toFixed(1)} ms in the empty chat (ratio ${(long.ms / empty.ms).toFixed(2)}, budget ${RATIO})`);
  });

  // Spec: MUS-SPEC-20-1262D (docs/spec/clauses/20-performance.md#mus-spec-20-1262d)
  await check('keeping a streaming reply in view reads the transcript height at most twice per chunk', async () => {
    await open('stream-long');
    const {pins} = await stream('stream-long', 20);
    const bottom = document.querySelector<HTMLElement>('.timeline')!;
    measured.pinReadsPerChunk = pins;
    expect(bottom.scrollHeight - bottom.clientHeight - bottom.scrollTop <= 2, 'the reply is no longer kept in view at the bottom');
    expect(sum(pins) <= 2 * pins.length, `${pins.length} chunks read the transcript height ${sum(pins)} times to stay at the bottom (${pins.join(', ')})`);
  });

  // Spec: MUS-SPEC-20-1262E (docs/spec/clauses/20-performance.md#mus-spec-20-1262e)
  await check('a streamed chunk re-renders only the row that grew', async () => {
    await open('stream-long');
    const mounted = document.querySelectorAll('.timeline-row[data-item-id]').length;
    const {rows} = await stream('stream-long', 12);
    measured.rowRendersPerChunk = rows;
    expect(mounted >= 8, `only ${mounted} rows were mounted`);
    expect(Math.max(...rows) <= 1, `a chunk rendered up to ${Math.max(...rows)} of ${mounted} mounted rows (${rows.join(', ')})`);
  });

  (globalThis as any).testResult = failures.length ? {ok: false, failures, measured} : {ok: true, measured};
}
run().catch(error => { (globalThis as any).testResult = {ok: false, failures: [...failures, {name: 'setup', error: String(error?.stack ?? error)}], measured}; });
