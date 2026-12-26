import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { OPEN_STATUSES, type WorkspaceBadge, type WorkspaceList, type WorkspaceSnapshot } from '../../agent-app/src/shared/domains/paperclip-protocol.ts';
import type { LedgerView } from '../../agent-app/src/shared/domains/paperclip-protocol.ts';
import { skip, workspace, type Workspace } from './worker-harness.ts';

// The workspace the web app draws (sidebar tasks, Tasks, Roster, Inbox, Ledger, Outputs, Budget) comes from commands the desktop runtime answers
// from its own database. A project whose tickets live in PostgreSQL has none there, so every one of those views read zero although the server held
// real tickets, workers and receipts. These tests run the real dispatcher over a real PostgreSQL cluster with a runtime stub that answers
// the way the desktop runtime does for such a project (no tickets, no receipts), and check what the person is told.

const uuid = () => randomUUID();
const usage = (costUsd: number, model = 'fake-model-1') => ({ provider: 'fake', model, inputTokens: 1000, outputTokens: 200, costUsd, durationMs: 1500, synthetic: true });
type Claimed = { leaseId: string; revision: number; task: { id: string } };

/** What the desktop runtime returns for a project with no desktop tickets, receipts or files. */
function runtimeStub() {
  const known: { id: string; name: string }[] = [];
  const zero = { inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, requests: 0 };
  const handlers: Record<string, (input: any) => unknown> = {
    'project.list': () => known.map(p => ({ id: p.id, name: p.name, goal: `Goal of ${p.name}`, archived: false, primaryFolderId: null, folderIds: [] })),
    'project.members.list': () => ({ members: [], settings: undefined }),
    'project.work': () => ({ tasks: { items: [], truncated: false }, activity: { items: [], truncated: false }, dispatching: null, scheduler: { paused: false, autoDispatch: false }, context: {}, decisions: { items: [] }, eventSeq: 0 }),
    'paperclip.snapshot': () => ({ paperclip: null, tasks: [], agents: [{ id: 'user:local', name: 'You', role: 'board', title: 'Owner', model: null, adapter: null, source: 'local', status: 'active', reportsTo: null, lastActiveAt: null, error: null, pausable: false, capabilities: null }],
      projects: known.map(p => ({ id: p.id, name: p.name, status: 'in_progress', description: `Goal of ${p.name}`, source: 'local', repo: null, cwd: null, taskCount: 0, openCount: 0, paused: false, memory: null, org: null })),
      goals: [], runs: [], inbox: [], agentCounts: { active: 0, paused: 0, resumable: { paperclip: 0, local: 0, projects: {} } }, counts: { liveRuns: 0, inbox: 0, failedRuns: 0, openTasks: 0 }, fetchedAt: new Date().toISOString() }),
    'paperclip.dashboard': () => ({ days: [], runs: [], tasksByDay: [], activity: [], spend: { usd: null, pricedTurns: 0, unpricedTurns: 0, since: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString(), source: 'ledger', tokens: 0 }, generatedAt: new Date().toISOString() }),
    'paperclip.badge': () => ({ connected: false, inbox: 0, liveRuns: 0, mail: 0, chatIds: [], company: null, orgs: {} }),
    'paperclip.ledger': () => ({ entries: [], chain: { ok: true, entries: 0, head: '0'.repeat(64), brokenAt: null } }),
    'paperclip.list': (input: { kind: string }) => ({ kind: input.kind, rows: [], note: '' }),
    'models.usage.project': (input: { projectId: string }) => ({ scope: 'project', id: input.projectId, rows: [], totals: zero, costUsd: null, unpricedTokens: 0, incrementalInput: false, updatedAt: null, tasks: [], chats: 0 }),
  };
  return { known, handlers };
}

async function fixture(t: Parameters<typeof skip>[0]) {
  const stub = runtimeStub();
  const w = await workspace(t, undefined, 'postgres', stub.handlers);
  const make = async (name: string, maxActive = 2) => {
    const projectId = await w.project(name);
    stub.known.push({ id: projectId, name });
    const { token, worker } = await w.createWorker(`${name.split(' ')[0]!.toLowerCase()}-runner-1`, [projectId], { maxActive, synthetic: true });
    const owner = { id: worker.serviceUserId };
    const add = (title: string, dependencies: string[] = []) => w.add(projectId, w.adminSession, title, owner, dependencies);
    const claim = async () => (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed;
    const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
    const accept = async (l: Claimed) => assert.equal((await call('worker.ack', { id: l.task.id, revision: l.revision, leaseId: l.leaseId, requestId: uuid() })).status, 200);
    const report = async (l: Claimed, costUsd: number) => { const r = await call('worker.usage', { id: l.task.id, revision: l.revision, leaseId: l.leaseId, requestId: uuid(), usage: usage(costUsd) }); assert.equal(r.status, 200, JSON.stringify(r.body)); };
    const finish = async (l: Claimed, costUsd: number, note: string) => {
      const r = await call('worker.complete', { id: l.task.id, revision: l.revision, leaseId: l.leaseId, requestId: uuid(), entries: [note], usage: usage(costUsd) });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    };
    const expire = (id: string) => w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1`, [id]);
    return { projectId, token, worker, add, claim, accept, report, finish, expire };
  };
  return { w, make };
}

/** One project's whole story: a verified ticket, one in review, one whose worker went silent, one running, one waiting on the silent one. */
async function story(w: Workspace, s: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['make']>>) {
  const one = await s.add('Collect bank statements'), two = await s.add('Export general ledger'), three = await s.add('Post accruals'), four = await s.add('Prepare reconciliation');
  const five = await s.add('Review accrual variances', [three.id]);
  const l1 = await s.claim(); await s.accept(l1); await s.finish(l1, 0.05, 'Update: statements BS-11 and BS-12 collected; the totals agree.');
  const done = await w.task(s.projectId, one.id);
  await w.call('project.tasks.verify', { projectId: s.projectId, id: one.id, revision: done.revision, kind: 'review', notes: 'Checked against the ledger totals.', requestId: uuid() }, w.adminSession);
  const l2 = await s.claim(); await s.accept(l2); await s.finish(l2, 0.03, 'Update: general ledger exported, 1,204 lines.');
  const l3 = await s.claim(); await s.accept(l3); await s.report(l3, 0.02);
  const l4 = await s.claim(); await s.accept(l4); await s.report(l4, 0.01);
  await s.expire(three.id);
  return { one, two, three, four, five };
}

// Spec: MUS-SPEC-13-1257A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1257a)
test("Hosted project snapshot: tickets, worker Roster, live work, review Inbox rows and badge come from the server's tickets", async t => {
  if (skip(t)) return;
  const { w, make } = await fixture(t);
  const s = await make('Quarterly close');
  const k = await story(w, s);

  const snap = await w.call('paperclip.snapshot', {}, w.adminSession) as WorkspaceSnapshot;
  const mine = snap.tasks.filter(x => x.projectId === s.projectId);
  assert.deepEqual(mine.map(x => x.id).sort(), [k.one.id, k.two.id, k.three.id, k.four.id, k.five.id].sort(), 'every ticket of the project is a task');
  const byId = new Map(mine.map(x => [x.id, x]));
  assert.equal(byId.get(k.one.id)!.status, 'done');
  assert.equal(byId.get(k.two.id)!.status, 'in_review');
  assert.equal(byId.get(k.four.id)!.status, 'in_progress');
  assert.equal(byId.get(k.five.id)!.status, 'todo');
  for (const task of mine) assert.equal(task.assigneeLabel, 'quarterly-runner-1', 'the worker owns the ticket, and the row says so');

  const project = snap.projects.find(p => p.id === s.projectId)!;
  assert.equal(project.taskCount, 5);
  assert.equal(project.openCount, mine.filter(x => OPEN_STATUSES.includes(x.status)).length);
  assert.equal(project.name, 'Quarterly close');

  const roster = snap.agents.filter(a => a.projectId === s.projectId);
  assert.equal(roster.length, 1, 'the project Roster holds its worker');
  const worker = roster[0]!;
  assert.equal(worker.name, 'quarterly-runner-1');
  assert.equal(worker.status, 'running', 'a worker with a ticket in progress is running');
  assert.ok(worker.lastActiveAt && Date.now() - Date.parse(worker.lastActiveAt) < 60_000, `its last seen time is real: ${worker.lastActiveAt}`);
  assert.match(worker.title ?? '', /2 tickets at a time/);
  assert.equal(byId.get(k.four.id)!.assigneeId, worker.id, 'the ticket points at the Roster row');
  assert.equal(snap.agents.filter(a => a.id === 'user:local').length, 1, 'You appear once');

  const runs = snap.runs.filter(r => r.taskId && byId.has(r.taskId));
  assert.deepEqual(runs.map(r => [r.taskId, r.status]).sort(), [[k.four.id, 'running'], [k.three.id, 'interrupted']].sort(), 'live work is a running run; the silent worker is an interrupted one');
  assert.equal(runs.every(r => r.agentId === worker.id && r.cancellable === false), true);

  const rows = snap.inbox.filter(i => i.projectId === s.projectId);
  const review = rows.filter(i => i.taskId === k.two.id), lost = rows.filter(i => i.taskId === k.three.id);
  assert.equal(review.length, 1, 'a ticket waiting for review is one Inbox row, not two');
  assert.equal(review[0]!.kind, 'review');
  assert.match(review[0]!.title, /Export general ledger/);
  assert.equal(lost.length, 1);
  assert.equal(lost[0]!.kind, 'blocked');
  assert.match(lost[0]!.why, /quarterly-runner-1 stopped reporting/);
  assert.equal(rows.length, 2, 'only what needs a person: the review and the lost worker');
  assert.deepEqual(snap.counts, { liveRuns: 1, inbox: 2, failedRuns: 0, openTasks: 4 });
  assert.equal(JSON.stringify(snap).includes('Agensh'), false, 'no engine name leaves the server');

  const badge = await w.call('paperclip.badge', {}, w.adminSession) as WorkspaceBadge;
  assert.equal(badge.inbox, 1, 'the badge counts what is urgent: the lost worker (a review is not urgent)');
  assert.equal(badge.liveRuns, 1);
});

// Spec: MUS-SPEC-13-1257F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1257f)
test('Hosted Roster: two workers with the same name are told apart by the tickets they hold', async t => {
  if (skip(t)) return;
  const { w, make } = await fixture(t);
  const s = await make('Quarterly close');
  // New computers can no longer share a name (13-1268A); one created before that rule is what this checks, so the name is set directly.
  const twin = await w.createWorker('quarterly-runner-2', [s.projectId], { maxActive: 2, synthetic: true });
  await w.db.query(`UPDATE hosted_workers SET name='quarterly-runner-1' WHERE id=$1`, [twin.worker.id]);
  const ticket = await s.add('Post accruals');
  const lease = await s.claim(); await s.accept(lease); await s.expire(ticket.id);

  const snap = await w.call('paperclip.snapshot', {}, w.adminSession) as WorkspaceSnapshot;
  const roster = snap.agents.filter(a => a.projectId === s.projectId);
  assert.equal(roster.length, 2);
  const holder = roster.find(a => a.id === `worker:${s.worker.id}`)!, other = roster.find(a => a.id === `worker:${twin.worker.id}`)!;
  assert.equal(holder.status, 'error', 'the worker that went silent holds the ticket');
  assert.equal(other.status, 'idle', 'its namesake does not');
  const run = snap.runs.find(r => r.taskId === ticket.id)!;
  assert.equal(run.agentId, holder.id);
  assert.equal(snap.tasks.find(x => x.id === ticket.id)!.assigneeId, holder.id);
});

// Spec: MUS-SPEC-13-1257B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1257b)
test('Hosted receipts: the Ledger and the project cost report carry what workers reported', async t => {
  if (skip(t)) return;
  const { w, make } = await fixture(t);
  const s = await make('Quarterly close');
  const k = await story(w, s);

  const ledger = await w.call('paperclip.ledger', {}, w.adminSession) as LedgerView;
  const mine = ledger.entries.filter(e => e.projectId === s.projectId);
  assert.equal(mine.length, 4, 'one receipt per usage report');
  assert.deepEqual(mine.map(e => e.taskId).sort(), [k.one.id, k.two.id, k.three.id, k.four.id].sort());
  const entry = (id: string) => mine.find(e => e.taskId === id)!;
  assert.equal(entry(k.one.id).agent, 'quarterly-runner-1');
  assert.equal(entry(k.one.id).model, 'fake-model-1');
  assert.equal(entry(k.one.id).provider, 'fake');
  assert.deepEqual(entry(k.one.id).tokens, { input: 1000, cached: 0, output: 200, reasoning: 0 });
  assert.equal(entry(k.one.id).costUsd, 0.05);
  assert.equal(entry(k.one.id).durationMs, 1500);
  assert.equal(entry(k.one.id).outcome, 'completed');
  assert.equal(entry(k.two.id).outcome, 'completed');
  assert.equal(entry(k.four.id).outcome, 'running');
  assert.equal(entry(k.three.id).outcome, 'interrupted', 'the silent worker reported usage but never finished');
  assert.match(entry(k.one.id).hash ?? '', /^[0-9a-f]{64}$/, 'a hosted receipt carries its link in the server receipt chain (see 13-1269A)');
  assert.equal(entry(k.one.id).chatId, null);
  assert.deepEqual(mine.map(e => e.endedAt), [...mine.map(e => e.endedAt)].sort().reverse(), 'newest first');
  assert.equal(ledger.chain.ok, true);

  const report = await w.call('models.usage.project', { projectId: s.projectId }, w.adminSession) as { costUsd: number | null; totals: { inputTokens: number; outputTokens: number; requests: number }; tasks: { taskId: string; title: string; costUsd: number | null }[]; rows: unknown[] };
  assert.ok(Math.abs((report.costUsd ?? 0) - 0.11) < 1e-9, `the cost is what workers reported: ${report.costUsd}`);
  assert.equal(report.totals.inputTokens, 4000);
  assert.equal(report.totals.outputTokens, 800);
  assert.equal(report.totals.requests, 4);
  assert.deepEqual(report.tasks.map(x => [x.title, x.costUsd]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    [['Collect bank statements', 0.05], ['Export general ledger', 0.03], ['Post accruals', 0.02], ['Prepare reconciliation', 0.01]]);
  assert.equal(report.rows.length, 1, 'one provider and model, one row');
});

// Spec: MUS-SPEC-13-1257G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1257g)
test("Hosted spend: the Budget page's observed spend for a project includes what its workers reported this month", async t => {
  if (skip(t)) return;
  const { w, make } = await fixture(t);
  const s = await make('Quarterly close'), other = await make('Payroll audit');
  await story(w, s); await story(w, other);

  const one = await w.call('paperclip.dashboard', { projectId: s.projectId, utcOffsetMinutes: 0 }, w.adminSession) as { spend: { usd: number | null; pricedTurns: number; tokens: number } };
  assert.equal(one.spend.usd, 0.11, 'only this project\'s four reports');
  assert.equal(one.spend.pricedTurns, 4);
  assert.equal(one.spend.tokens, 4800);
  const all = await w.call('paperclip.dashboard', { utcOffsetMinutes: 0 }, w.adminSession) as { spend: { usd: number | null; pricedTurns: number } };
  assert.equal(all.spend.usd, 0.22, 'the all-projects page adds both');
  assert.equal(all.spend.pricedTurns, 8);
});

// Spec: MUS-SPEC-13-1257C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1257c)
test('Hosted outputs: the Outputs and Activity lists carry what workers handed in', async t => {
  if (skip(t)) return;
  const { w, make } = await fixture(t);
  const s = await make('Quarterly close');
  const k = await story(w, s);

  const outputs = await w.call('paperclip.list', { kind: 'artifacts' }, w.adminSession) as WorkspaceList;
  const mine = outputs.rows.filter(r => r.projectId === s.projectId);
  assert.deepEqual(mine.map(r => r.taskId).sort(), [k.one.id, k.two.id].sort(), 'what was handed in: the two finished tickets');
  const first = mine.find(r => r.taskId === k.one.id)!;
  assert.equal(first.title, 'Collect bank statements');
  assert.match(first.detail, /Quarterly close · .*statements BS-11 and BS-12 collected/);
  assert.equal(first.agent, 'quarterly-runner-1');
  assert.equal(first.status, 'verified');
  assert.equal(mine.find(r => r.taskId === k.two.id)!.status, 'review');
  assert.equal(first.source, 'local');

  const activity = await w.call('paperclip.list', { kind: 'audit' }, w.adminSession) as WorkspaceList;
  const lines = activity.rows.filter(r => r.projectId === s.projectId).map(r => r.title);
  assert.ok(lines.some(l => /^Created: Collect bank statements$/.test(l)), JSON.stringify(lines));
  assert.ok(lines.some(l => /^Completed by quarterly-runner-1: Collect bank statements · cost \$0\.0500$/.test(l)));
  assert.ok(lines.some(l => /^Approved by admin \(independent reviewer\): Collect bank statements$/.test(l)));
  assert.ok(lines.some(l => /^Worker lost, lease expired, completed work kept: quarterly-runner-1 stopped reporting/.test(l)));
});

// Spec: MUS-SPEC-13-1257D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1257d)
test('Hosted snapshot: a member sees only the hosted projects they were granted', async t => {
  if (skip(t)) return;
  const { w, make } = await fixture(t);
  const mine = await make('Quarterly close'), other = await make('Payroll audit');
  await story(w, mine); await story(w, other);
  const mia = await w.person('mia', 'member');
  await w.grant(mine.projectId, mia, 'viewer');
  const session = await w.session('mia');

  const snap = await w.call('paperclip.snapshot', {}, session) as WorkspaceSnapshot;
  assert.deepEqual([...new Set(snap.projects.map(p => p.id))], [mine.projectId]);
  assert.equal(snap.tasks.length, 5);
  assert.equal(snap.tasks.every(x => x.projectId === mine.projectId), true);
  assert.deepEqual([...new Set(snap.agents.filter(a => a.projectId).map(a => a.projectId))], [mine.projectId]);
  assert.equal(JSON.stringify(snap).includes(other.projectId), false, 'nothing of the other project is in the snapshot');
  assert.equal(JSON.stringify(snap).includes('payroll-runner-1'), false);
  assert.equal(snap.counts.openTasks, 4);

  const ledger = await w.call('paperclip.ledger', {}, session) as LedgerView;
  assert.equal(ledger.entries.length, 4);
  assert.equal(ledger.entries.every(e => e.projectId === mine.projectId), true);
  // The Outputs and Activity lists and the sidebar badge answer for a member from the projects they may read alone (13-1281C), so nothing of the other project can leak through them.
  for (const kind of ['artifacts', 'audit'] as const) {
    const list = await w.call('paperclip.list', { kind }, session) as WorkspaceList;
    assert.ok(list.rows.length > 0 && list.rows.every(r => r.projectId === mine.projectId), kind);
    assert.equal(JSON.stringify(list).includes(other.projectId) || JSON.stringify(list).includes('Payroll'), false, `${kind}: nothing of the other project`);
  }
  await assert.rejects(w.call('models.usage.project', { projectId: other.projectId }, session), /read access/i);
  const report = await w.call('models.usage.project', { projectId: mine.projectId }, session) as { costUsd: number | null };
  assert.ok(Math.abs((report.costUsd ?? 0) - 0.11) < 1e-9, 'the granted project\'s cost report carries its workers\' receipts');
  const badge = await w.call('paperclip.badge', {}, session) as WorkspaceBadge;
  assert.equal(JSON.stringify(badge).includes(other.projectId), false);
  assert.equal(badge.liveRuns, 1, 'only the granted project\'s running work');
});

// Spec: MUS-SPEC-13-1257E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1257e)
test('Worker last seen refreshes on every authenticated request, not only on claim', async t => {
  if (skip(t)) return;
  const { w, make } = await fixture(t);
  const s = await make('Quarterly close');
  const gone = await make('Payroll audit');
  const seen = async (id: string) => { const r = await w.db.query('SELECT last_seen FROM hosted_workers WHERE id=$1', [id]); return r.rows[0].last_seen as Date | null; };
  const age = (id: string) => w.db.query(`UPDATE hosted_workers SET last_seen=clock_timestamp()-interval '1 minute' WHERE id=$1`, [id]);
  const fresh = async (id: string, what: string) => { const at = await seen(id); assert.ok(at && Date.now() - at.getTime() < 10_000, `${what} moved last seen to now (was ${at?.toISOString()})`); };
  const inSnapshot = async () => ((await w.call('project.work', { projectId: s.projectId, activityLimit: 1 }, w.adminSession)) as any).capacity.workers[0].lastSeen as string | null;

  assert.equal(await seen(s.worker.id), null, 'a worker that never called has no last seen time');
  assert.equal(await inSnapshot(), null);

  for (const [command, input] of [['worker.me', {}], ['worker.claimNext', { requestId: uuid() }], ['worker.history', { projectId: s.projectId }], ['project.tasks.list', { projectId: s.projectId }]] as const) {
    await age(s.worker.id);
    const answer = await w.worker(s.token, command, input);
    assert.ok(answer.status === 200 || answer.status === 403 || answer.status === 400, `${command} answered ${answer.status}`);
    await fresh(s.worker.id, command === 'project.tasks.list' ? 'a refused command' : command);
  }
  assert.ok(Date.now() - Date.parse((await inSnapshot())!) < 10_000, 'the project read shows the same time');

  // A heartbeat on a held ticket is a request like any other.
  const ticket = await s.add('Collect bank statements');
  const lease = await s.claim(); await s.accept(lease);
  await age(s.worker.id);
  const beat = await w.worker(s.token, 'worker.heartbeat', { projectId: s.projectId, id: ticket.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid() });
  assert.equal(beat.status, 200, JSON.stringify(beat.body));
  await fresh(s.worker.id, 'a heartbeat');

  // At most one write every ten seconds.
  const first = await seen(s.worker.id);
  await w.worker(s.token, 'worker.me', {});
  assert.equal((await seen(s.worker.id))!.getTime(), first!.getTime(), 'two requests inside ten seconds write once');

  // A revoked credential is refused and its time does not move; nobody else's time moves with it.
  await w.call('server.workers.revoke', { id: gone.worker.id }, w.adminSession);
  await age(gone.worker.id);
  const before = await seen(gone.worker.id);
  assert.equal((await w.worker(gone.token, 'worker.me', {})).status, 401);
  assert.equal((await seen(gone.worker.id))!.getTime(), before!.getTime());
});
