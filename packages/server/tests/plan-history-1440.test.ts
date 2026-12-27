import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { ProjectTaskView, ProjectWorkState } from '../../agent-app/src/shared/domains/projects-protocol.ts';
import { cluster, skip, workspace } from './worker-harness.ts';

// The run history that "Compare execution plans" estimates from: what this project's workers measured, read from the same usage rows the cost
// report uses. A real temporary PostgreSQL cluster, the real RPC dispatch and the real worker gateway.

const uuid = () => randomUUID();
const usage = (costUsd: number, durationMs: number) => ({ provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd, durationMs, synthetic: true });
type Claimed = { phase: string; leaseId: string; revision: number; task: { id: string } };
const handlers = { 'project.team.settings': () => ({ monthlyBudgetUsd: null }) };

// Spec: MUS-SPEC-13-1440A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1440a)
test("The project's run history is read from what its workers reported: the median run time and run cost of the last finished run of up to 50 tickets", async t => {
  if (skip(t)) return;
  const w = await workspace(t, cluster(t), 'postgres', handlers);
  const projectId = await w.project('Month-end close');
  const { token, worker } = await w.createWorker('close-runner', [projectId], { maxActive: 1, synthetic: true });
  const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
  const add = (title: string) => w.call('project.tasks.add', { projectId, title, acceptance: '', dependencies: [], owner: { kind: 'user', id: worker.serviceUserId }, requestId: uuid() }, w.adminSession) as Promise<ProjectTaskView>;
  const history = async () => ((await w.call('project.work', { projectId, activityLimit: 5 }, w.adminSession)) as ProjectWorkState).capacity!.history;
  const run = async (reports: Array<[number, number]>, finish = true) => {
    const lease = (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed;
    const key = { id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId };
    assert.equal((await call('worker.ack', { ...key, requestId: uuid() })).status, 200);
    const [last, ...first] = [...reports].reverse();
    for (const [cost, ms] of first.reverse()) assert.equal((await call('worker.usage', { ...key, requestId: uuid(), usage: usage(cost, ms) })).status, 200);
    if (!finish) { assert.equal((await call('worker.usage', { ...key, requestId: uuid(), usage: usage(last![0], last![1]) })).status, 200); return lease; }
    const done = await call('worker.complete', { ...key, requestId: uuid(), entries: ['Checked.'], usage: usage(last![0], last![1]) });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    return lease;
  };

  assert.deepEqual(await history(), { tickets: 0, medianRunMs: null, medianRunUsd: null }, 'no run yet: nothing to estimate from');

  // Ticket 1 ran once in two usage reports (one run of 40 s and $0.30 in total); ticket 2 once (20 s, $0.10).
  await add('Bank statements'); await run([[0.1, 10_000], [0.2, 30_000]]);
  const second = await add('Payroll'); await run([[0.1, 20_000]]);
  assert.deepEqual(await history(), { tickets: 2, medianRunMs: 30_000, medianRunUsd: 0.2 });

  // Ticket 2 is sent back and runs again (90 s, $0.70): it still counts once, with its latest run.
  const back = (await w.call('project.tasks.get', { projectId, id: second.id }, w.adminSession)) as ProjectTaskView;
  await w.call('project.tasks.setState', { projectId, id: second.id, revision: back.revision, state: 'todo', reason: 'Redo the totals.', requestId: uuid() }, w.adminSession);
  await run([[0.7, 90_000]]);
  // Ticket 3 runs 60 s for $0.40; ticket 4 reports usage but never finishes (its worker stops): it is not a finished run.
  await add('Accruals'); await run([[0.4, 60_000]]);
  await add('Intercompany'); await run([[5, 600_000]], false);
  // Medians of 40 s / $0.30, 90 s / $0.70 and 60 s / $0.40.
  assert.deepEqual(await history(), { tickets: 3, medianRunMs: 60_000, medianRunUsd: 0.4 });
});
