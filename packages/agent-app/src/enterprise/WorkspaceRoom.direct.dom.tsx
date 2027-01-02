import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(process.cwd() + '/package.json');
const { parseHTML } = require('linkedom');
const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, Event: window.Event });
type Reply = { resolve: (v: unknown) => void; reject: (e: unknown) => void; op: string; args: any };
const replies: Reply[] = [];
(window as any).entry = { run: (op: string, args: any) => new Promise((resolve, reject) => replies.push({ resolve, reject, op, args })) };
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
// The room polls through startActiveInterval (#1256): one setTimeout of pollEvery (4000 ms), re-armed after each run and
// none at all while the window is hidden. Count those armed poll timers; every other timer runs for real.
const POLL_MS = 4000;
const intervals = new Set<number>();
let nextTimer = 1;
const tickers = new Map<number, () => void>();
const realSetTimeout = globalThis.setTimeout, realClearTimeout = globalThis.clearTimeout;
Object.assign(globalThis, {
  setTimeout: (fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms !== POLL_MS) return realSetTimeout(fn, ms, ...rest);
    const id = -nextTimer++;
    intervals.add(id);
    tickers.set(id, () => { intervals.delete(id); tickers.delete(id); fn(); });
    return id;
  },
  clearTimeout: (id: any) => {
    if (typeof id === 'number' && intervals.has(id)) { intervals.delete(id); tickers.delete(id); return; }
    realClearTimeout(id);
  },
});
const { mergedRoomEvents, pollEvery, WorkspaceRoom, roomCanAssign, roomMention, roomOngoing, roomShouldPoll, roomTime, roomAvailable, roomHandoffs, roomPickable } = await import('./WorkspaceRoom.tsx');
assert.equal(pollEvery, POLL_MS, 'the fixture counts the room poll timer');
// Workspace room. Dual delivery must not duplicate the same handback.
const handback={kind:'event',id:'D:2',task:'T',actor:'lead',phase:'Ready for review',body:'Hold',conversation:''};
const copied={...handback,id:'T:step',conversation:'ref'};
assert.equal(mergedRoomEvents([handback,copied]).length,1);
assert.equal(mergedRoomEvents([handback,copied])[0].conversation,'ref');
assert.equal(mergedRoomEvents([handback,{...copied,task:'T2'}]).length,2);
// Acceptance: open work states drive polling; settled or unknown states do not.
for (const state of ['Queued', 'Claimed', 'Working', 'Ready for review']) assert.equal(roomOngoing({ state }), true, state);
for (const state of ['Accepted', 'Done', 'Failed', '']) assert.equal(roomOngoing({ state }), false, state);
assert.equal(roomShouldPoll({ canAssign: true, visible: true, sending: true, tasks: [] }), true, 'polls while submitting');
assert.equal(roomShouldPoll({ canAssign: true, visible: true, sending: false, tasks: [{ state: 'Queued' }] }), true, 'polls with open work');
assert.equal(roomShouldPoll({ canAssign: true, visible: true, sending: false, tasks: [{ state: 'Done' }] }), false, 'no invented progress');
assert.equal(roomShouldPoll({ canAssign: false, visible: true, sending: true, tasks: [{ state: 'Working' }] }), false, 'stops on revocation');
assert.equal(roomShouldPoll({ canAssign: true, visible: false, sending: false, tasks: [{ state: 'Working' }] }), false, 'hidden window does not poll');
// Acceptance: timestamps are human readable, raw values preserved.
const now = new Date(2026, 11, 27, 15, 0);
assert.doesNotMatch(roomTime(new Date(2026, 11, 27, 9, 5).toISOString(), now), /T|Z|2026/, 'same-day shows time only');
assert.match(roomTime(new Date(2026, 10, 3, 9, 5).toISOString(), now), /Nov/, 'older shows date');
assert.equal(roomTime('1', now), '1');
assert.equal(roomAvailable({ state: 'Unavailable' }), false);
assert.equal(roomAvailable({ state: 'enabled' }), true);
assert.equal(roomPickable({ id: 'T-1', state: 'Done' }), false);
assert.deepEqual(roomHandoffs([
  { id: 'h2', task: 'B', actor: 'lead', recipient: 'eng', body: '', at: '2' },
  { id: 'h1', task: 'A', actor: 'lead', recipient: 'eng', body: '', at: '1' },
  { id: 'h3', task: 'A', actor: 'eng', recipient: 'qa', body: '', at: '3' },
  { id: 'm', task: 'A', actor: 'eng', recipient: 'qa', body: 'real message', at: '4' },
]).map((group) => [group.task, group.items.map((item) => item.id)]), [['A', ['h1', 'h3']], ['B', ['h2']]], 'handoffs grouped by ticket');
assert.equal(roomCanAssign([{ kind: 'capability', id: 'assignment', state: 'enabled' }]), true);
assert.equal(roomCanAssign([{ kind: 'capability', id: 'assignment', state: 'disabled' }]), false);
assert.equal(roomCanAssign([{ kind: 'event', id: 'assignment', state: 'enabled' }]), false);
assert.equal(roomOngoing({ state: 'Working' }), true);
assert.equal(roomOngoing({ state: 'Done' }), false);
assert.equal(roomOngoing(undefined), false);
assert.deepEqual(roomMention('hi @en'), { query: 'en', start: 3 });
assert.equal(roomMention('mail a@b'), undefined);
const host = document.getElementById('root')!;
const text = () => host.textContent!.replace(/\s+/g, ' ');
const tab = async (name: string) => act(async () => ([...host.querySelectorAll('[role=tab]')].find((b: any) => b.textContent === name) as HTMLElement).click());
const props = (node: any) => node[Object.keys(node).find((key) => key.startsWith('__reactProps'))!];
const type = async (value: string) => act(async () => props(host.querySelector('textarea'))!.onChange({ target: { value } }));
const blank = { name: '', role: '', manager: '', avatar: '', state: '', task: '', actor: '', recipient: '', phase: '', body: '', at: '', conversation: '' };
const cap = { ...blank, kind: 'capability', id: 'assignment', state: 'enabled' };
const base = [
  { ...blank, kind: 'member', id: 'lead', name: 'Lead', role: 'Coordinator' },
  { ...blank, kind: 'member', id: 'eng', name: 'Engineer', role: 'Engineering', manager: 'lead' },
  { ...blank, kind: 'task', id: 'TASK-1', name: 'Reply to vendor', state: 'Working', actor: 'eng' },
];
const opened: string[] = [];
const view = (workspace = 'w1') => <WorkspaceRoom workspace={workspace} board={<div>Existing board</div>} openTask={(t) => opened.push(t)} />;
const root = createRoot(host);

await act(async () => root.render(view()));
await act(async () => replies.shift()!.resolve({ site_id: 's', rows: base }));
await tab('Task activity');
assert.equal(host.querySelector('.room-composer'), null, 'no composer without capability');
window.dispatchEvent(new window.Event('focus'));
await act(async () => replies.shift()!.resolve({ site_id: 's', rows: [...base, cap] }));
assert.ok(host.querySelector('.room-composer'), 'composer appears with capability');
assert.match(text(), /Untagged asks go to the lead/);
assert.deepEqual([...host.querySelectorAll('select option')].map((o: any) => o.value), ['', 'TASK-1']);

await type('Check this @en');
const options = [...host.querySelectorAll('.room-mentions [role=option]')] as HTMLElement[];
assert.equal(options.length, 1);
await act(async () => options[0].click());
assert.match(text(), /To @Engineer/);
await act(async () => props(host.querySelector('select')).onChange({ target: { value: 'TASK-1' } }));
await act(async () => props(host.querySelector('form')).onSubmit({ preventDefault() {} }));
const direct = replies.shift()!;
assert.equal(direct.op, 'project_direct');
assert.equal(direct.args.workspace, 'w1');
assert.equal(direct.args.task, 'TASK-1');
assert.equal(direct.args.body, 'Check this');
assert.equal(direct.args.recipient, 'eng');
assert.match(direct.args.request_id, /^[0-9a-f-]{36}$/);
await act(async () => direct.resolve({ site_id: 's', rows: [{ ...blank, kind: 'task', id: 'TASK-1', name: 'Reply to vendor', state: 'Accepted', actor: 'eng' }] }));
const refresh = replies.shift()!;
assert.equal(refresh.op, 'project_room', 'refreshes immediately after submit');
assert.match(host.querySelector('.room-ticket')!.textContent!, /Accepted|Working/);
await act(async () => refresh.resolve({ site_id: 's', rows: [...base, cap, { ...blank, kind: 'event', id: 'e1', task: 'TASK-1', actor: 'eng', phase: 'Running', body: 'On it', at: '1' }] }));
assert.match(host.querySelector('.room-ticket')!.textContent!, /Working.*On it/, 'ticket reads live backend rows');

await type('Another');
await act(async () => props(host.querySelector('form')).onSubmit({ preventDefault() {} }));
const stale = replies.shift()!;
assert.equal(stale.args.recipient, undefined, 'untagged asks omit recipient');
await act(async () => root.render(view('w2')));
const w2 = replies.shift()!;
assert.deepEqual(w2.args, { workspace: 'w2' });
await act(async () => stale.resolve({ site_id: 's', rows: [{ ...blank, kind: 'task', id: 'OLD', state: 'Accepted' }] }));
await act(async () => w2.resolve({ site_id: 's', rows: [...base, cap] }));
await tab('Task activity');
assert.equal(host.querySelector('.room-ticket'), null, 'stale reply from previous workspace is ignored');
assert.equal((host.querySelector('textarea') as any).value, '', 'pending cleared on switch');
window.dispatchEvent(new window.Event('focus'));
await act(async () => replies.shift()!.resolve({ revoked: true }));
assert.equal(host.querySelector('.room-composer'), null, 'revoked hides composer');
await tab('Board');
assert.match(text(), /Existing board/);
await act(async () => root.unmount());

// Acceptance: mandatory ticket picker, focused ticket, stable retry id, handoffs, profiles, availability, polling.
const host2 = document.createElement('div');
document.body.appendChild(host2);
const root2 = createRoot(host2);
const q = (sel: string) => host2.querySelector(sel) as any;
const say = async (value: string) => act(async () => props(q('textarea')).onChange({ target: { value } }));
const submit = async () => act(async () => props(q('form')).onSubmit({ preventDefault() {} }));
const team = [
  { ...blank, kind: 'member', id: 'lead', name: 'Lead', state: 'Enabled' },
  { ...blank, kind: 'member', id: 'eng', name: 'Engineer', manager: 'lead', state: 'enabled' },
  { ...blank, kind: 'member', id: 'qa', name: 'Quality', manager: 'lead', state: 'Unavailable' },
  { ...blank, kind: 'task', id: 'T-1', name: 'First', state: 'Done' },
  { ...blank, kind: 'task', id: 'T-2', name: 'Second', state: 'Accepted' },
  { ...blank, kind: 'task', id: 'T-3', name: 'Third', state: 'Accepted' },
  { ...blank, kind: 'event', id: 'h1', task: 'T-2', actor: 'lead', recipient: 'eng', phase: 'Assigned', at: '2026-12-27T09:05:00Z' },
  { ...blank, kind: 'event', id: 'm1', task: 'T-2', actor: 'eng', body: 'Looking now', at: '2026-12-27T09:06:00Z' },
  cap,
];
const room = (focusedTask?: string) => <WorkspaceRoom workspace="w3" board={<div>Board</div>} openTask={() => {}} focusedTask={focusedTask} />;
await act(async () => root2.render(room()));
await act(async () => replies.shift()!.resolve({ site_id: 's', rows: team }));
await act(async () => ([...host2.querySelectorAll('[role=tab]')].find((b: any) => b.textContent === 'Task activity') as HTMLElement).click());
assert.deepEqual([...host2.querySelectorAll('select option')].map((o: any) => o.value), ['', 'T-2', 'T-3'], 'settled tickets not offered');
assert.equal(q('select').value, '', 'no auto-pick with several tickets');
await say('Please check');
assert.equal(q('button[type=submit]').disabled, true, 'send disabled without ticket');
await submit();
assert.equal(replies.length, 0, 'empty ticket selection is refused');
assert.match(q('[role=alert]').textContent, /Choose a ticket/);
await act(async () => root2.render(room('T-3')));
assert.equal(q('select').value, 'T-3', 'focused ticket is selected');
assert.equal(intervals.size, 0, 'no polling without open work');

const handoff = host2.querySelector('.room-handoffs [data-task="T-2"]')!;
assert.match(handoff.textContent!.replace(/\s+/g, ' '), /Second.*Lead.*@Engineer.*Assigned/, 'handoff grouped under ticket with @recipient');
const when = handoff.querySelector('time')!;
assert.equal(when.getAttribute('datetime') ?? when.getAttribute('dateTime'), '2026-12-27T09:05:00Z');
assert.doesNotMatch(handoff.querySelector('time')!.textContent!, /2026-12-27T/, 'readable timestamp');
assert.equal(host2.querySelectorAll('.room-thread .room-bubble').length, 1, 'handoff not duplicated as message');

await say('Ping @');
const opts = [...host2.querySelectorAll('.room-mentions [role=option]')] as any[];
const qa = opts.find((o) => o.textContent.includes('Quality'));
assert.equal(qa.disabled, true, 'unavailable agent disabled');
await act(async () => qa.click());
assert.doesNotMatch(host2.textContent!, /To @Quality/);
await act(async () => opts.find((o) => o.textContent.includes('Engineer')).click());
assert.match(host2.textContent!, /To @Engineer/);

await say('Ping please');
await submit();
assert.equal(intervals.size, 1, 'polls while submitting');
const first = replies.shift()!;
assert.equal(first.args.task, 'T-3');
await act(async () => first.reject(new Error('offline')));
replies.shift()!.resolve({ site_id: 's', rows: team });
await act(async () => {});
assert.equal(q('button[type=submit]').textContent, 'Retry');
await submit();
const second = replies.shift()!;
assert.equal(second.args.request_id, first.args.request_id, 'retry keeps request_id');
await act(async () => second.resolve({ site_id: 's', rows: [{ ...blank, kind: 'task', id: 'T-3', state: 'Queued' }] }));
const working = team.map((row) => row.id === 'T-3' ? { ...row, state: 'Working' } : row);
await act(async () => replies.shift()!.resolve({ site_id: 's', rows: working }));
assert.equal(intervals.size, 1, 'polls with open work');
assert.match(q('.room-ticket').textContent, /Working/);
await say('Ping please');
await submit();
const third = replies.shift()!;
assert.notEqual(third.args.request_id, first.args.request_id, 'new submission gets new request_id');
await act(async () => third.resolve({ site_id: 's', rows: [] }));
await act(async () => replies.shift()!.resolve({ site_id: 's', rows: working }));
[...tickers.values()][0]();
assert.equal(replies.at(-1)!.op, 'project_room', 'interval refreshes room');
await act(async () => replies.shift()!.resolve({ revoked: true }));
assert.equal(intervals.size, 0, 'polling stops on revocation');
window.dispatchEvent(new window.Event('focus'));
await act(async () => replies.shift()!.resolve({ site_id: 's', rows: team }));
await act(async () => ([...host2.querySelectorAll('[role=tab]')].find((b: any) => b.textContent === 'Task activity') as HTMLElement).click());

await say('What did you find?');
await act(async () => q('.room-at button').click());
assert.equal(q('[role=tab][aria-selected=true]').textContent,'Task activity');
assert.equal(q('select').value,'T-2');
assert.equal(q('textarea').value,'What did you find?');
assert.match(q('.room-recipient').textContent,/Engineer/);
window.dispatchEvent(new window.Event('focus'));
await act(async () => replies.shift()!.resolve({site_id:'s',rows:team.map(row=>row.id==='eng'?{...row,state:'disabled'}:row)}));
assert.equal(q('button[type=submit]').disabled,true,'unavailable recipient must never redirect to the lead');
await submit();
assert.equal(replies.length,0);
await act(async () => (host2.querySelector('[aria-label="View profile of Engineer"]') as HTMLElement).click());
assert.equal(q('[role=tab][aria-selected=true]').textContent, 'Team', 'profile opens team view');
assert.equal(q('[data-member="eng"]').getAttribute('aria-current'), 'true');
assert.doesNotMatch(q('.room-tree').textContent, /Enabled|enabled/, 'redundant Enabled hidden');
assert.match(q('.room-tree').textContent, /Unavailable/);
await act(async () => root2.unmount());
assert.equal(intervals.size, 0, 'unmount clears the polling timer');
console.log('workspace room direct DOM ok');
// React scheduler retains a MessagePort in Node. This file runs in its own subprocess.
process.exit(0);
