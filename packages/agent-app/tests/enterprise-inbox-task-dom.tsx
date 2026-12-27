import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const require = createRequire(import.meta.url);
const { parseHTML } = require('linkedom');
const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  Event: window.Event,
});
Object.defineProperty(window.document, 'visibilityState', { value: 'visible', configurable: true });
type Reply = { resolve: (v: unknown) => void; reject: (e: unknown) => void; args: any };
const replies: Reply[] = [];
(window as any).entry = { run: (_: string, args: any) => new Promise((resolve, reject) => replies.push({ resolve, reject, args })) };
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { TaskOffer } = await import('../src/enterprise/Inbox.tsx');
const settle = async (ms = 10) => act(async () => void (await delay(ms)));
const html = () => document.getElementById('root')!.textContent!.replace(/\s+/g, ' ');
const ws = (id: string, extra = {}) => ({ id, name: 'WS ' + id, projects: true, agent: true, ...extra }) as any;
const row = { id: 'n1', origin: 'Gmail', source: 'Gmail', title: '', detail: '' } as any;
const went: unknown[][] = [];
const host = createRoot(document.getElementById('root')!);
await act(async () =>
  host.render(
    <TaskOffer space={ws('a')} row={row} workspaces={[ws('a'), ws('b'), ws('c', { agent: false })]} go={(w: string, c: string, t?: string) => went.push([w, c, t])} />
  )
);
assert.equal(html(), '');
const preview = replies.shift()!;
assert.deepEqual(preview.args, { workspace: 'a', item: 'n1', target: 'a', title: '', start: '0' });
await act(async () => preview.reject(Error()));
assert.match(html(), /Retry/);
await act(async () => (document.querySelector('button') as any).click());
await act(async () => replies.shift()!.resolve({ rows: [{ state: 'proposal', title: 'Reply to vendor' }] }));
assert.match(html(), /Start a task\?.*Task title.*Project/);
assert.deepEqual([...document.querySelectorAll('option')].map((o: any) => o.value), ['a', 'b']);
const select = document.querySelector('select') as any;
Object.defineProperty(select, 'value', { value: 'b', configurable: true });
await act(async () => select.dispatchEvent(new window.Event('change', { bubbles: true })));
assert.equal(replies.at(-1)!.args.target, 'b');
await act(async () => replies.shift()!.resolve({ rows: [{ state: 'proposal', title: 'Reply to vendor' }] }));
const form = document.querySelector('form') as any;
await act(async () => {
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
});
assert.equal(replies.length, 1);
assert.deepEqual(replies[0].args, { workspace: 'a', item: 'n1', target: 'b', title: 'Reply to vendor', start: '1' });
const uuid = '123e4567-e89b-42d3-a456-426614174000';
await act(async () => replies.shift()!.resolve({ rows: [{ state: 'queued', task: 'TASK-9', target: 'b', conversation: uuid, stage: 'Queued' }] }));
assert.match(html(), /TASK-9 · Queued/);
await settle(2600);
assert.equal(replies.at(-1)!.args.start, '0');
await act(async () => replies.shift()!.resolve({ rows: [{ state: 'review', task: 'TASK-9', target: 'b', conversation: uuid }] }));
assert.match(html(), /Ready for review.*Open task.*Review work/);
const buttons = [...document.querySelectorAll('button')] as any[];
await act(async () => buttons.find((b) => b.textContent === 'Review work').click());
await act(async () => buttons.find((b) => b.textContent === 'Open task').click());
assert.deepEqual(went, [['b', uuid, undefined], ['b', '', 'TASK-9']]);
await act(async () => host.unmount());
const other = createRoot(document.getElementById('root')!);
await act(async () => other.render(<TaskOffer space={ws('a')} row={row} workspaces={[ws('a'), ws('b')]} go={(w: string, c: string) => went.push([w, c])} />));
await act(async () => replies.shift()!.resolve({ rows: [{ state: 'running', task: 'TASK-7', target: 'b' }] }));
assert.match(html(), /TASK-7 · In progress/);
await settle(2600);
await act(async () => replies.shift()!.resolve({ rows: [{ state: 'running', task: 'TASK-7', target: '' }] }));
assert.match(html(), /TASK-7 · In progress/);
await act(async () => other.render(<TaskOffer space={ws('a')} row={row} workspaces={[ws('a')]} go={(w: string, c: string) => went.push([w, c])} />));
assert.equal(html(), '');
await act(async () => other.unmount());
const stale = createRoot(document.getElementById('root')!);
await act(async () => stale.render(<TaskOffer space={ws('a')} row={row} workspaces={[ws('a'), ws('b', { agent: false })]} go={() => {}} />));
await act(async () => replies.shift()!.resolve({ rows: [{ state: 'running', task: 'TASK-8', target: 'b' }] }));
assert.equal(html(), '');
await act(async () => stale.unmount());
// Inbox routing. Exercised by the Inbox task offer workflow.
const routed = createRoot(document.getElementById('root')!);
await act(async () => routed.render(<TaskOffer space={ws('a')} row={row} workspaces={[ws('a'),ws('x',{agent:false}),ws('b')]} go={()=>{}}/>));
await act(async () => replies.shift()!.resolve({rows:[{state:'blocked',result:'Wrong project'}]}));
assert.equal(replies[0]?.args.target,'b','preview a permitted alternative to the private source');
assert.equal(replies[0].args.start,'0');
await act(async () => replies.shift()!.resolve({rows:[{state:'proposal',target:'b',title:'Review incoming request'}]}));
assert.match(html(), /Yes, start task/);
assert.equal(replies.length,0, 'never start on fallback');
await act(async () => routed.unmount());
process.exit(0);
