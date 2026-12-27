import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { ProjectTaskView, ProjectWorkState, RunControlResult } from '../../agent-app/src/shared/domains/projects-protocol.ts';
import { cluster, skip, workspace } from './worker-harness.ts';

// Cancelling and restarting ONE hosted ticket: the same fencing as a project-wide cancel (13-1410B), limited to that ticket, with the
// project left running. A real temporary PostgreSQL cluster, the real RPC dispatch and the real worker gateway.

const uuid = () => randomUUID();
const usage = (costUsd: number) => ({ provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd, durationMs: 1500, synthetic: true });
type Claimed = { phase: string; leaseId: string; revision: number; task: { id: string } };
const handlers = { 'project.team.settings': () => ({ monthlyBudgetUsd: null }) };
const refused = async (promise: Promise<unknown>, status = 403) => assert.rejects(promise, (e: any) => e?.status === status, `expected a ${status} refusal`);

async function setup(t: Parameters<typeof workspace>[0]) {
  const w = await workspace(t, cluster(t), 'postgres', handlers);
  const projectId = await w.project('Quarterly close');
  const { token, worker } = await w.createWorker('finance-runner-1', [projectId], { maxActive: 1, synthetic: true });
  const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
  const add = (title: string, dependencies: string[] = []) => w.call('project.tasks.add', { projectId, title, acceptance: '', dependencies, owner: { kind: 'user', id: worker.serviceUserId }, requestId: uuid() }, w.adminSession) as Promise<ProjectTaskView>;
  const claim = async () => (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed;
  const accept = async (lease: Claimed) => assert.equal((await call('worker.ack', { id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid() })).status, 200);
  const work = () => w.call('project.work', { projectId, activityLimit: 200 }, w.adminSession) as Promise<ProjectWorkState>;
  const lines = async () => (await work()).activity.items.map(a => a.summary);
  const state = async (id: string) => (await work()).tasks.items.find(x => x.id === id)!;
  const one = (command: 'cancel' | 'restart', taskId: string, who = w.adminSession, requestId = uuid()) =>
    w.call(`project.tasks.${command}`, { projectId, taskId, requestId }, who) as Promise<RunControlResult>;
  return { w, projectId, token, worker, call, add, claim, accept, work, lines, state, one };
}

// Spec: MUS-SPEC-13-1430A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1430a)
test('Cancelling one ticket stops only that ticket: the project keeps running, the others are untouched, its dependants stay waiting and one line says who did it', async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const first = await s.add('Collect bank statements'), dependant = await s.add('Reconcile the bank account', [first.id]), other = await s.add('Export general ledger');
  const r = await s.one('cancel', first.id);
  assert.deepEqual({ ...r }, { state: 'running', changed: true, cancelled: 1, inFlight: 0, restarted: 0, taskId: first.id });
  const work = await s.work();
  assert.equal(work.capacity!.runPaused, false, 'the project keeps running');
  assert.equal(work.tasks.items.find(x => x.id === first.id)!.state, 'cancelled');
  assert.equal(work.tasks.items.find(x => x.id === other.id)!.state, 'todo', 'other tickets are untouched');
  const dep = work.tasks.items.find(x => x.id === dependant.id)!;
  assert.notEqual(dep.state, 'cancelled');
  assert.equal(dep.ready, false, 'a ticket waiting on the cancelled one stays waiting');
  const lines = (await s.lines()).filter(l => /Collect bank statements|Cancelled by/.test(l) && !/^Created/.test(l));
  assert.deepEqual(lines, ['Cancelled by admin: Collect bank statements'], 'exactly one line, naming who and which ticket');
  const audit = (await s.w.call('server.audit.list', { limit: 100 }, s.w.adminSession) as { action: string; target: string; detail?: Record<string, unknown> }[]).filter(e => e.action === 'project.work.cancel');
  assert.equal(audit.length, 1);
  assert.equal(audit[0]!.detail?.taskId, first.id, 'the audit entry names the ticket');
});

// Spec: MUS-SPEC-13-1430B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1430b)
test('Cancelling one ticket a worker is running fences its lease: late heartbeats, costs and results are refused, nothing is charged and the slot is freed', async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const held = await s.add('Collect bank statements'), waiting = await s.add('Export general ledger');
  const lease = await s.claim();
  assert.equal(lease.task.id, held.id);
  await s.accept(lease);
  const costRows = async () => (await s.w.db.query('SELECT count(*)::int AS n FROM hosted_task_usage WHERE task_id=$1', [held.id])).rows[0].n as number;
  const before = await costRows();
  const r = await s.one('cancel', held.id);
  assert.deepEqual({ ...r }, { state: 'running', changed: true, cancelled: 1, inFlight: 1, restarted: 0, taskId: held.id });
  assert.equal((await s.work()).capacity!.running.length, 0, 'no slot stays taken by the fenced lease');
  const key = { id: held.id, revision: lease.revision, leaseId: lease.leaseId };
  assert.equal((await s.call('worker.heartbeat', { ...key, requestId: uuid() })).status, 409, 'a late heartbeat is refused');
  assert.equal((await s.call('worker.usage', { ...key, requestId: uuid(), usage: usage(0.5) })).status, 409, 'a late cost report is refused');
  assert.equal((await s.call('worker.complete', { ...key, requestId: uuid(), entries: ['Update: 46 of 50 received.'], usage: usage(0.5) })).status, 409, 'a late result is refused');
  assert.equal(await costRows(), before, 'nothing was charged after the cancel');
  assert.ok((await s.lines()).includes('Cancelled by admin: Collect bank statements, while a worker was running it; anything it sends now is refused'), JSON.stringify(await s.lines()));
  assert.equal((await s.state(waiting.id)).state, 'todo');
  const next = await s.claim();
  assert.equal(next.task.id, waiting.id, 'the freed slot goes to the next ticket');
});

// Spec: MUS-SPEC-13-1430C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1430c)
test('Restarting one cancelled ticket puts it back on the board for a worker; restarting a ticket that is not cancelled, or cancelling one that is not open, is refused', async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const done = await s.add('Collect bank statements');
  const lease = await s.claim();
  await s.accept(lease);
  assert.equal((await s.call('worker.complete', { id: done.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid(), entries: ['Update: 46 of 50 received.'], usage: usage(0.1) })).status, 200);
  const cancelled = await s.add('Export general ledger'), open = await s.add('Post accruals');
  await s.one('cancel', cancelled.id);
  await refused(s.one('restart', open.id), 409);
  await refused(s.one('cancel', done.id), 409);
  assert.equal((await s.state(done.id)).state, 'review', 'a ticket waiting for review is left alone');
  const r = await s.one('restart', cancelled.id);
  assert.deepEqual({ ...r }, { state: 'running', changed: true, cancelled: 0, inFlight: 0, restarted: 1, taskId: cancelled.id });
  assert.equal((await s.state(cancelled.id)).state, 'todo');
  assert.ok((await s.lines()).includes('Restarted by admin: Export general ledger is back on the board'), JSON.stringify(await s.lines()));
  const next = await s.claim();
  assert.equal(next.phase, 'claimed');
  assert.ok([cancelled.id, open.id].includes(next.task.id));
});

// Spec: MUS-SPEC-13-1430D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1430d)
test("Only the project owner or an administrator may cancel or restart one ticket, from a person's session, and the same request id twice changes nothing", async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const { w } = s;
  const ticket = await s.add('Collect bank statements');
  const editor = await w.person('erin', 'member'), viewer = await w.person('vic', 'viewer'), lead = await w.person('lena', 'member'); await w.person('sam', 'member');
  await w.grant(s.projectId, editor, 'editor');
  await w.grant(s.projectId, viewer, 'viewer');
  await w.store.setProjectAccess({ projectId: s.projectId, userId: lead.id, role: 'owner', memberId: null, createdAt: '', grantedBy: w.admin.id });
  for (const who of ['erin', 'vic', 'sam']) for (const command of ['cancel', 'restart'] as const) await refused(s.one(command, ticket.id, await w.session(who)));
  const r = await s.call('project.tasks.cancel', { taskId: ticket.id, requestId: uuid() });
  assert.notEqual(r.status, 200, 'a worker credential cannot do it');
  assert.equal((await s.state(ticket.id)).state, 'todo', 'nothing changed');

  const lena = await w.session('lena'), requestId = uuid();
  assert.equal((await s.one('cancel', ticket.id, lena, requestId)).changed, true, 'a project owner (not an administrator) may');
  const again = await s.one('cancel', ticket.id, lena, requestId);
  assert.equal(again.changed, false, 'the same request id changes nothing');
  assert.equal((await s.lines()).filter(l => l.startsWith('Cancelled by')).length, 1, 'and writes no second line');
  await refused(s.one('restart', ticket.id, lena, requestId), 409);
  await refused(w.call('project.tasks.pause', { projectId: s.projectId, taskId: ticket.id, requestId: uuid() }, w.adminSession), 400);
});
