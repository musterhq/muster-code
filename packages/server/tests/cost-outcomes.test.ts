import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { ProjectTaskView } from '../../agent-app/src/shared/domains/projects-protocol.ts';
import { renderOutcomes, type OutcomeReport } from '../src/store/cost-outcomes.ts';
import { inProcess, scratch, skip, workspace, type Workspace } from './worker-harness.ts';

// Everything here is SYNTHETIC: a fake worker reports the numbers, no model runs, no bill exists. The report must say so.

const uuid = () => randomUUID();
const usage = (costUsd: number, extra: Record<string, unknown> = {}) => ({ provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd, durationMs: 1500, synthetic: true, ...extra });

/** A worker's run of one ticket, as the HTTP door sees it. */
async function setup(w: Workspace, maxActive = 3) {
  const projectId = await w.project('Finance');
  const lead = await w.person('lead', 'member'); await w.grant(projectId, lead, 'editor');
  const asLead = await w.session('lead');
  const { token, worker } = await w.createWorker('Doc checker', [projectId], { maxActive, synthetic: true });
  const add = (title: string, dependencies: string[] = []) => w.add(projectId, asLead, title, { id: worker.serviceUserId }, dependencies);
  const call = async (command: string, input: object, t = token) => { const r = await w.worker(t, command, { projectId, ...input }); return r; };
  const claim = async () => (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as { phase: string; leaseId: string; revision: number; task: { id: string } };
  /** claim -> ack -> (optional usage) -> complete; returns the lease. */
  const run = async (opts: { entries?: string[]; usage?: object; completeUsage?: object; stop?: 'before-complete' } = {}) => {
    const lease = await claim();
    assert.equal(lease.phase, 'claimed', JSON.stringify(lease));
    const key = { id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId };
    assert.equal((await call('worker.ack', { ...key, requestId: uuid() })).status, 200);
    if (opts.usage) { const r = await call('worker.usage', { ...key, requestId: uuid(), usage: opts.usage }); assert.equal(r.status, 200, JSON.stringify(r.body)); }
    if (opts.stop) return { lease, key };
    const done = await call('worker.complete', { ...key, requestId: uuid(), entries: opts.entries ?? ['Update: delivery note DN-77 lists 46 chairs received. 4 outstanding (46 of 50).'], ...(opts.completeUsage ? { usage: opts.completeUsage } : {}) });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    return { lease, key };
  };
  const approve = (id: string, revision: number) => w.call('project.tasks.verify', { projectId, id, revision, kind: 'review', notes: 'Checked against the delivery note.', requestId: uuid() }, w.adminSession);
  const sendBack = (id: string, revision: number) => w.call('project.tasks.setState', { projectId, id, revision, state: 'todo', reason: 'Show the variance per line.', requestId: uuid() }, w.adminSession) as Promise<ProjectTaskView>;
  const outcomes = (extra: object = {}) => w.call('server.cost.outcomes', { ...extra }, w.adminSession) as Promise<OutcomeReport>;
  return { projectId, lead, asLead, token, worker, add, call, claim, run, approve, sendBack, outcomes };
}

// Spec: MUS-SPEC-13-1233A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1233a)
test('Cost attribution: a worker reports usage only on its own live lease, bounded and validated, and can never claim a ticket was accepted', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const s = await setup(w);
  const ticket = await s.add('Document check: invoice vs purchase order');
  const lease = await s.claim();
  const key = { id: ticket.id, revision: lease.revision, leaseId: lease.leaseId };
  const send = (u: unknown, extra: object = {}) => s.call('worker.usage', { ...key, requestId: uuid(), usage: u, ...extra });

  // Before the lease is accepted nothing can be attributed to it.
  assert.equal((await send(usage(0.1))).status, 409);
  assert.equal((await s.call('worker.ack', { ...key, requestId: uuid() })).status, 200);

  // The server decides what is acceptable; every one of these is refused before anything is stored.
  const refused: Array<[string, unknown]> = [
    ['negative tokens', usage(0.1, { inputTokens: -1 })], ['fractional tokens', usage(0.1, { outputTokens: 1.5 })], ['absurd tokens', usage(0.1, { inputTokens: 5e9 })],
    ['negative cost', usage(-0.01)], ['cost over the bound', usage(5000)], ['NaN cost as text', usage(0.1, { costUsd: 'free' })],
    ['no model', usage(0.1, { model: '' })], ['model too long', usage(0.1, { model: 'm'.repeat(200) })], ['duration over a day', usage(0.1, { durationMs: 90_000_000 })],
    ['synthetic not a boolean', usage(0.1, { synthetic: 'yes' })], ['unknown field', usage(0.1, { note: 'x' })], ['not an object', 'cheap'],
    ['claimed acceptance', usage(0.1, { accepted: true })], ['claimed state', usage(0.1, { state: 'verified' })],
  ];
  for (const [what, value] of refused) { const r = await send(value); assert.equal(r.status, 400, `${what}: ${JSON.stringify(r.body)}`); }
  assert.equal((await send(usage(0.1), { accepted: true })).status, 400, 'an "accepted" flag next to the usage is an unsupported field');
  assert.equal((await send(usage(0.1), { leaseId: uuid() })).status, 409, 'someone else\'s or an old lease id');
  assert.equal((await w.db.query('SELECT count(*)::int AS n FROM hosted_task_usage')).rows[0].n, 0, 'nothing refused was stored');

  // Money is kept as whole millionths of a dollar, so sums are exact.
  assert.equal((await send(usage(0.1))).status, 200);
  assert.equal((await send(usage(0.2))).status, 200);
  const stored = (await w.db.query('SELECT cost_micro::int AS c, actor, synthetic, provider, model FROM hosted_task_usage ORDER BY cost_micro')).rows;
  assert.deepEqual(stored.map(r => r.c), [100000, 200000]);
  assert.ok(stored.every(r => r.actor === s.worker.serviceUserId && r.synthetic === true && r.model === 'fake-model-1'), 'attributed to the credential, not to a name in the request');

  // A second worker with the same project scope cannot report on this lease.
  const other = await w.createWorker('Other', [s.projectId]);
  assert.ok((await w.worker(other.token, 'worker.usage', { projectId: s.projectId, ...key, requestId: uuid(), usage: usage(0.5) })).status >= 400);
  // At most 100 reports per lease: a runaway worker cannot fill the table.
  for (let i = 0; i < 98; i++) assert.equal((await send(usage(0.000001))).status, 200);
  assert.equal((await send(usage(0.000001))).status, 429);

  // The ticket is still just "running" for the server: usage never moved it or approved it.
  assert.equal((await w.task(s.projectId, ticket.id)).state, 'running');
  const done = await s.call('worker.complete', { ...key, requestId: uuid(), entries: ['Update: invoice INV-204 bills 50 chairs.'] });
  assert.equal(done.status, 200);
  assert.equal((await w.task(s.projectId, ticket.id)).state, 'review');
  // Once the ticket is in review the lease is closed for reports.
  assert.ok((await send(usage(0.1))).status >= 400);
});

// Spec: MUS-SPEC-13-1233B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1233b)
test('Cost per accepted outcome: the finance 50 ordered / 46 received flow reports exact totals, rework and crashes separately, and counts only independently approved tickets', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const s = await setup(w);

  // T1 document check: one run, approved.
  const t1 = await s.add('Document check: invoice vs purchase order (50 ordered)');
  await s.run({ usage: usage(0.25), completeUsage: usage(0.15) });
  const r1 = await w.task(s.projectId, t1.id);
  assert.equal(r1.state, 'review');
  await s.approve(t1.id, r1.revision);

  // T2 receiving check: first run is sent back, the second is approved. One ticket, one outcome, two runs.
  const t2 = await s.add('Receiving check: delivery note vs goods received (46 received)');
  await s.run({ completeUsage: usage(0.55) });
  const sent = await s.sendBack(t2.id, (await w.task(s.projectId, t2.id)).revision);
  assert.ok(sent.evidence.some(e => e.startsWith('Changes requested:')));
  await s.run({ completeUsage: usage(0.30), entries: ['Update: 46 of 50 chairs received, 4 outstanding, per line: 12+12+11+11.'] });
  await s.approve(t2.id, (await w.task(s.projectId, t2.id)).revision);

  // T3 recommendation depends on both and is approved.
  const t3 = await s.add('Recommendation: 4 outstanding, ask supplier for the remaining chairs', [t1.id, t2.id]);
  await s.run({ completeUsage: usage(0.25), entries: ['Update: recommend a credit note for the 4 outstanding chairs (46 of 50 received).'] });
  await s.approve(t3.id, (await w.task(s.projectId, t3.id)).revision);
  assert.equal((await w.task(s.projectId, t3.id)).state, 'verified');

  // T4: the worker spent money, then the process died. The lease expires: needs input. Nobody approved anything.
  const t4 = await s.add('Crashed check: supplier statement');
  await s.run({ usage: usage(0.20), stop: 'before-complete' });
  await w.db.query("UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1", [t4.id]);
  assert.equal((await w.task(s.projectId, t4.id)).state, 'needs-input');

  // T5: finished, rejected, and nobody has redone it yet.
  const t5 = await s.add('Rejected check: freight invoice');
  await s.run({ completeUsage: usage(0.10) });
  await s.sendBack(t5.id, (await w.task(s.projectId, t5.id)).revision);

  const report = await s.outcomes();
  assert.equal(report.synthetic, true, 'every figure came from a fake worker and the report says so');
  assert.match(report.basis, /reported by workers/i);
  const total = report.totals;
  assert.equal(total.acceptedTickets, 3, 'T1, T2 (after one send-back) and T3');
  assert.equal(total.sentBackTickets, 1, 'T5 is waiting for rework; T2 was sent back and later accepted so it is not counted here');
  assert.equal(total.crashedTickets, 1, 'T4');
  assert.equal(total.openTickets, 0);
  assert.equal(total.tickets, 5);
  assert.equal(total.reworkRounds, 2, 'T2 once and T5 once');
  assert.equal(total.acceptedAfterRework, 1, 'T2');
  assert.equal(total.totalUsd, 1.8, '0.40 + 0.85 + 0.25 + 0.20 + 0.10');
  assert.equal(total.acceptedTicketsUsd, 1.5, 'T1 0.40, T2 0.85 (both runs), T3 0.25');
  assert.equal(total.costPerAcceptedUsd, 0.5);
  assert.equal(total.loadedCostPerAcceptedUsd, 0.6, 'everything spent, including what was wasted, over the accepted count');
  assert.equal(total.wastedUsd, 0.85, 'rejected runs 0.55 + 0.10 and the crashed run 0.20');
  assert.equal(total.reworkUsd, 0.55, 'the first T2 run, spent on a ticket that was accepted later');
  assert.equal(total.crashedUsd, 0.2);
  assert.equal(total.rejectedUsd, 0.65);
  assert.equal(total.syntheticUsd, 1.8);
  assert.equal(total.acceptedWithoutUsage, 0);
  assert.equal(total.reports, 7);
  assert.ok(total.wallToAcceptedMs.p50 !== null && total.wallToAcceptedMs.p95 !== null && total.wallToAcceptedMs.p50 <= total.wallToAcceptedMs.p95);
  assert.equal(report.lines.length, 1);
  assert.equal(report.lines[0]!.key, s.projectId);

  // The same numbers by ticket owner (the person or agent the work was assigned to).
  const people = await s.outcomes({ by: 'person' });
  assert.equal(people.lines.length, 1);
  assert.equal(people.lines[0]!.key, s.worker.serviceUserId);
  assert.equal(people.lines[0]!.acceptedTickets, 3);

  // The tickets still show the 50 ordered / 46 received / 4 outstanding finding, and the approver was a person.
  assert.ok((await w.task(s.projectId, t2.id)).evidence.join('\n').includes('46 of 50 chairs received, 4 outstanding'));
  assert.equal((await w.task(s.projectId, t3.id)).verification?.reviewer, w.admin.id);
  // The period filter: a window that starts in the future holds nothing.
  assert.equal((await s.outcomes({ since: new Date(Date.now() + 86_400_000).toISOString() })).totals.tickets, 0);
  // The printed report carries the label, the counts and the wasted spend.
  const text = renderOutcomes(report);
  assert.match(text, /SYNTHETIC/); assert.match(text, /accepted/i); assert.match(text, /\$0\.5000/); assert.match(text, /wasted/i);
});

// Spec: MUS-SPEC-13-1233C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1233c)
test('Cost per accepted outcome: a repeated report is never counted twice, only an administrator reads the report, and a ticket nobody approved is never an outcome', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const s = await setup(w);
  const ticket = await s.add('Document check: invoice vs purchase order');
  const lease = await s.claim();
  const key = { id: ticket.id, revision: lease.revision, leaseId: lease.leaseId };
  await s.call('worker.ack', { ...key, requestId: uuid() });
  const requestId = uuid();
  const first = await s.call('worker.usage', { ...key, requestId, usage: usage(0.4) });
  const again = await s.call('worker.usage', { ...key, requestId, usage: usage(0.4) });
  assert.equal(first.status, 200); assert.equal(again.status, 200);
  assert.equal(first.body.value.recorded, true); assert.equal(again.body.value.recorded, false, 'a retry of the same report is acknowledged, not added');
  // Same request id with different numbers is a conflict, not a silent overwrite.
  assert.equal((await s.call('worker.usage', { ...key, requestId, usage: usage(9) })).status, 409);
  const completeId = uuid();
  const entries = ['Update: invoice INV-204 bills 50 chairs.'];
  assert.equal((await s.call('worker.complete', { ...key, requestId: completeId, entries, usage: usage(0.1) })).status, 200);
  assert.equal((await s.call('worker.complete', { ...key, requestId: completeId, entries, usage: usage(0.1) })).status, 200, 'the retried complete is answered from its receipt');
  assert.equal((await w.db.query('SELECT count(*)::int AS n FROM hosted_task_usage')).rows[0].n, 2);

  // In review is not accepted: spend counts, outcomes do not.
  let report = await s.outcomes();
  assert.equal(report.totals.acceptedTickets, 0); assert.equal(report.totals.costPerAcceptedUsd, null, 'no accepted ticket, no figure');
  assert.equal(report.totals.totalUsd, 0.5); assert.equal(report.totals.openTickets, 1);

  // The worker cannot approve. Its report of usage is the only thing it adds; acceptance comes from a person's review decision.
  assert.equal((await s.call('worker.verify', { ...key, requestId: uuid() })).status, 403);
  const reviewed = await w.task(s.projectId, ticket.id);
  // A human approves once: now one outcome, and a repeated report cannot change the figure.
  await s.approve(ticket.id, reviewed.revision);
  report = await s.outcomes();
  assert.equal(report.totals.acceptedTickets, 1); assert.equal(report.totals.costPerAcceptedUsd, 0.5); assert.equal(report.totals.reports, 2);

  // Only an administrator may read the report; a member and a viewer get 403 and see no money.
  const member = await w.person('member', 'member'), viewer = await w.person('viewer', 'viewer');
  void member; void viewer;
  for (const name of ['member', 'viewer']) await assert.rejects(w.call('server.cost.outcomes', {}, await w.session(name)), (e: { status?: number }) => e.status === 403);
  // A bad period or grouping is refused, not ignored.
  await assert.rejects(s.outcomes({ since: 'last week' }), (e: { status?: number }) => e.status === 400);
  await assert.rejects(s.outcomes({ by: 'model' }), (e: { status?: number }) => e.status === 400);
  // Usage rows are append-only: the database refuses an edit or a delete.
  await assert.rejects(w.db.query('UPDATE hosted_task_usage SET cost_micro=0'), /append-only/i);
  await assert.rejects(w.db.query('DELETE FROM hosted_task_usage'), /append-only/i);
});

// Spec: MUS-SPEC-13-1233D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1233d)
test('Worker runtime: the worker reports its executor\'s usage on complete, from the journal, and the server report picks it up', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const s = await setup(w);
  const a = await s.add('Document check [cost:1.25]');
  const b = await s.add('Receiving check [cost:0.75]');
  const dir = scratch(t);
  const { runtime, journal } = inProcess(w, s.token, dir);
  assert.equal(await runtime.run(), 'idle');
  assert.deepEqual((await journal.list()).records, [], 'every run was confirmed and forgotten');
  for (const x of [a, b]) assert.equal((await w.task(s.projectId, x.id)).state, 'review');
  const report = await s.outcomes();
  assert.equal(report.totals.totalUsd, 2);
  assert.equal(report.totals.reports, 2);
  assert.equal(report.totals.acceptedTickets, 0, 'finished by a worker, not accepted by a person');
  assert.equal(report.synthetic, true);
  const row = (await w.db.query('SELECT model, input_tokens::int AS i, output_tokens::int AS o, duration_ms, synthetic, request_id FROM hosted_task_usage ORDER BY cost_micro')).rows;
  assert.equal(row.length, 2);
  assert.ok(row.every(r => r.model === 'fake-executor' && r.synthetic && r.i > 0 && r.o > 0 && r.request_id.endsWith('.complete')));
});
