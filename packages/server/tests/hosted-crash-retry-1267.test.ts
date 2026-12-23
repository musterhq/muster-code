import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { CRASH_RUNS_MAX } from '../src/store/task-leases.ts';
import { skip, workspace, type Workspace } from './worker-harness.ts';

// A worker that crashes after accepting a ticket used to leave the ticket stuck "needs a person" with no retry at all. It is now handed to the same
// worker again, a bounded number of times with growing waits, and every retry is a line on the ticket's thread. The caps and the fencing are the
// ones a first claim already has.

const uuid = () => randomUUID();
type Claimed = { leaseId: string; revision: number; task: { id: string } };

async function fixture(t: Parameters<typeof skip>[0], extra: object = {}) {
  const w = await workspace(t);
  const projectId = await w.project('Retries');
  const { token, worker } = await w.createWorker('retry-runner', [projectId], { maxActive: 3, synthetic: true, ...extra });
  const owner = { id: worker.serviceUserId };
  const claim = async () => (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed & { phase: string; reason?: string };
  const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
  const held = (l: Claimed) => ({ id: l.task.id, revision: l.revision, leaseId: l.leaseId });
  const accept = async (l: Claimed) => assert.equal((await call('worker.ack', { ...held(l), requestId: uuid() })).status, 200);
  /** The worker crashed: its lease ran out `secondsAgo` seconds ago. */
  const crash = (id: string, secondsAgo: number) => w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()-($2::int*interval '1 second') WHERE task_id=$1`, [id, secondsAgo]);
  const thread = async () => ((await w.store.hostedTasks!.run(projectId, w.adminSession, 'project.activity.query', { projectId, limit: 100 })) as { items: { summary: string }[] }).items.map(i => i.summary);
  return { w, projectId, token, worker, owner, claim, call, held, accept, crash, thread };
}

// Spec: MUS-SPEC-13-1267A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1267a)
test('a run that stopped reporting is retried after a wait, on a new lease, and the old run is fenced out', async t => {
  if (skip(t)) return;
  const x = await fixture(t);
  const ticket = await x.w.add(x.projectId, x.w.adminSession, 'Nightly export', x.owner);
  const first = await x.claim() as Claimed; await x.accept(first);

  await x.crash(ticket.id, 1);
  assert.notEqual((await x.claim()).phase, 'claimed', 'right after the crash the worker waits');
  await x.crash(ticket.id, 31);
  const second = await x.claim() as Claimed & { phase: string };
  assert.equal(second.phase, 'claimed', 'after the wait the same ticket is handed out again');
  assert.equal(second.task.id, ticket.id);
  assert.notEqual(second.leaseId, first.leaseId, 'a new lease');

  const stale = await x.call('worker.complete', { ...x.held(first), requestId: uuid(), entries: ['Update: late result from the crashed run'] });
  assert.equal(stale.status, 409, 'the crashed run cannot finish the ticket');
  const staleUsage = await x.call('worker.usage', { ...x.held(first), requestId: uuid(), usage: { provider: 'fake', model: 'm', inputTokens: 1, outputTokens: 1, costUsd: 0.01, durationMs: 1, synthetic: true } });
  assert.equal(staleUsage.status, 409, 'nor report usage under the old lease');

  const lines = await x.thread();
  const retry = lines.filter(l => /Retried automatically/.test(l));
  assert.equal(retry.length, 1, 'the retry is a line on the ticket thread');
  assert.match(retry[0]!, new RegExp(`run 2 of ${CRASH_RUNS_MAX}.*retry-runner stopped reporting.*Nightly export`));
  const row = (await x.w.db.query('SELECT attempt, reason, previous_lease::text AS previous FROM hosted_task_retries')).rows[0];
  assert.deepEqual([row.attempt, row.previous], [2, first.leaseId]);
  assert.match(row.reason, /stopped reporting/);

  await x.accept(second);
  const done = await x.call('worker.complete', { ...x.held(second), requestId: uuid(), entries: ['Update: exported 12 files.'] });
  assert.equal(done.status, 200, JSON.stringify(done.body));
});

// Spec: MUS-SPEC-13-1267B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1267b)
test('retries are bounded: after the last run it waits for a person, and a person sending it back starts fresh', async t => {
  if (skip(t)) return;
  const x = await fixture(t);
  const ticket = await x.w.add(x.projectId, x.w.adminSession, 'Flaky import', x.owner);
  let lease = await x.claim() as Claimed; await x.accept(lease);
  for (let run = 2; run <= CRASH_RUNS_MAX; run++) {
    await x.crash(ticket.id, 1000);
    lease = await x.claim() as Claimed;
    assert.equal((lease as { phase?: string }).phase, 'claimed', `run ${run} is handed out`);
    await x.accept(lease);
  }
  await x.crash(ticket.id, 100_000);
  const last = await x.claim();
  assert.notEqual(last.phase, 'claimed', 'no run beyond the limit, however long it waited');
  assert.equal((await x.w.db.query('SELECT count(*)::int AS n FROM hosted_task_retries')).rows[0].n, CRASH_RUNS_MAX - 1);
  assert.equal((await x.thread()).filter(l => /Retried automatically/.test(l)).length, CRASH_RUNS_MAX - 1);

  // A person decides: sending it back makes a new revision and a fresh bound.
  const current = await x.w.task(x.projectId, ticket.id);
  await x.w.call('project.tasks.setState', { projectId: x.projectId, id: ticket.id, revision: current.revision, state: 'todo', reason: 'Fixed the input file.', requestId: uuid() }, x.w.adminSession);
  const fresh = await x.claim();
  assert.equal(fresh.phase, 'claimed', 'a person sending it back lets it run again');
  assert.equal((await x.w.db.query('SELECT count(*)::int AS n FROM hosted_task_retries')).rows[0].n, CRASH_RUNS_MAX - 1, 'that was a new run, not an automatic retry');
});

// Spec: MUS-SPEC-13-1267C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1267c)
test('a retry is never taken past the project board cap or the person cap, nor while the project or worker is paused', async t => {
  if (skip(t)) return;
  const x = await fixture(t);
  const other = await x.w.project('Second board');
  const both = await x.w.createWorker('two-boards', [x.projectId, other], { maxActive: 6, synthetic: true });
  const mine = (id: string) => ({ id });
  const own = mine(both.worker.serviceUserId);
  const claim = async () => (await x.w.worker(both.token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed & { phase: string; projectId: string };
  const act = async (l: Claimed & { projectId: string }, command: string, extra: object = {}) =>
    x.w.worker(both.token, command, { projectId: l.projectId, id: l.task.id, revision: l.revision, leaseId: l.leaseId, requestId: uuid(), ...extra });
  const retries = async () => (await x.w.db.query('SELECT count(*)::int AS n FROM hosted_task_retries')).rows[0].n as number;

  // Two tickets, one per board, whose workers crashed a moment ago (their wait has not passed).
  const ca = await x.w.add(x.projectId, x.w.adminSession, 'Crashed on A', own), cb = await x.w.add(other, x.w.adminSession, 'Crashed on B', own);
  for (let i = 0; i < 2; i++) { const l = await claim(); assert.equal((await act(l, 'worker.ack')).status, 200); }
  await x.w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second'`);

  // Board A fills with two other runs; B has one. That is three runs for one person.
  const b = await x.w.add(x.projectId, x.w.adminSession, 'Busy A1', own), c = await x.w.add(x.projectId, x.w.adminSession, 'Busy A2', own), d = await x.w.add(other, x.w.adminSession, 'Busy B1', own);
  const running = [await claim(), await claim(), await claim()];
  assert.deepEqual(running.map(l => l.task.id).sort(), [b.id, c.id, d.id].sort());
  await x.w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1000 seconds' WHERE task_id=ANY($1::uuid[])`, [[ca.id, cb.id]]);

  assert.notEqual((await claim()).phase, 'claimed', 'board A is full and the person is at their cap of three');
  assert.equal(await retries(), 0);

  // One of A's runs ends: A has room, but the person is still at three? No: two runs remain, so one retry fits, and only one.
  const doneC = running.find(l => l.task.id === c.id)!;
  assert.equal((await act(doneC, 'worker.ack')).status, 200);
  assert.equal((await act(doneC, 'worker.complete', { entries: ['Update: done.'] })).status, 200);
  const retried = await claim();
  assert.equal(retried.phase, 'claimed');
  assert.ok([ca.id, cb.id].includes(retried.task.id), 'one of the crashed tickets, now that there is room');
  assert.equal(await retries(), 1);
  assert.notEqual((await claim()).phase, 'claimed', 'the other still waits: the person is back at three');
  assert.equal(await retries(), 1);

  // A paused project and a paused worker do not retry either.
  await x.w.db.query(`UPDATE hosted_task_leases SET completed=true WHERE task_id=$1`, [doneC.task.id]);
  await x.w.store.hostedTasks!.setPaused(x.projectId, true); await x.w.store.hostedTasks!.setPaused(other, true);
  const paused = await x.w.db.query(`UPDATE hosted_task_leases SET completed=true WHERE lease_id<>$1 AND task_id<>ALL($2::uuid[]) RETURNING 1`, [retried.leaseId, [ca.id, cb.id]]);
  assert.ok(paused.rowCount! >= 1);
  assert.notEqual((await claim()).phase, 'claimed', 'a paused project does not retry');
  await x.w.store.hostedTasks!.setPaused(x.projectId, false); await x.w.store.hostedTasks!.setPaused(other, false);
  await x.w.db.query(`UPDATE hosted_workers SET status='paused' WHERE id=$1`, [both.worker.id]);
  const refused = await x.w.worker(both.token, 'worker.claimNext', { requestId: uuid() });
  assert.equal(refused.status, 409, 'a paused worker claims nothing, retries included');
  assert.equal(await retries(), 1);
});
