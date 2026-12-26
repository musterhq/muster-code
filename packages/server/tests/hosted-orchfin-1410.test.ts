import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { ProjectTaskView, ProjectWorkState, RunControlResult } from '../../agent-app/src/shared/domains/projects-protocol.ts';
import { cluster, skip, workspace } from './worker-harness.ts';

// Who gets a ticket nobody named, what cancelling does to a ticket a worker holds, and what a lost worker's receipt says.
// A real temporary PostgreSQL cluster, the real RPC dispatch and the real worker gateway; leases are aged with SQL.

const uuid = () => randomUUID();
const usage = (costUsd: number) => ({ provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd, durationMs: 1500, synthetic: true });
type Claimed = { phase: string; leaseId: string; revision: number; task: { id: string } };
const handlers = { 'project.team.settings': () => ({ monthlyBudgetUsd: null }) };

async function setup(t: Parameters<typeof workspace>[0]) {
  const w = await workspace(t, cluster(t), 'postgres', handlers);
  const projectId = await w.project('Quarterly close');
  const { token, worker } = await w.createWorker('finance-runner-1', [projectId], { maxActive: 1, synthetic: true });
  const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
  const add = (title: string) => w.add(projectId, w.adminSession, title, { id: worker.serviceUserId });
  const claim = async () => (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed;
  const accept = async (lease: Claimed) => assert.equal((await call('worker.ack', { id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid() })).status, 200);
  const work = () => w.call('project.work', { projectId, activityLimit: 200 }, w.adminSession) as Promise<ProjectWorkState>;
  const lines = async () => (await work()).activity.items.map(a => a.summary);
  return { w, projectId, token, worker, call, add, claim, accept, work, lines };
}

// Spec: MUS-SPEC-13-1410A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1410a)
test("An unassigned ticket goes to the project's highest eligible lead, and to the person who added it when there is none", async t => {
  if (skip(t)) return;
  const { w, projectId, worker } = await setup(t);
  const editor = await w.person('erin', 'member');
  await w.grant(projectId, editor, 'editor');
  const erin = await w.session('erin');
  const untagged = (title: string) => w.call('project.tasks.add', { projectId, title, acceptance: '', dependencies: [], requestId: uuid() }, erin) as Promise<ProjectTaskView>;

  const first = await untagged('Reconcile the bank account');
  assert.deepEqual(first.owner, { kind: 'user', id: w.admin.id }, 'the project lead (the administrator who made it) gets it, not the editor who typed it');
  const named = await w.add(projectId, erin, 'Post accruals', { id: worker.serviceUserId });
  assert.equal(named.owner.id, worker.serviceUserId, 'a named owner is kept');
  const split = await w.call('project.tasks.fanOut', { projectId, requestId: uuid(), title: 'Close March', parts: [{ title: 'Count the desks' }], review: { title: 'Check the count' } }, erin) as { tickets: ProjectTaskView[] };
  assert.ok(split.tickets.every(x => x.owner.id === w.admin.id), JSON.stringify(split.tickets.map(x => x.owner)));

  // Two leads: the earlier one may not write (an org viewer), so the next one gets the work.
  const viewer = await w.person('vic', 'viewer'), lead = await w.person('lee', 'member');
  await w.db.query("DELETE FROM project_access WHERE project_id=$1 AND role='owner'", [projectId]);
  await w.db.query("INSERT INTO project_access(project_id,user_id,role,granted_by,created_at) VALUES ($1,$2,'owner',$4,'2020-01-01T00:00:00.000Z'),($1,$3,'owner',$4,'2021-01-01T00:00:00.000Z')", [projectId, viewer.id, lead.id, w.admin.id]);
  assert.equal((await untagged('Match the invoices')).owner.id, lead.id, 'a lead who may not write is skipped');

  await w.db.query("DELETE FROM project_access WHERE project_id=$1 AND role='owner'", [projectId]);
  assert.equal((await untagged('Chase the supplier')).owner.id, editor.id, 'no eligible lead (a project moved from a desktop has none): the person who added it keeps it');
});

// Spec: MUS-SPEC-13-1410B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1410b)
test('Cancelling stops a ticket a worker holds too: its lease is fenced, late heartbeats, costs and results are refused and cost nothing', async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const held = await s.add('Collect bank statements'), waiting = await s.add('Export general ledger');
  const lease = await s.claim();
  assert.equal(lease.task.id, held.id);
  await s.accept(lease);
  const costRows = async () => (await s.w.db.query('SELECT count(*)::int AS n FROM hosted_task_usage WHERE task_id=$1', [held.id])).rows[0].n as number;
  const before = await costRows();

  const cancelled = await s.w.call('project.tasks.cancel', { projectId: s.projectId, requestId: uuid() }, s.w.adminSession) as RunControlResult;
  assert.deepEqual({ ...cancelled }, { state: 'paused', changed: true, cancelled: 2, inFlight: 1, restarted: 0 });
  const tasks = (await s.work()).tasks.items;
  assert.equal(tasks.find(x => x.id === held.id)!.state, 'cancelled', 'the held ticket stops too');
  assert.equal(tasks.find(x => x.id === waiting.id)!.state, 'cancelled');
  assert.equal((await s.work()).capacity!.running.length, 0, 'no slot stays taken by the fenced lease');

  const key = { id: held.id, revision: lease.revision, leaseId: lease.leaseId };
  assert.equal((await s.call('worker.heartbeat', { ...key, requestId: uuid() })).status, 409, 'a late heartbeat is refused');
  assert.equal((await s.call('worker.usage', { ...key, requestId: uuid(), usage: usage(0.5) })).status, 409, 'a late cost report is refused');
  assert.equal((await s.call('worker.complete', { ...key, requestId: uuid(), entries: ['Update: 46 of 50 received.'], usage: usage(0.5) })).status, 409, 'a late result is refused');
  assert.equal(await costRows(), before, 'nothing was charged after the cancel');
  const lines = await s.lines();
  assert.ok(lines.includes('Cancelled by admin: 2 open tickets stopped, 1 of them while a worker was running it; anything it sends now is refused'), JSON.stringify(lines));

  const restarted = await s.w.call('project.tasks.restart', { projectId: s.projectId, requestId: uuid() }, s.w.adminSession) as RunControlResult;
  assert.equal(restarted.restarted, 2);
  const again = await s.claim();
  assert.equal(again.phase, 'claimed', 'after a restart a fresh claim works');
  assert.notEqual(again.leaseId, lease.leaseId);
});

// Spec: MUS-SPEC-13-1410C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1410c)
test('A lease that ran out reads "Worker lost, lease expired, completed work kept" in the activity and on the board', async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const ticket = await s.add('Post accruals');
  const lease = await s.claim();
  await s.accept(lease);
  await s.w.db.query("UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1", [ticket.id]);
  const lines = await s.lines();
  assert.ok(lines.some(l => /^Worker lost, lease expired, completed work kept: finance-runner-1 stopped reporting; it is retried automatically up to 3 attempts, then it needs a person: Post accruals$/.test(l)), JSON.stringify(lines));
});
