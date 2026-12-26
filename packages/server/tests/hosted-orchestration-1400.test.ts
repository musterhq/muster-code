import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { ProjectTaskView, ProjectWorkState, RunControlResult } from '../../agent-app/src/shared/domains/projects-protocol.ts';
import { cluster, skip, workspace } from './worker-harness.ts';

// What a lead and an owner can do with a hosted project's work: split a request into tickets, pause / resume / cancel / restart, stay inside a monthly
// budget, and see a request that arrived twice ignored. A real temporary PostgreSQL cluster, the real RPC dispatch (roles and project grants included) and the
// real worker gateway; leases are aged with SQL, never by waiting.

const uuid = () => randomUUID();
const usage = (costUsd: number) => ({ provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd, durationMs: 1500, synthetic: true });
type Claimed = { phase: string; leaseId: string; revision: number; task: { id: string } };
let budgetUsd: number | null = null;
const handlers = { 'project.team.settings': () => ({ monthlyBudgetUsd: budgetUsd }), 'project.team.settings.set': (i: { monthlyBudgetUsd: number | null }) => { budgetUsd = i.monthlyBudgetUsd; return { monthlyBudgetUsd: budgetUsd }; } };

async function setup(t: Parameters<typeof workspace>[0], maxActive = 2) {
  budgetUsd = null;
  const w = await workspace(t, cluster(t), 'postgres', handlers);
  const projectId = await w.project('Quarterly close');
  const { token, worker } = await w.createWorker('finance-runner-1', [projectId], { maxActive, synthetic: true });
  const owner = { id: worker.serviceUserId };
  const add = (title: string, deps: string[] = []) => w.add(projectId, w.adminSession, title, owner, deps);
  const claim = async () => (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed | { phase: 'idle'; reason: string };
  const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
  const accept = async (lease: Claimed) => assert.equal((await call('worker.ack', { id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid() })).status, 200);
  const complete = (lease: Claimed, costUsd: number, requestId = uuid()) => call('worker.complete', { id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId, requestId,
    entries: ['Update: bank statement BS-12 lists 46 receipts. 4 outstanding (46 of 50).'], usage: usage(costUsd) });
  const work = () => w.call('project.work', { projectId, activityLimit: 200 }, w.adminSession) as Promise<ProjectWorkState>;
  const lines = async () => (await work()).activity.items.map(a => a.summary);
  const control = (command: 'pause' | 'resume' | 'cancel' | 'restart', requestId = uuid(), who = w.adminSession) =>
    w.call(`project.tasks.${command}`, { projectId, requestId }, who) as Promise<RunControlResult>;
  return { w, projectId, token, worker, add, claim, accept, complete, work, lines, control, call };
}

const refused = async (promise: Promise<unknown>, status = 403) => assert.rejects(promise, (e: any) => e?.status === status, `expected a ${status} refusal`);

// Spec: MUS-SPEC-13-1400A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400a)
test('Pause stops new claims and says so, resume starts them again, and the same request id twice changes nothing and says nothing new', async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const one = await s.add('Collect bank statements'), two = await s.add('Export general ledger');
  const lease = await s.claim() as Claimed;
  assert.equal(lease.phase, 'claimed');
  await s.accept(lease);

  const id = uuid();
  const paused = await s.control('pause', id);
  assert.deepEqual({ ...paused }, { state: 'paused', changed: true, cancelled: 0, inFlight: 0, restarted: 0 });
  const again = await s.control('pause', id);
  assert.equal(again.changed, false, 'the same request id changes nothing the second time');
  assert.equal((await s.control('pause')).changed, false, 'pausing a paused project is not an event');
  const idle = await s.claim() as { phase: string };
  assert.equal(idle.phase, 'idle', 'a paused project hands out nothing, however many slots are free');
  const capacity = (await s.work()).capacity!;
  assert.equal(capacity.runPaused, true);
  assert.equal(capacity.waitingFor, 'paused');
  assert.equal(capacity.inUse, 1, 'the ticket a worker already holds is left alone');
  const lines = await s.lines();
  assert.equal(lines.filter(l => l.startsWith('Paused by admin')).length, 1, 'one receipt for one pause');
  assert.ok(lines.some(l => /^Paused by admin: no new ticket starts; work a worker already holds finishes or its lease runs out$/.test(l)), JSON.stringify(lines));

  // The held ticket finishes while paused; nothing new starts.
  assert.equal((await s.complete(lease, 0.01)).status, 200);
  const resumed = await s.control('resume');
  assert.equal(resumed.state, 'running');
  assert.equal(resumed.changed, true);
  const next = await s.claim() as Claimed;
  assert.equal(next.phase, 'claimed');
  assert.ok([one.id, two.id].includes(next.task.id));
  assert.ok((await s.lines()).some(l => /^Resumed by admin: workers claim tickets again$/.test(l)));
  // A different action under a used request id is a conflict, not a silent no-op.
  const reuse = uuid();
  await s.control('pause', reuse);
  await refused(s.control('resume', reuse), 409);
});

// Spec: MUS-SPEC-13-1400B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400b)
test('Only the project owner or an administrator may pause, resume, cancel or restart; editors, viewers and workers are refused, and each change is audited', async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const { w } = s;
  await s.add('Collect bank statements');
  const editor = await w.person('erin', 'member'), viewer = await w.person('vic', 'viewer'), lead = await w.person('lena', 'member'); await w.person('sam', 'member');
  await w.grant(s.projectId, editor, 'editor');
  await w.grant(s.projectId, viewer, 'viewer');
  await w.store.setProjectAccess({ projectId: s.projectId, userId: lead.id, role: 'owner', memberId: null, createdAt: '', grantedBy: w.admin.id });
  for (const command of ['pause', 'resume', 'cancel', 'restart'] as const) {
    await refused(s.control(command, uuid(), await w.session('erin')));
    await refused(s.control(command, uuid(), await w.session('vic')));
    await refused(s.control(command, uuid(), await w.session('sam')));
  }
  assert.equal((await s.work()).capacity!.runPaused, false, 'nothing changed');
  // A worker credential cannot do it either, whatever it sends.
  const r = await s.call('project.tasks.pause', { requestId: uuid() });
  assert.notEqual(r.status, 200);
  assert.equal((await s.work()).capacity!.runPaused, false);

  assert.equal((await s.control('pause', uuid(), await w.session('lena'))).state, 'paused', 'a project owner (not an administrator) may');
  assert.equal((await s.control('resume')).state, 'running', 'an administrator may');
  const audit = (await w.call('server.audit.list', { limit: 100 }, w.adminSession) as { action: string; target: string }[]).filter(e => e.action.startsWith('project.work.')).reverse();
  assert.deepEqual(audit.map(e => e.action), ['project.work.pause', 'project.work.resume'], 'one audit entry per change, none for the refusals');
  assert.ok(audit.every(e => e.target === `project:${s.projectId}`));
  // The page is told who may do what so it can hide the buttons; the server enforces it regardless.
  const you = async (who: string | typeof w.adminSession) => ((await w.call('project.work', { projectId: s.projectId, activityLimit: 1 }, typeof who === 'string' ? await w.session(who) : who)) as ProjectWorkState).capacity!.you;
  assert.deepEqual([await you(w.adminSession), await you('lena'), await you('erin'), await you('vic')],
    [{ canControl: true, canEdit: true }, { canControl: true, canEdit: true }, { canControl: false, canEdit: true }, { canControl: false, canEdit: false }]);
  // A viewer still reads everything.
  const seen = await w.call('project.work', { projectId: s.projectId, activityLimit: 20 }, await w.session('vic')) as ProjectWorkState;
  assert.equal(seen.capacity!.runPaused, false);
  assert.ok(seen.activity.items.some(a => /^Resumed by admin/.test(a.summary)));
});

// Spec: MUS-SPEC-13-1400C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400c)
test('Cancel stops every open ticket, the one a worker holds too; restart brings the cancelled ones back', async t => {
  if (skip(t)) return;
  const s = await setup(t, 1);
  const held = await s.add('Collect bank statements'), waiting = await s.add('Export general ledger'), later = await s.add('Review variances', [waiting.id]);
  const lease = await s.claim() as Claimed;
  assert.equal(lease.task.id, held.id);
  await s.accept(lease);

  const cancelled = await s.control('cancel');
  assert.deepEqual({ ...cancelled }, { state: 'paused', changed: true, cancelled: 3, inFlight: 1, restarted: 0 });
  const tasks = (await s.work()).tasks.items;
  const state = (id: string) => tasks.find(x => x.id === id)!.state;
  assert.equal(state(waiting.id), 'cancelled');
  assert.equal(state(later.id), 'cancelled');
  assert.equal(state(held.id), 'cancelled', 'the ticket a worker holds stops too (13-1410B)');
  const lines = await s.lines();
  assert.ok(lines.some(l => l === 'Cancelled by admin: 3 open tickets stopped, 1 of them while a worker was running it; anything it sends now is refused'), JSON.stringify(lines));
  assert.ok(lines.includes('Cancelled: Export general ledger'));

  assert.equal((await s.complete(lease, 0.02)).status, 409, 'the fenced run cannot complete');
  const restarted = await s.control('restart');
  assert.deepEqual({ ...restarted }, { state: 'running', changed: true, cancelled: 0, inFlight: 0, restarted: 3 });
  const after = (await s.work()).tasks.items;
  for (const id of [held.id, waiting.id, later.id]) assert.equal(after.find(x => x.id === id)!.state === 'todo' || after.find(x => x.id === id)!.state === 'blocked', true);
  assert.ok((await s.lines()).some(l => l === 'Restarted by admin: 3 cancelled tickets back on the board and workers claim again'));
  const next = await s.claim() as Claimed;
  assert.ok([held.id, waiting.id].includes(next.task.id), 'a restarted ticket is claimed; the one that depends on another still waits');
});

// Spec: MUS-SPEC-13-1400D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400d)
test('A monthly budget stops new claims at the limit, says "budget reached", and claiming resumes when a person raises it', async t => {
  if (skip(t)) return;
  const s = await setup(t, 2);
  await s.add('Collect bank statements'); await s.add('Export general ledger'); await s.add('Post accruals');
  await s.w.call('project.team.settings.set', { projectId: s.projectId, monthlyBudgetUsd: 0.05 }, s.w.adminSession);
  const first = await s.claim() as Claimed;
  await s.accept(first);
  assert.equal((await s.complete(first, 0.06)).status, 200);
  let capacity = (await s.work()).capacity!;
  assert.deepEqual({ limit: capacity.budget.limitUsd, reached: capacity.budget.reached }, { limit: 0.05, reached: true });
  assert.ok(capacity.budget.usedUsd >= 0.06);
  assert.equal(capacity.waitingFor, 'budget');
  assert.equal((await s.claim() as { phase: string }).phase, 'idle', 'the claim itself refuses once the budget is spent, for every worker');

  await s.w.call('project.team.settings.set', { projectId: s.projectId, monthlyBudgetUsd: 1 }, s.w.adminSession);
  capacity = (await s.work()).capacity!;
  assert.equal(capacity.budget.reached, false);
  assert.equal((await s.claim() as { phase: string }).phase, 'claimed');
  await s.w.call('project.team.settings.set', { projectId: s.projectId, monthlyBudgetUsd: null }, s.w.adminSession);
  assert.equal((await s.work()).capacity!.budget.limitUsd, null, 'removing the budget removes the limit');
});

// Spec: MUS-SPEC-13-1400E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400e)
test('A request that arrives twice is ignored once recorded: one completion, no extra cost, and one line that says so', async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const ticket = await s.add('Reconcile bank accounts');
  const lease = await s.claim() as Claimed;
  await s.accept(lease);
  const requestId = uuid();
  assert.equal((await s.complete(lease, 0.042, requestId)).status, 200);
  const before = (await s.work()).capacity!.cost.usd;
  assert.equal((await s.complete(lease, 0.042, requestId)).status, 200, 'the second send is answered like the first');
  assert.equal((await s.complete(lease, 0.042, requestId)).status, 200);
  const work = await s.work();
  assert.equal(work.capacity!.cost.usd, before, '$0 extra');
  const lines = work.activity.items.map(a => a.summary);
  assert.equal(lines.filter(l => l.startsWith('Completed by finance-runner-1: Reconcile bank accounts')).length, 1, 'completed once');
  const dup = lines.filter(l => l.startsWith('Duplicate request ignored'));
  assert.deepEqual(dup, ['Duplicate request ignored: Reconcile bank accounts · same request ID as one already recorded, sent 2 times · $0 extra']);
  assert.equal(ticket.id, lease.task.id);
});

// Spec: MUS-SPEC-13-1400F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400f)
test('A lead splits one request into tickets that wait for earlier parts, with an independent challenge after all of them; the same request id creates nothing twice', async t => {
  if (skip(t)) return;
  const s = await setup(t);
  const { w } = s;
  const editor = await w.person('erin', 'member'), viewer = await w.person('vic', 'viewer');
  await w.grant(s.projectId, editor, 'editor'); await w.grant(s.projectId, viewer, 'viewer');
  const owner = { kind: 'user' as const, id: s.worker.serviceUserId };
  const requestId = uuid();
  const input = { projectId: s.projectId, requestId, title: 'Close March: reconcile 50 invoices against 46 receipts',
    parts: [{ title: 'Plan the checks', stage: 'Plan' },
      { title: 'Check invoices 1–25 against receipts', owner, after: [0], stage: 'Parallel checks' }, { title: 'Check invoices 26–50 against receipts', owner, after: [0], stage: 'Parallel checks' },
      { title: 'Draft the reconciliation', owner, after: [1, 2], stage: 'Draft' }],
    review: { title: 'Challenge the draft: which 4 are missing?', owner } };
  await refused(w.call('project.tasks.fanOut', input, await w.session('vic')));
  const made = await w.call('project.tasks.fanOut', input, await w.session('erin')) as { tickets: ProjectTaskView[]; replayed: boolean };
  assert.equal(made.replayed, false);
  assert.equal(made.tickets.length, 5);
  assert.deepEqual(made.tickets.map(x => x.request!.position), [1, 2, 3, 4, 5]);
  assert.deepEqual(made.tickets.map(x => x.request!.stage), ['Plan', 'Parallel checks', 'Parallel checks', 'Draft', 'Independent challenge']);
  assert.deepEqual(made.tickets.map(x => x.request!.role), ['part', 'part', 'part', 'part', 'challenge']);
  assert.equal(made.tickets[0]!.request!.by, 'erin');
  assert.deepEqual(made.tickets[4]!.dependencies.sort(), made.tickets.slice(0, 4).map(x => x.id).sort(), 'the challenge waits for every part');
  assert.deepEqual(made.tickets[3]!.dependencies.sort(), [made.tickets[1]!.id, made.tickets[2]!.id].sort());
  assert.deepEqual(made.tickets.map(x => x.seq), [1, 2, 3, 4, 5]);

  const replay = await w.call('project.tasks.fanOut', input, await w.session('erin')) as { tickets: ProjectTaskView[]; replayed: boolean };
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.tickets.map(x => x.id), made.tickets.map(x => x.id), 'the same tickets, not new ones');
  assert.equal((await s.work()).tasks.items.length, 5);
  await refused(w.call('project.tasks.fanOut', { ...input, title: 'A different request' }, await w.session('erin')), 409);
  await refused(w.call('project.tasks.fanOut', { ...input, requestId: uuid(), parts: [{ title: 'x', after: [3] }] }, await w.session('erin')), 400);
  assert.ok((await s.lines()).some(l => l === 'Created from a request: Plan the checks'));
  assert.ok((await s.lines()).some(l => /^Duplicate request ignored: Plan the checks · .* \$0 extra$/.test(l)));
});

// Spec: MUS-SPEC-13-1400G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400g)
test('The project reports what each accepted outcome cost, what was wasted on sent-back runs, and nothing it cannot back up', async t => {
  if (skip(t)) return;
  const s = await setup(t, 2);
  const a = await s.add('Collect bank statements'), b = await s.add('Export general ledger');
  const empty = (await s.work()).capacity!.outcome;
  assert.deepEqual({ accepted: empty.accepted, per: empty.costPerAcceptedUsd }, { accepted: 0, per: null }, 'no accepted ticket, no figure');
  const l1 = await s.claim() as Claimed; await s.accept(l1); await s.complete(l1, 0.04);
  const l2 = await s.claim() as Claimed; await s.accept(l2); await s.complete(l2, 0.1);
  const done = await s.w.task(s.projectId, l1.task.id);
  await s.w.call('project.tasks.verify', { projectId: s.projectId, id: l1.task.id, revision: done.revision, kind: 'review', notes: 'Checked against the statement.', requestId: uuid() }, s.w.adminSession);
  const back = await s.w.task(s.projectId, l2.task.id);
  await s.w.call('project.tasks.setState', { projectId: s.projectId, id: l2.task.id, revision: back.revision, state: 'todo', reason: 'Show the variance per line.', requestId: uuid() }, s.w.adminSession);
  const o = (await s.work()).capacity!.outcome;
  assert.equal(o.accepted, 1);
  assert.equal(o.costPerAcceptedUsd, 0.04, 'what was spent on the accepted ticket');
  assert.equal(o.loadedCostPerAcceptedUsd, 0.14, 'everything spent on the project, divided by accepted tickets');
  assert.equal(o.wastedUsd, 0.1, 'the run a reviewer sent back');
  assert.equal(o.sentBackTickets, 1);
  assert.ok([a.id, b.id].includes(l1.task.id));
});
