import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const require = createRequire(import.meta.url);
const { parseHTML } = require('linkedom');
const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, Event: window.Event });
type Reply = { resolve: (v: unknown) => void; reject: (e: unknown) => void; op: string; args: any };
const replies: Reply[] = [];
(window as any).entry = { run: (op: string, args: any) => new Promise((resolve, reject) => replies.push({ resolve, reject, op, args })) };
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ProjectBoard } = await import('../src/enterprise/ProjectBoard.tsx');
const settle = async (ms = 10) => act(async () => void (await delay(ms)));
const text = () => document.getElementById('root')!.textContent!.replace(/\s+/g, ' ');
const uuid = '123e4567-e89b-42d3-a456-426614174000';
const opened: string[] = [];
const task = { id: 'TASK-1', title: 'Reply to vendor', status: 'Open', priority: 'High', dependencies: '[]', description: 'Vendor asked for quote' };
const board = (focus: string, run = true) => (
  <ProjectBoard busy={false} change={() => {}} open={() => {}}
    rows={[{ id: 'PROJ-1', title: 'Launch', focus }, task]}
    run={run ? { workspace: 'w1', agent: { name: 'Agensh', avatar: 'frog' }, open: (c) => opened.push(c) } : undefined} />
);
const step = (actor: string, phase: string, detail: string) => ({ at: '10:0' + actor.length, actor, phase, detail });
const host = createRoot(document.getElementById('root')!);

await act(async () => host.render(board('')));
assert.equal(replies.length, 0, 'unselected tasks do not query agent activity');
await act(async () => host.render(board('TASK-1', false)));
assert.equal(replies.length, 0, 'boards without run wiring keep previous behaviour');
assert.match(text(), /Priority · High/);

await act(async () => host.render(board('TASK-1')));
let call = replies.shift()!;
assert.equal(call.op, 'project_run');
assert.deepEqual(call.args, { workspace: 'w1', task: 'TASK-1' });
await act(async () => call.resolve({ site_id: 's', rows: [] }));
assert.doesNotMatch(text(), /Agent activity/, 'ordinary tasks render nothing extra');
await settle(2700);
assert.equal(replies.length, 0, 'ordinary tasks are not polled');

window.dispatchEvent(new window.Event('focus'));
call = replies.shift()!;
const steps = [
  step('Lead', 'Assigned', 'Agensh · Lead · Assigned\n\nSplit into engineering and QA'),
  step('Engineering', 'Running', 'Drafting reply'),
  step('QA', 'Running', 'Agensh · QA · Running\n\nChecking <b>quote</b> totals\nSecond line evidence'),
  step('Engineering', 'Checked', 'Draft complete'),
];
await act(async () => call.resolve({ site_id: 's', rows: [{ state: 'running', task: 'TASK-1', stage: 'Specialists working', origin: 'Gmail', conversation: uuid, updated: 'now', result: '', steps: JSON.stringify(steps) }] }));
const body = text();
assert.match(body, /Agent activity.*Agensh · From Gmail.*Running.*Specialists working/);
assert.doesNotMatch(body, /OmniRoute/, 'executor is never hardcoded');
assert.ok(body.indexOf('Agent activity') < body.indexOf('Priority · High'), 'pane sits before priority');
assert.ok(body.indexOf('Reply to vendor') < body.indexOf('Agent activity'), 'pane sits below title');
const lanes = [...document.querySelectorAll('.run-lane')].map((node: any) => node.getAttribute('data-actor'));
assert.deepEqual(lanes, ['Lead', 'Engineering', 'QA']);
assert.equal(document.querySelectorAll('.run-parallel .run-lane').length, 2);
assert.equal(document.querySelectorAll('.project-run .agent-avatar').length, 4);
assert.equal(document.querySelector('.project-run b'), null, 'detail text is never rendered as HTML');
assert.match(body, /Checking <b>quote<\/b> totals/);
assert.doesNotMatch(body, /Agensh · QA · Running/, 'progress header is folded into the lane');
assert.match(body, /Evidence · 2.*Draft complete/);
assert.match(body, /Second line evidence/);
const button = [...document.querySelectorAll('button')].find((b: any) => b.textContent === 'Open work chat') as any;
await act(async () => button.click());
assert.deepEqual(opened, [uuid]);
await settle(2700);
call = replies.shift()!;
assert.deepEqual(call.args, { workspace: 'w1', task: 'TASK-1' }, 'live work is polled');
await act(async () => call.reject(Error('offline')));
assert.match(text(), /Couldn’t refresh agent activity/);
assert.match(text(), /Agent activity/, 'last known state stays visible on a failed refresh');
await settle(2700);
call = replies.shift()!;
const review = [...steps, step('Reviewer', 'Ready for review', 'Routed via OmniRoute Executor; all checks passed')];
await act(async () => call.resolve({ site_id: 's', rows: [{ state: 'review', stage:'Agensh · Lead · Ready for review', task: 'TASK-1', origin: 'Gmail', conversation: '', result: 'Reply drafted', steps: JSON.stringify(review) }] }));
assert.doesNotMatch(text(), /Agensh · Lead · Ready for review/);
assert.match(text(), /Agensh · OmniRoute Executor · From Gmail.*Ready for review/);
assert.equal([...document.querySelectorAll('.run-lane')].at(-1)!.getAttribute('data-actor'), 'Reviewer');
assert.ok(![...document.querySelectorAll('button')].some((b: any) => b.textContent === 'Open work chat'), 'no chat button without an exact conversation');
await settle(2700);
assert.equal(replies.length, 0, 'review state is not polled');

window.dispatchEvent(new window.Event('focus'));
call = replies.shift()!;
await act(async () => call.resolve({ site_id: 's', revoked: true, rows: [] }));
assert.doesNotMatch(text(), /Agent activity/, 'revoked access clears the pane');

window.dispatchEvent(new window.Event('focus'));
call = replies.shift()!;
await act(async () => call.resolve({ site_id: 's', rows: [{ state: 'running', task: 'TASK-2', steps: '[]' }] }));
assert.doesNotMatch(text(), /Agent activity/, 'rows for another task are ignored');
await settle(2700);
assert.equal(replies.length, 0);

window.dispatchEvent(new window.Event('focus'));
const stale = replies.shift()!;
await act(async () => host.render(board('')));
await act(async () => stale.resolve({ site_id: 's', rows: [{ state: 'running', task: 'TASK-1', steps: '[]' }] }));
assert.doesNotMatch(text(), /Agent activity/, 'replaced selection ignores stale replies');
await settle(2700);
assert.equal(replies.length, 0, 'polling stops when deselected');
window.dispatchEvent(new window.Event('focus'));
assert.equal(replies.length, 0, 'focus listener removed');
await act(async () => host.unmount());

const second = document.createElement('div');
document.body.appendChild(second);
const other = { ...task, id: 'TASK-2', title: 'Check invoice' };
const pair = (focus: string) => <ProjectBoard busy={false} change={() => {}} rows={[{ id: 'PROJ-1', title: 'Launch', focus }, task, other]} />;
const opened2 = () => [...second.querySelectorAll('details')].map((el: any) => el.hasAttribute('open'));
const host2 = createRoot(second);
await act(async () => host2.render(pair('')));
assert.deepEqual(opened2(), [false, false], 'overview tickets stay collapsed');
await act(async () => host2.render(pair('TASK-1')));
assert.deepEqual(opened2(), [true, false], 'overview to focus expands only the focused ticket');
second.querySelector('details')!.removeAttribute('open');
await act(async () => host2.render(pair('TASK-1')));
assert.deepEqual(opened2(), [false, false], 'user can collapse the focused ticket and rerenders keep it collapsed');
await act(async () => host2.render(pair('')));
await act(async () => host2.render(pair('TASK-1')));
assert.deepEqual(opened2(), [true, false], 'refocusing expands again');
await act(async () => host2.render(pair('TASK-2')));
assert.deepEqual(opened2(), [true, true], 'switching focus expands the new ticket without forcing others closed');
await act(async () => host2.unmount());
const host3 = createRoot(second);
await act(async () => host3.render(pair('TASK-2')));
assert.deepEqual(opened2(), [false, true], 'initial focused render is expanded');
await act(async () => host3.unmount());
console.log('project run dom ok');
