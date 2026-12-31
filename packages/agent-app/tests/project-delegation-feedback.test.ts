import assert from 'node:assert/strict';
import {test} from 'node:test';
import {LocalWorkspace} from '../src/runtime/workspace-local.ts';
import {wave2,until} from './wave2-harness.ts';

const NOW = '2026-12-23T06:48:00.000Z';
const member = {id: 'm1', kind: 'agent', name: 'Engine parity lead', title: 'Technical audit lead', role: 'lead', revokedAt: null, pausedAt: null, pendingAt: null};

function task(over: Record<string, unknown>) {
  return {
    id: 't1', projectId: 'p1', title: 'Compare Redis and Valkey', acceptance: 'List three differences.', state: 'todo', priority: 2, seq: 1,
    owner: {kind: 'agent', id: 'm1'}, dependencies: [], evidence: [], attempts: [], createdAt: NOW, updatedAt: NOW, revision: 1, ready: true,
    verificationStale: false, waitingChatId: null, ...over,
  };
}

function workspace(t: Record<string, unknown>, scheduler: Record<string, unknown> = {autoDispatch: false, paused: false}, others: Record<string, unknown>[] = []) {
  const invoke = (async (command: string) => {
    if (command === 'project.list') return [{id: 'p1', name: 'Repro Project', archived: false, goal: ''}];
    if (command === 'project.work') return {tasks: {items: [t, ...others]}, decisions: {items: []}, activity: {items: []}, scheduler, dispatching: []};
    if (command === 'project.members.list') return {members: [member], settings: undefined};
    if (command === 'project.gov.summary') return {items: [], hidden: [], held: []};
    if (command === 'mailbox.list') return {messages: []};
    throw new Error(`unexpected ${command}`);
  }) as never;
  return new LocalWorkspace(invoke, () => ({repo: null, cwd: null}));
}

const notices = (detail: {comments: {author: {kind: string}; body: string}[]}) => detail.comments.filter(c => c.author.kind === 'system').map(c => c.body);

// Spec: MUS-SPEC-12-1260A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1260a)
test('an agent task that was created but never started says it is waiting for Start and that a message waits for the run', async () => {
  const detail = await workspace(task({})).detail('t1');
  const said = notices(detail).join('\n');
  assert.match(said, /not started/i);
  assert.match(said, /Delegate/);
  assert.match(said, /auto-dispatch/i);
  assert.doesNotMatch((detail.composerNote ?? ''), /^Delivered into the task run/);
  assert.match((detail.composerNote ?? ''), /no run yet/i);
});

// Spec: MUS-SPEC-12-1260B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1260b)
test('an agent task whose run could not start shows why in its thread and what to change', async () => {
  const error = 'Hybrow OmniRoute rejected the request (403). Provider response: unexpected status 403 Forbidden: Model "codex/gpt-5.6-terra" is not allowed for this API key';
  const detail = await workspace(task({
    state: 'blocked', runError: error, updatedAt: '2026-12-23T06:48:39.000Z',
    attempts: [{id: 'a1', chatId: 'c1', runId: 'r1', trigger: 'user', startedAt: NOW, endedAt: '2026-12-23T06:48:38.000Z', status: 'failed', contextVersion: 1, error}],
  })).detail('t1');
  const said = notices(detail).join('\n');
  assert.match(said, /Engine parity lead/);
  assert.match(said, /not allowed for this API key/);
  assert.match(said, /Set a model that works for Engine parity lead/);
  assert.match(said, /Delegate/);
});

// Spec: MUS-SPEC-12-1260C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1260c)
test('a task that is running or auto-dispatched gets no "not started" notice and keeps the mailbox note', async () => {
  const running = await workspace(task({state: 'running', attempts: [{id: 'a1', chatId: 'c1', runId: 'r1', trigger: 'user', startedAt: NOW, endedAt: null, status: 'running', contextVersion: 1}]})).detail('t1');
  assert.deepEqual(notices(running), []);
  assert.match((running.composerNote ?? ''), /^Delivered into the task run/);
  const queued = await workspace(task({}), {autoDispatch: true, paused: false}).detail('t1');
  assert.match(notices(queued).join('\n'), /auto-dispatch/i);
  assert.doesNotMatch(notices(queued).join('\n'), /not started/i);
});

// Spec: MUS-SPEC-12-1260D (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1260d)
test('a lead whose model is rejected tells the group chat why and what to change, never just "check the run"', async t => {
  const h = await wave2(t), projectId = h.project.id;
  const lead = await h.member('Atlas lead');
  const {id: chatId} = await h.s.invoke('chat.create', {projectId, folderId: h.folder.id});
  h.sayWhen(/./, '', {fail: 'Hybrow OmniRoute (explicit models) rejected the request (403). Provider response: unexpected status 403 Forbidden: Model "codex/gpt-5.6-terra" is not allowed for this API key, url: http://127.0.0.1:1/responses, request id: abc-123'});
  await h.s.invoke('project.team.message', {projectId, chatId, requestId: 'no-model', text: 'Compare Redis and Valkey', memberIds: [lead.id]});
  const reply = await until(async () => (await h.s.invoke('chat.timeline', {id: chatId})).items.find(i => i.kind === 'assistant'), 'lead reply');
  const said = String((reply as {text?: string}).text ?? '');
  assert.match(said, /Atlas lead could not complete this request/);
  assert.match(said, /not allowed for this API key/);
  assert.doesNotMatch(said, /request id|127\.0\.0\.1/);
  assert.match(said, /Set a model that works for Atlas lead/);
  assert.doesNotMatch(said, /^I could not complete this request\. Open the run/);
});

// Spec: MUS-SPEC-12-1260E (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1260e)
test('a launched plan runs the specialist first, then the lead once the specialist is verified, and both finish with receipts', async t => {
  const h = await wave2(t), projectId = h.project.id;
  const lead = await h.member('Atlas lead'), spec = await h.member('Quill specialist', {reportsTo: lead.id});
  h.sayWhen(/Project task: Report on licensing/, 'Lead summary: licences differ.');
  h.sayWhen(/Project task: Check the sources/, 'Sources checked: two differences found.');
  const plan = await h.s.invoke('project.team.launch', {projectId, requestId: 'plan-1234', title: 'Report on licensing', leadId: lead.id, assignments: [{memberId: spec.id, title: 'Check the sources'}]});
  const childId = plan.children[0]!;
  await h.settled(childId, 'implemented', 'review');
  assert.equal((await h.task(plan.parent)).state, 'todo');
  const child = await h.task(childId);
  await h.s.invoke('project.tasks.verify', {projectId, id: childId, revision: child.revision, kind: 'manual', notes: 'Checked the sources'});
  await h.settled(plan.parent, 'implemented', 'review');
  assert.equal((await h.task(childId)).attempts.at(-1)?.status, 'completed');
  assert.equal((await h.task(plan.parent)).attempts.at(-1)?.status, 'completed');
  assert.match(h.calls.at(-1)!.prompt, /Checked the sources/);
});

// Spec: MUS-SPEC-12-1260F (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1260f)
test('a lead task that waits for its specialists names what it waits for instead of saying nobody started it', async () => {
  const detail = await workspace(task({ready: false, dependencies: ['t2'], title: 'Report on licensing'}), {autoDispatch: false, paused: false}, [task({id: 't2', seq: 2, title: 'Check the sources', state: 'implemented', parentId: 't1'})]).detail('t1');
  const said = notices(detail).join('\n');
  assert.match(said, /waiting for “Check the sources”/i);
  assert.match(said, /verified/i);
  assert.doesNotMatch(said, /not started/i);
});

// Spec: MUS-SPEC-12-1260G (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1260g)
test('every team-chat turn is told to answer in its final message, so a read-only plan-mode engine still replies and hands off', async t => {
  const h = await wave2(t), projectId = h.project.id;
  const lead = await h.member('Atlas lead'), spec = await h.member('Quill specialist', {reportsTo: lead.id});
  await h.s.invoke('project.agent.gov.set', {projectId, memberId: lead.id, capabilities: {canAssign: true}});
  h.sayWhen(/Project task: Atlas lead ·/, '@Quill specialist: Check the sources.');
  h.sayWhen(/Project task: Quill specialist ·/, 'Sources checked.');
  const {id: chatId} = await h.s.invoke('chat.create', {projectId, folderId: h.folder.id});
  await h.s.invoke('project.team.message', {projectId, chatId, requestId: 'reply-note', text: 'Compare licences', memberIds: [], toLead: true});
  await until(async () => (await h.s.invoke('chat.timeline', {id: chatId})).items.some(i => i.data?.groupStage === 'summary'), 'lead summary');
  assert.ok(h.calls.length >= 3);
  for (const call of h.calls) {
    assert.match(call.prompt, /final message/);
    assert.match(call.prompt, /Do not write a plan file/);
  }
  assert.ok(h.calls.some(c => c.prompt.includes('Project task: Quill specialist ·')), 'the specialist got a subtask');
  void spec;
});

const REFUSED = 'Hybrow OmniRoute (explicit models) rejected the request (403). Provider response: unexpected status 403 Forbidden: Model "codex/gpt-5.6-terra" is not allowed for this API key, url: http://127.0.0.1:1/responses, request id: abc-123';

// Spec: MUS-SPEC-12-1266A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1266a)
test('Assign & start with a model the provider refuses leaves the task failed and its thread says why and what to change', async t => {
  const h = await wave2(t), projectId = h.project.id;
  const agent = await h.member('Quill specialist');
  h.sayWhen(/Compare Redis and Valkey/, '', {fail: REFUSED});
  const created = await h.s.invoke('paperclip.task.create', {title: 'Compare Redis and Valkey', projectId, assigneeId: `member:${agent.id}`, priority: 'medium', start: true} as never) as {id: string; startError?: string};
  const local = await h.work(), task = local.tasks.items.find(i => i.title === 'Compare Redis and Valkey')!;
  await h.settled(task.id, 'failed', 'blocked');
  const detail = await new LocalWorkspace(((command: string, input?: unknown) => h.s.invoke(command as never, input as never)) as never, () => ({repo: null, cwd: null})).detail(created.id);
  const said = notices(detail).join('\n');
  assert.match(said, /Quill specialist could not finish this task/);
  assert.match(said, /not allowed for this API key/);
  assert.doesNotMatch(said, /request id|127\.0\.0\.1/);
  assert.match(said, /Set a model that works for Quill specialist/);
});

// Spec: MUS-SPEC-12-1266B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1266b)
test('Launch with a specialist whose model is refused fails that ticket with the reason and keeps the lead waiting on it', async t => {
  const h = await wave2(t), projectId = h.project.id;
  const lead = await h.member('Atlas lead'), spec = await h.member('Quill specialist', {reportsTo: lead.id});
  h.sayWhen(/Project task: Check the sources/, '', {fail: REFUSED});
  const plan = await h.s.invoke('project.team.launch', {projectId, requestId: 'plan-4321', title: 'Report on licensing', leadId: lead.id, assignments: [{memberId: spec.id, title: 'Check the sources'}]});
  const childId = plan.children[0]!;
  await h.settled(childId, 'failed', 'blocked');
  assert.equal((await h.task(plan.parent)).state, 'todo', 'the lead does not start on a failed specialist');
  const ws = new LocalWorkspace(((command: string, input?: unknown) => h.s.invoke(command as never, input as never)) as never, () => ({repo: null, cwd: null}));
  const detail = await ws.detail(childId), said = notices(detail).join('\n');
  assert.match(said, /Quill specialist could not finish this task/);
  assert.match(said, /not allowed for this API key/);
  assert.match(said, /Set a model that works for Quill specialist/);
  const lead2 = notices(await ws.detail(plan.parent)).join('\n');
  assert.match(lead2, /waiting for “Check the sources”/i);
});
