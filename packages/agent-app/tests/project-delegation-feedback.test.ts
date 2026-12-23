import assert from 'node:assert/strict';
import {test} from 'node:test';
import {LocalWorkspace} from '../src/runtime/workspace-local.ts';

const NOW = '2026-12-23T06:48:00.000Z';
const member = {id: 'm1', kind: 'agent', name: 'Engine parity lead', title: 'Technical audit lead', role: 'lead', revokedAt: null, pausedAt: null, pendingAt: null};

function task(over: Record<string, unknown>) {
  return {
    id: 't1', projectId: 'p1', title: 'Compare Redis and Valkey', acceptance: 'List three differences.', state: 'todo', priority: 2, seq: 1,
    owner: {kind: 'agent', id: 'm1'}, dependencies: [], evidence: [], attempts: [], createdAt: NOW, updatedAt: NOW, revision: 1, ready: true,
    verificationStale: false, waitingChatId: null, ...over,
  };
}

function workspace(t: Record<string, unknown>, scheduler: Record<string, unknown> = {autoDispatch: false, paused: false}) {
  const invoke = (async (command: string) => {
    if (command === 'project.list') return [{id: 'p1', name: 'Repro Project', archived: false, goal: ''}];
    if (command === 'project.work') return {tasks: {items: [t]}, decisions: {items: []}, activity: {items: []}, scheduler, dispatching: []};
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
