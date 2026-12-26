// Settings › Server › Always-on agents (13-1300F): state, last wake, next wake and cost per persistent computer. linkedom DOM, stubbed bridge.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';

const {parseHTML} = createRequire(import.meta.url)('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  CustomEvent: window.CustomEvent, Event: window.Event, localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout});
Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {platform: 'MacIntel', userAgent: 'linkedom'}});
const React = await import('react');
const {createRoot} = await import('react-dom/client');
const {act} = await import('react');
const {AlwaysOnPanel} = await import('../src/renderer/components/settings/AlwaysOnPanel');
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const projects = [{id: 'p-fin', name: 'Finance'}, {id: 'p-code', name: 'Coding'}];
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const agent = (over: object) => ({workerId: 'w', name: 'box', projectId: 'p-fin', state: 'sleeping', doingNow: null, lastWake: null, nextWake: null, heldWakes: 0,
  cost: {todayMicro: 0, totalMicro: 0, dailyCapMicro: null, wakesToday: 0, dailyWakeCap: null}, ...over});
let answer: (projectId: string) => unknown = () => ({agents: []});
const calls: string[] = [];
const server = {async invoke(command: string, input: any = {}) { calls.push(command); return answer(input.projectId); }} as any;
const mount = async (list: typeof projects | null) => {
  const root = createRoot(document.getElementById('root')!);
  await act(async () => { root.render(<AlwaysOnPanel server={server} projects={list}/>); });
  await act(async () => { await delay(60); });
  return {host: document.getElementById('root')!, unmount: async () => { await act(async () => root.unmount()); }};
};

// Spec: MUS-SPEC-13-1300F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1300f)
await check('Always-on agents: each agent shows its state, why it last woke, when it next will and what it cost; asleep is plain, never "working"', async () => {
  answer = id => ({agents: id === 'p-fin' ? [
    agent({workerId: 'a', name: 'finance-box'}),
    agent({workerId: 'b', name: 'close-box', state: 'working', doingNow: {taskId: 't', title: 'Close the books'}, lastWake: {at: at(-60_000), source: 'schedule', reason: 'Scheduled wake'},
      nextWake: {at: at(3_600_000), reason: 'schedule'}, cost: {todayMicro: 1_250_000, totalMicro: 9_000_000, dailyCapMicro: 5_000_000, wakesToday: 3, dailyWakeCap: null}}),
  ] : [agent({workerId: 'c', name: 'code-box', projectId: 'p-code', state: 'budget', heldWakes: 2})]});
  const ui = await mount(projects);
  const section = ui.host.querySelector('section[aria-label="Always-on agents"]')!;
  assert.ok(section, 'the section exists');
  const row = (name: string) => [...section.querySelectorAll('tr')].find(r => text(r).includes(name))!;
  assert.match(text(row('finance-box')), /Finance/); assert.match(text(row('finance-box')), /asleep/); assert.match(text(row('finance-box')), /never/);
  assert.match(text(row('finance-box')), /\$0\.00/);
  const busy = text(row('close-box'));
  assert.match(busy, /working/); assert.match(busy, /Close the books/); assert.match(busy, /Scheduled wake/); assert.match(busy, /scheduled/); assert.match(busy, /\$1\.25 of \$5\.00/);
  assert.match(text(row('code-box')), /at spend cap/); assert.match(text(row('code-box')), /2 held/);
  assert.equal(/agensh/i.test(text(section)), false, 'no engine name on the page');
  await ui.unmount();
});

await check('Always-on agents: with no PostgreSQL task storage the block is not shown at all, and a plain error is shown as an error', async () => {
  answer = () => { const e: any = new Error('Always-on agents need PostgreSQL task storage.'); e.code = 'unsupported'; throw e; };
  const none = await mount(projects);
  assert.equal(none.host.querySelector('section[aria-label="Always-on agents"]'), null);
  await none.unmount();
  answer = () => { throw new Error('The server is unreachable.'); };
  const failing = await mount(projects);
  assert.match(text(failing.host.querySelector('[role=alert]')), /unreachable/);
  await failing.unmount();
  answer = () => ({agents: []});
  const empty = await mount(projects);
  assert.match(text(empty.host), /No workers yet/);
  await empty.unmount();
});
