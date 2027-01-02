/** #1356: the REAL transcript (ChatView's Timeline) never shows "Context from Memory (N)" as a caption above a reply.
 *  It is one row of the turn's work log: hidden while the finished turn is folded, shown once when it is opened.
 *  Stored rows go through the runtime store; only the bridge is faked. Run via scripts/test-renderer.mjs. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
import {AgentStore} from '../src/runtime/store.ts';
const require = createRequire(import.meta.url), {parseHTML} = require('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
window.innerWidth = 1000; window.innerHeight = 4000; (window.document as any).oninput = null;
(window as any).getSelection = () => ({anchorNode: null, anchorOffset: 0, focusNode: null, focusOffset: 0, rangeCount: 0});
const saved = new Map<string, string>();
const storage = {getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); }, removeItem: (key: string) => { saved.delete(key); }};
Object.assign(globalThis, {window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, MutationObserver: window.MutationObserver, localStorage: storage, sessionStorage: storage, requestAnimationFrame: (cb: any) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout, ResizeObserver: class {observe() {} unobserve() {} disconnect() {}}});
const styles = () => ({getPropertyValue: () => '', direction: 'ltr', position: 'static', overflow: 'visible', display: 'block', animationName: 'none', transitionProperty: 'none', transitionDuration: '0s', animationDuration: '0s'});
Object.assign(globalThis, {getComputedStyle: styles}); window.getComputedStyle = styles;
// linkedom does no layout: a tall viewport and 70px rows keep every row of the short chat mounted.
Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', {get() { return 4000; }});
Object.defineProperty(window.HTMLElement.prototype, 'scrollHeight', {get() { return Number.parseFloat(this.querySelector('.timeline-inner')?.style.height || '4000'); }});
Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', {get() { return this.classList.contains('timeline-row') ? 70 : 4000; }});
Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', {get() { return 800; }});
window.HTMLElement.prototype.getBoundingClientRect = function () { return {height: this.classList.contains('timeline-row') ? 70 : 4000, width: 800, top: 0, left: 0, bottom: 4000, right: 800}; };
window.HTMLElement.prototype.getClientRects = function () { return [(this as any).getBoundingClientRect()]; };
window.HTMLElement.prototype.scrollTo = function ({top}: any) { this.scrollTop = Math.max(0, top); };
window.HTMLElement.prototype.scrollIntoView = function () {};

const dir = await realpath(await mkdtemp(join(tmpdir(), 'muster-memory-row-1356-')));
const store = new AgentStore(dir);
const chat = store.createChat({model: 'fixture', mode: 'agent'});
const context = {kind: 'context-sources', sources: ['Memory (5)'], notes: ['n1', 'n2'], texts: ['Prefers short answers', 'Uses pnpm'], scope: 'Personal'};
// Turn 1: a prose reply that used memory (no tools). Turn 2: memory, then a command, then the reply.
store.appendItem(chat.id, 'user', 'What is a good name for this?');
store.appendItem(chat.id, 'notice', 'Context from Memory (5)', 'completed', context);
store.appendItem(chat.id, 'assistant', 'Call it Harbor.');
store.appendItem(chat.id, 'user', 'List the files');
store.appendItem(chat.id, 'notice', 'Context from Memory (5)', 'completed', context);
store.appendItem(chat.id, 'tool', 'ls', 'completed', {type: 'commandExecution', command: 'ls', exitCode: 0, aggregatedOutput: 'a.ts\n'});
store.appendItem(chat.id, 'assistant', 'One file: a.ts.');
const items = store.timeline(chat.id);
const chats = [{id: chat.id, title: 'Chat', folderId: null, pinned: false, archived: false, draft: '', status: 'completed', updatedAt: '', model: 'm', mode: 'agent'}];
window.muster = {subscribe() { return () => {}; }, async invoke(command: string) {
  if (command === 'app.snapshot') return {version: 1, chats, folders: [], projects: [], activeChatId: chat.id};
  if (command === 'settings.get') return {values: {}};
  if (command === 'review.baselines' || command === 'review.marks' || command === 'checkout.leases') return [];
  return undefined;
}};
const React = await import('react');
const {createRoot} = await import('react-dom/client');
const appStore = await import('../src/renderer/store');
const {Timeline} = await import('../src/renderer/components/ChatView');
await appStore.boot(); await delay(30);
const errors: unknown[] = [];
const host = document.getElementById('root')!;
const root = createRoot(host, {onUncaughtError: (error: unknown) => errors.push(error)});
const until = async (ok: () => unknown, label: string) => { for (let i = 0; i < 200 && !ok(); i++) await delay(10); assert.ok(ok(), label); };
// Texts and counts only: a failing assert on a linkedom node walks the whole DOM.
const rows = () => Array.from(host.querySelectorAll('[data-testid="context-sources-row"]'));
const rowTexts = () => rows().map(el => el.textContent);
const captions = () => Array.from(host.querySelectorAll('.timeline-notice')).map(el => el.textContent).filter(text => /Context from/.test(text ?? ''));

// Spec: MUS-SPEC-01-1356A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1356a)
await check('memory use sits in the turn’s work log as one row, never as a caption above the reply', async () => {
  root.render(<Timeline key={chat.id} chatId={chat.id} items={items}/>);
  await until(() => host.textContent?.includes('One file: a.ts.'), 'the transcript renders');
  assert.ok(host.textContent?.includes('Call it Harbor.'), 'the replies stay visible');
  assert.deepEqual(captions(), [], 'no "Context from Memory" caption anywhere');
  assert.equal(host.querySelectorAll('.turn-worked').length, 1, 'the prose-only turn gets no work log for its memory');
  // #1354: a finished turn, the latest too, starts folded into "Worked for …", so its memory row is out of sight.
  assert.deepEqual(rowTexts(), [], 'the folded work log hides its memory row');
  (host.querySelector('.turn-worked') as HTMLElement).click();
  await until(() => rows().length === 1, 'opening the work log shows the memory row');
  // Open, memory is one row in it, beside the command.
  assert.deepEqual(rowTexts(), ['Context from Memory (5)'], 'only the open work log lists memory, once');
  assert.equal(rows()[0].getAttribute('title'), 'Prefers short answers\nUses pnpm', 'the row names what was recalled');
  assert.ok(Boolean(rows()[0].closest('.timeline-row')) && !rows()[0].closest('.is-folded'), 'the row is a visible transcript row');
  (host.querySelector('.turn-worked') as HTMLElement).click();
  await until(() => rows().length === 0, 'folding the turn hides its memory row with the rest of its work');
  assert.deepEqual(captions(), []);
  (host.querySelector('.turn-worked') as HTMLElement).click();
  await until(() => rows().length === 1, 'opening it again shows the one row');
  assert.deepEqual(errors.map(error => String((error as Error)?.stack ?? error)), []);
  root.render(<div/>); await delay(20);
});
root.unmount();
store.close();
await rm(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
process.exit(0);
