import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { check } from './dom-check.ts';
const require = createRequire(import.meta.url);
const { parseHTML } = require('linkedom');
const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, Event: window.Event });
type Reply = { resolve: (v: unknown) => void; reject: (e: unknown) => void; op: string; args: any };
const replies: Reply[] = [];
(window as any).entry = { run: (op: string, args: any) => new Promise((resolve, reject) => replies.push({ resolve, reject, op, args })) };
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { WorkspaceRoom, roomSummary, roomAttention } = await import('../src/enterprise/WorkspaceRoom.tsx');

const host = document.getElementById('root')!;
const text = () => host.textContent!.replace(/\s+/g, ' ');
const tab = async (name: string) => act(async () => ([...host.querySelectorAll('[role=tab]')].find((b: any) => b.textContent === name) as HTMLElement).click());
const card = (id: string) => host.querySelector(`[data-work="${id}"]`)!;
const buttons = (id: string) => [...card(id).querySelectorAll('button')].map((b: any) => b.textContent);
const press = async (id: string, label: string) => act(async () => ([...card(id).querySelectorAll('button')].find((b: any) => b.textContent === label) as HTMLElement).click());
const blank = { name: '', role: '', manager: '', avatar: '', state: '', task: '', actor: '', recipient: '', phase: '', body: '', at: '', conversation: '' };
const stuck = 'a'.repeat(64), held = 'b'.repeat(64), retrying = 'c'.repeat(64);
const team = [
  { ...blank, kind: 'member', id: 'lead', name: 'Lead', role: 'Coordinator', avatar: 'frog' },
  { ...blank, kind: 'member', id: 'eng', name: 'Engineer', role: 'Engineering', manager: 'lead', avatar: 'cat' },
];
const tasks = [
  { ...blank, kind: 'task', id: 'TASK-1', name: 'Reply to vendor', state: 'Working', actor: 'eng' },
  { ...blank, kind: 'task', id: 'TASK-2', name: 'Check the quote', state: 'Working', actor: 'eng' },
  { ...blank, kind: 'task', id: 'TASK-3', name: 'Count the stock', state: 'Working', actor: 'eng' },
  { ...blank, kind: 'task', id: 'TASK-4', name: 'Book the van', state: 'Queued' },
  { ...blank, kind: 'task', id: 'TASK-5', name: 'Archive', state: 'Completed' },
];
const work = [
  { ...blank, kind: 'work', id: stuck, task: 'TASK-1', name: 'Reply to vendor', state: 'stuck', phase: 'Stuck', actor: 'eng', body: 'The model provider was unavailable. Tried 4 times', at: '2027-01-02T09:00:00' },
  { ...blank, kind: 'work', id: held, task: 'TASK-2', name: 'Check the quote', state: 'needs_you', phase: 'Needs you', actor: 'eng', body: 'Waiting for your review', at: '2027-01-02T09:05:00' },
  { ...blank, kind: 'work', id: retrying, task: 'TASK-3', name: 'Count the stock', state: 'retrying', phase: 'Retrying', body: 'The model provider was unavailable. Trying again automatically (try 2 of 4)', at: '2027-01-02T09:06:00' },
];
const reactRoot = createRoot(host);
const view = () => <WorkspaceRoom workspace="w1" project="north" board={<div>Existing board</div>} openTask={() => {}} initialView="Orchestrator" />;

// Spec: MUS-SPEC-13-1338J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338j)
await check('the Orchestrator count says how many are working, need you and are stuck in plain words', async () => {
  assert.equal(roomSummary(tasks, roomAttention(work)), '2 working · 1 needs you · 1 stuck',
    'stuck and held tasks are not working; a retrying task still is');
  assert.equal(roomSummary(tasks, []), '4 working');
  assert.equal(roomSummary([], [...work.slice(1, 2), { ...work[1], id: 'd'.repeat(64), task: 'TASK-9' }]), '2 need you');
  assert.equal(roomSummary([], []), 'Nothing running');
  assert.deepEqual(roomAttention([{ ...work[0], id: 'short' }, { ...work[0], state: 'done' }, work[0]]).map((r) => r.id), [stuck],
    'only well-formed stuck, held or retrying rows become cards');
  await act(async () => reactRoot.render(view()));
  const call = replies.shift()!;
  assert.deepEqual([call.op, call.args], ['project_room', { workspace: 'w1', project: 'north' }]);
  await act(async () => call.resolve({ site_id: 's', rows: [...team, ...tasks, ...work] }));
  assert.equal(host.querySelector('.catalog-line strong')!.textContent, '2 working · 1 needs you · 1 stuck');
  assert.doesNotMatch(text(), /Agensh|active/, 'the engine name is never shown');
});

// Spec: MUS-SPEC-13-1338K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338k)
await check('each stuck or held card shows its reason with Retry, Approve and Cancel', async () => {
  assert.equal(host.querySelectorAll('.room-attention .room-ticket').length, 3, 'cards reuse the existing ticket card');
  assert.match(card(stuck).textContent!, /Reply to vendor.*Stuck.*Engineer.*The model provider was unavailable\. Tried 4 times/);
  assert.deepEqual(buttons(stuck).slice(1), ['Engineer', 'Retry', 'Cancel']);
  assert.match(card(held).textContent!, /Waiting for your review/);
  assert.deepEqual(buttons(held).slice(-2), ['Approve', 'Cancel']);
  assert.deepEqual(buttons(retrying).slice(-2), ['Retry now', 'Cancel']);
});

// Spec: MUS-SPEC-13-1338N (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338n)
await check('Retry and Approve call the site once each and redraw from its answer; a failure keeps the card', async () => {
  await press(stuck, 'Retry');
  let call = replies.shift()!;
  assert.deepEqual([call.op, call.args], ['project_work', { workspace: 'w1', project: 'north', work: stuck, action: 'retry' }]);
  assert.ok([...card(held).querySelectorAll('button')].filter((b: any) => ['Approve', 'Cancel'].includes(b.textContent)).every((b: any) => b.disabled),
    'other cards wait while one action runs');
  assert.equal(buttons(stuck).at(-2), 'Retrying…');
  await act(async () => call.resolve({ site_id: 's', rows: [...team, ...tasks, ...work.slice(1)] }));
  assert.equal(host.querySelector(`[data-work="${stuck}"]`), null, 'the retried work leaves the list');
  assert.equal(host.querySelector('.catalog-line strong')!.textContent, '3 working · 1 needs you');
  await press(held, 'Approve');
  call = replies.shift()!;
  assert.deepEqual(call.args.action, 'approve');
  await act(async () => call.reject(new Error('offline')));
  assert.ok(card(held), 'a failed action keeps the card');
  assert.match(card(held).textContent!, /did not go through/);
  assert.equal(replies.length, 0, 'nothing is retried behind your back');
});

// Spec: MUS-SPEC-13-1338O (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338o)
await check('Cancel asks first and Keep it sends nothing', async () => {
  await press(retrying, 'Cancel');
  assert.match(card(retrying).textContent!, /Cancel this work and any parts handed out for it\?/);
  await press(retrying, 'Keep it');
  assert.equal(replies.length, 0);
  assert.deepEqual(buttons(retrying).slice(-2), ['Retry now', 'Cancel']);
  await press(retrying, 'Cancel');
  await press(retrying, 'Cancel work');
  const call = replies.shift()!;
  assert.deepEqual(call.args, { workspace: 'w1', project: 'north', work: retrying, action: 'cancel' });
  await act(async () => call.resolve({ site_id: 's', rows: [...team, ...tasks.slice(0, 2)] }));
  assert.equal(host.querySelectorAll('.room-attention').length, 0, 'no attention section once nothing is stuck');
  await tab('Board');
  assert.match(text(), /Existing board/);
});
await act(async () => reactRoot.unmount());
console.log('workspace room attention dom ok');
