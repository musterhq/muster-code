import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { ProjectWorkState } from '../../agent-app/src/shared/domains/projects-protocol.ts';
import { skip, workspace, type Workspace } from './worker-harness.ts';

// What a project's board and chat need to say about hosted tickets: the worker slots in use against the limit, who is working,
// and the receipts of what already happened as ordinary activity lines. A real temporary PostgreSQL cluster and the real dispatch
// code; leases are aged with SQL, never by waiting. Everything is read from the same tables the lease protocol writes.

const uuid = () => randomUUID();
const usage = (costUsd: number) => ({ provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd, durationMs: 1500, synthetic: true });
type Claimed = { phase: string; leaseId: string; revision: number; task: { id: string } };

async function setup(w: Workspace, maxActive = 2) {
  const projectId = await w.project('Quarterly close');
  const { token, worker } = await w.createWorker('finance-runner-1', [projectId], { maxActive, synthetic: true });
  const owner = { id: worker.serviceUserId };
  const add = (title: string, dependencies: string[] = []) => w.add(projectId, w.adminSession, title, owner, dependencies);
  const claim = async () => (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed;
  const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
  const accept = async (lease: Claimed) => { const r = await call('worker.ack', { id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid() }); assert.equal(r.status, 200); };
  const finish = async (lease: Claimed, costUsd?: number) => {
    const r = await call('worker.complete', { id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid(),
      entries: ['Update: bank statement BS-12 lists 46 receipts. 4 outstanding (46 of 50).'], ...(costUsd === undefined ? {} : { usage: usage(costUsd) }) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  const work = () => w.call('project.work', { projectId, activityLimit: 100 }, w.adminSession) as Promise<ProjectWorkState & { capacity?: any }>;
  const lines = async () => (await work()).activity.items.map(a => a.summary);
  const expire = (id: string) => w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1`, [id]);
  return { projectId, token, worker, add, claim, accept, finish, work, lines, expire };
}

// Spec: MUS-SPEC-13-1254A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1254a)
test('Project work reports worker slots: the limit, what is in use, who holds it, what waits and which worker went silent', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const s = await setup(w, 2);
  // Other workers on the same project that must not count: one paused, one revoked, one past its expiry.
  const paused = await w.createWorker('paused-runner', [s.projectId], { maxActive: 4 });
  await w.call('server.workers.pause', { id: paused.worker.id }, w.adminSession);
  const revoked = await w.createWorker('revoked-runner', [s.projectId], { maxActive: 5 });
  await w.call('server.workers.revoke', { id: revoked.worker.id }, w.adminSession);
  const old = await w.createWorker('old-runner', [s.projectId], { maxActive: 8 });
  await w.db.query(`UPDATE hosted_workers SET expires_at=clock_timestamp()-interval '1 day' WHERE id=$1`, [old.worker.id]);

  const first = await s.add('Collect bank statements'), second = await s.add('Export general ledger'), third = await s.add('Post accruals');
  await s.add('Review accrual variances', [third.id]);

  let capacity = (await s.work()).capacity;
  assert.ok(capacity, 'a hosted project reports its capacity');
  assert.equal(capacity.inUse, 0);
  assert.deepEqual(capacity.cost, { usd: 0, synthetic: false });
  assert.equal(capacity.workerSlots, 2, 'only the live worker\'s own slots count: paused, revoked and expired workers do not');
  assert.equal(capacity.limit, 2);
  assert.deepEqual(capacity.workers.map((x: any) => [x.name, x.paused]).sort(), [['finance-runner-1', false], ['paused-runner', true]]);
  assert.equal(capacity.workers.find((x: any) => x.name === 'finance-runner-1').serviceUserId, s.worker.serviceUserId, 'the worker is matched to the tickets it owns');
  assert.equal(capacity.waiting, 3, 'three tickets are ready and no worker holds them; the one that depends on another is not counted');
  assert.equal(capacity.waitingFor, 'worker', 'with free slots they simply wait to be claimed');

  const a = await s.claim(), b = await s.claim();
  await s.accept(a);
  capacity = (await s.work()).capacity;
  assert.equal(capacity.inUse, 2);
  assert.equal(capacity.waiting, 1);
  assert.equal(capacity.waitingFor, 'capacity', 'every slot is taken, so the ready ticket waits for capacity');
  const running = new Map<string, any>(capacity.running.map((r: any) => [r.taskId, r]));
  assert.equal(running.get(a.task.id).worker, 'finance-runner-1');
  assert.equal(running.get(a.task.id).accepted, true);
  assert.equal(running.get(b.task.id).accepted, false, 'a claim the worker has not accepted yet is shown as claimed, not working');
  assert.equal(typeof running.get(a.task.id).title, 'string');
  assert.ok(Date.parse(running.get(a.task.id).expiresAt) > Date.now());
  assert.deepEqual(capacity.lost, []);

  await s.expire(a.task.id);
  capacity = (await s.work()).capacity;
  assert.equal(capacity.inUse, 1, 'a lease that ran out holds no slot');
  assert.deepEqual(capacity.lost.map((x: any) => [x.taskId, x.worker]), [[a.task.id, 'finance-runner-1']], 'the accepted ticket whose worker went silent is reported, once');
  assert.equal(first.id === a.task.id || second.id === a.task.id || third.id === a.task.id, true);
});

// Spec: MUS-SPEC-13-1254B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1254b)
test('Receipts are ordinary activity lines in both the project work read and the activity query, and the two agree', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const s = await setup(w, 2);
  const one = await s.add('Reconcile bank accounts'), two = await s.add('Post accruals');
  const lease = await s.claim();
  assert.equal(lease.task.id, one.id);
  await s.accept(lease);
  await s.finish(lease, 0.042);
  const done = await w.task(s.projectId, one.id);
  assert.equal(done.state, 'review');
  await w.call('project.tasks.verify', { projectId: s.projectId, id: one.id, revision: done.revision, kind: 'review', notes: 'Checked against the statement.', requestId: uuid() }, w.adminSession);

  const lease2 = await s.claim();
  assert.equal(lease2.task.id, two.id);
  await s.accept(lease2);
  await s.finish(lease2, 0.5);
  const back = await w.task(s.projectId, two.id);
  await w.call('project.tasks.setState', { projectId: s.projectId, id: two.id, revision: back.revision, state: 'todo', reason: 'Show the variance per line.', requestId: uuid() }, w.adminSession);

  const lines = await s.lines();
  const has = (re: RegExp) => assert.ok(lines.some(l => re.test(l)), `${re} is in ${JSON.stringify(lines)}`);
  has(/^Created: Reconcile bank accounts$/);
  has(/^Completed by finance-runner-1: Reconcile bank accounts · cost \$0\.0420$/);
  has(/^Approved by admin \(independent reviewer\): Reconcile bank accounts$/);
  has(/^Completed by finance-runner-1: Post accruals · cost \$0\.5000$/);
  has(/^Sent back by admin: Post accruals · Show the variance per line\.$/);
  assert.equal(lines.filter(l => l.startsWith('Completed by finance-runner-1: Reconcile')).length, 1, 'completed once');
  assert.equal(lines.some(l => /^(Reconcile bank accounts|Post accruals)$/.test(l)), false, 'no bare ticket titles are left as activity lines');

  // The sent-back ticket is claimed again and accepted, then its worker is lost: the lease expiry is a line too, timed at the moment it ran out.
  const lost = await s.claim();
  assert.equal(lost.task.id, two.id);
  await s.accept(lost);
  await s.expire(two.id);
  const after = await s.lines();
  assert.ok(after.some(l => /^Worker lost, lease expired, completed work kept: finance-runner-1 stopped reporting; it is retried automatically up to 3 attempts, then it needs a person: Post accruals$/.test(l)), JSON.stringify(after));

  const query = (extra: object = {}) => (w.store as any).hostedTasks.run(s.projectId, w.adminSession, 'project.activity.query', { projectId: s.projectId, limit: 100, ...extra }) as Promise<{ items: { summary: string }[] }>;
  const capacity = (await s.work()).capacity;
  assert.ok(Math.abs(capacity.cost.usd - 0.542) < 1e-9, `project cost is the sum of what workers reported: ${capacity.cost.usd}`);
  assert.equal(capacity.cost.synthetic, true, 'spend from a test worker is labelled synthetic');
  const queried = await query();
  assert.deepEqual(queried.items.map(i => i.summary).sort(), after.slice().sort(), 'the activity page and the project read describe the same records');
  const runs = await query({ categories: ['runs'] });
  assert.ok(runs.items.some(i => /^Worker lost, lease expired, completed work kept:/.test(i.summary)) && runs.items.some(i => /^Completed by/.test(i.summary)), 'the runs category carries the receipts');
  assert.equal(runs.items.some(i => /^Created:/.test(i.summary)), false);
});
