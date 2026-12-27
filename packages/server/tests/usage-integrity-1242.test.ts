import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MAX_MICRO_PER_TOKEN, NON_TOKEN_ALLOWANCE_MICRO } from '../src/store/task-usage.ts';
import { skip, workspace, type Workspace } from './worker-harness.ts';

// Synthetic: fake workers, no model, no bill. What is tested is who decides the "synthetic" label and how large a cost figure can be.

const uuid = () => randomUUID();
const usage = (costUsd: number, extra: Record<string, unknown> = {}) => ({ provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd, durationMs: 1500, ...extra });

async function run(w: Workspace, projectId: string, asLead: Awaited<ReturnType<Workspace['session']>>, name: string, extra: object) {
  const { token, worker } = await w.createWorker(name, [projectId], extra);
  await w.add(projectId, asLead, `Check ${name}`, { id: worker.serviceUserId });
  const lease = (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as { phase: string; leaseId: string; revision: number; task: { id: string } };
  assert.equal(lease.phase, 'claimed', JSON.stringify(lease));
  const key = { projectId, id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId };
  assert.equal((await w.worker(token, 'worker.ack', { ...key, requestId: uuid() })).status, 200);
  return { worker, send: (u: object, requestId = uuid()) => w.worker(token, 'worker.usage', { ...key, requestId, usage: u }) };
}

// Spec: MUS-SPEC-13-1242E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1242e)
test('Usage integrity: the server decides which workers are synthetic and holds a real worker\'s cost to what its tokens can cost', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const projectId = await w.project('Finance');
  const lead = await w.person('lead', 'member'); await w.grant(projectId, lead, 'editor');
  const asLead = await w.session('lead');
  const real = await run(w, projectId, asLead, 'Real worker', {});
  const fake = await run(w, projectId, asLead, 'Fake worker', { synthetic: true });
  const rows = async (actor: string) => (await w.db.query('SELECT cost_micro::int AS c, synthetic, payload FROM hosted_task_usage WHERE actor=$1 ORDER BY cost_micro', [actor])).rows;
  const ceiling = (1000 + 200) * MAX_MICRO_PER_TOKEN + NON_TOKEN_ALLOWANCE_MICRO;

  // A real worker cannot call its own spend synthetic (which the cost report leaves out of the "real bill"), and cannot say nothing about it either.
  assert.equal((await real.send(usage(0.05, { synthetic: true }))).status, 200);
  assert.equal((await real.send(usage(0.06))).status, 200);
  // A figure no number of tokens could cost is stored at the ceiling, with what the worker said kept beside it.
  assert.equal((await real.send(usage(900, { synthetic: true }))).status, 200);
  const mine = await rows(real.worker.serviceUserId);
  assert.deepEqual(mine.map(r => r.synthetic), [false, false, false], 'the worker\'s own claim of synthetic is ignored');
  assert.deepEqual(mine.map(r => r.c), [50000, 60000, ceiling]);
  assert.equal(mine[2].payload.reportedCostMicro, 900_000_000, 'the reported figure is kept for the audit');
  assert.equal(mine[0].payload.reportedCostMicro, undefined, 'an honest figure is stored as sent');

  // A worker an administrator created as synthetic is labelled synthetic whatever it says, and its numbers are not clamped (they are not money).
  assert.equal((await fake.send(usage(900, { synthetic: false }))).status, 200);
  const theirs = await rows(fake.worker.serviceUserId);
  assert.equal(theirs.length, 1);
  assert.equal(theirs[0].synthetic, true);
  assert.equal(theirs[0].c, 900_000_000);

  // The label is the server's: it can only be set by an administrator creating the worker, and only as true or false.
  assert.equal((await w.call('server.workers.create', { name: 'Bad', projectIds: [projectId], synthetic: 'yes' }, w.adminSession).then(() => 'ok', () => 'refused')), 'refused');
  assert.equal((await w.db.query('SELECT synthetic FROM hosted_workers WHERE service_user_id=$1', [fake.worker.serviceUserId])).rows[0].synthetic, true);

  // A retry of the same request is still recognised after clamping; the same id with other numbers is still a conflict.
  const requestId = uuid();
  assert.equal((await real.send(usage(900), requestId)).status, 200);
  assert.equal((await real.send(usage(900), requestId)).status, 200, 'the same report again is a retry');
  assert.equal((await real.send(usage(901), requestId)).status, 409, 'what was reported is part of the record, so another figure under the same id conflicts even if both clamp');
  assert.equal((await real.send(usage(0.5), requestId)).status, 409, 'different numbers under the same id conflict');
  assert.equal((await rows(real.worker.serviceUserId)).length, 4);
});
