import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { parseHTML } = require('linkedom');
const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, Event: window.Event });
type Reply = { resolve: (v: unknown) => void; reject: (e: unknown) => void; op: string; args: any };
const replies: Reply[] = [];
(window as any).entry = { run: (op: string, args: any) => new Promise((resolve, reject) => replies.push({ resolve, reject, op, args })) };
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { WorkspaceRoom } = await import('../src/enterprise/WorkspaceRoom.tsx');
const uuid = process.env.ROOM_UUID!;
const host = document.getElementById('root')!;
const text = () => host.textContent!.replace(/\s+/g, ' ');
const tab = async (name: string) => act(async () => ([...host.querySelectorAll("[role=tab]")].find((b: any) => b.textContent === name) as HTMLElement).click());
const click = async (label: string, index = 0) => act(async () => [...host.querySelectorAll('button')].filter((b: any) => b.textContent === label)[index]!.click());
const tasks: string[] = [];
const threads: string[] = [];
const blank = { name: '', role: '', manager: '', avatar: '', state: '', task: '', actor: '', recipient: '', phase: '', body: '', at: '', conversation: '' };
const live = [
  { ...blank, kind: 'member', id: 'lead', name: 'Lead', role: 'Coordinator', avatar: 'frog', state: 'Active' },
  { ...blank, kind: 'member', id: 'eng', name: 'Engineer', role: 'Engineering', manager: 'lead', avatar: 'cat' },
  { ...blank, kind: 'task', id: 'TASK-1', name: 'Reply to vendor', state: 'Working', actor: 'eng', conversation: uuid },
  { ...blank, kind: 'event', id: 'e2', task: 'TASK-1', actor: 'eng', phase: 'Running', body: 'Drafting <b>reply</b>', at: '2026-12-27T10:02:00' },
  { ...blank, kind: 'event', id: 'e1', task: 'TASK-1', actor: 'lead', recipient: 'eng', phase: 'Assigned', body: 'Split work', at: '2026-12-27T10:01:00', conversation: uuid },
  { ...blank, kind: 'event', id: 'e3', task: 'TASK-1', actor: 'eng', phase: 'Checked', body: 'Done', at: '2026-12-27T10:03:00' },
];
const view = (workspace = 'w1') => <WorkspaceRoom workspace={workspace} board={<div className="managed-board">Existing board</div>}
  openTask={(t) => tasks.push(t)} openThread={(c) => threads.push(c)} />;
const reactRoot = createRoot(host);

await act(async () => reactRoot.render(view()));
let call = replies.shift()!;
assert.deepEqual([call.op, call.args], ['project_room', { workspace: 'w1' }]);
assert.match(text(), /Existing board/, 'board stays the default view so deep-linked focus is untouched');
await act(async () => call.resolve({ site_id: 's', rows: live }));

await tab('Task activity');
const body = text();
assert.ok(body.indexOf('Split work') < body.indexOf('Drafting'), 'messages are in timestamp order');
assert.match(body, /Assigned\x40Engineer/, 'explicit handoff names the recipient');
assert.equal(host.querySelectorAll('.room-group').length, 2, 'consecutive messages by one member group together');
assert.deepEqual([...host.querySelectorAll('.room-group .agent-avatar')].map((n: any) => n.getAttribute('data-avatar')), ['frog', 'cat']);
assert.equal(host.querySelectorAll('time').length, 3);
assert.equal(host.querySelector('.room-bubble b'), null, 'bodies are never HTML');
assert.match(body, /Reply to vendor.*Working.*Engineer/);
await click('Open thread');
assert.deepEqual(threads, [uuid]);
await click('Open task TASK-1', 1);
assert.deepEqual(tasks, ['TASK-1']);
assert.match(text(), /Existing board/, 'opening a task returns to the board');

await tab('Team');
const lead = host.querySelector('[data-member=lead]')!;
assert.ok(lead.querySelector('[data-member=eng]'), 'reports nest under their manager');
assert.match(text(), /Engineer.*Engineering · Reports to Lead/);

window.dispatchEvent(new window.Event('focus'));
call = replies.shift()!;
await act(async () => call.resolve({ site_id: 's', rows: [], revoked: true }));
assert.doesNotMatch(text(), /Engineer|Lead/, 'revoked access clears private data');
assert.match(text(), /unavailable/);
await tab('Board');
assert.match(text(), /Existing board/, 'board stays reachable');

window.dispatchEvent(new window.Event('focus'));
call = replies.shift()!;
await act(async () => call.resolve({ site_id: 's', rows: live }));
await tab('Task activity');
assert.match(text(), /Split work/);
window.dispatchEvent(new window.Event('focus'));
call = replies.shift()!;
await act(async () => call.reject(new Error('Unknown method project_room')));
assert.doesNotMatch(text(), /Split work|Reply to vendor/, 'failed loads clear private data');
await tab('Board');
assert.match(text(), /Existing board/, 'servers without the endpoint keep the board');

await act(async () => reactRoot.render(view('w2')));
call = replies.shift()!;
await act(async () => call.resolve({ site_id: 's', rows: [] }));
await tab('Task activity');
assert.match(text(), /No work messages yet\./);
await tab('Team');
assert.match(text(), /No team members are configured/);
assert.equal(host.querySelectorAll('.agent-avatar').length, 0, 'empty rooms show no placeholder agents');
await act(async () => reactRoot.unmount());
console.log('workspace room dom ok');
