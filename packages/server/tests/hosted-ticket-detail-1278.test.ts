import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { WorkspaceTaskDetail } from '../../agent-app/src/shared/domains/paperclip-protocol.ts';
import { skip, workspace } from './worker-harness.ts';

// The web app opens a ticket from the sidebar, the Tasks tab or the Inbox with `paperclip.task { id }` and nothing else. The desktop runtime
// answers that from its own database, which holds none of a PostgreSQL project's tickets, so the page said "That task no longer exists" to
// everyone, the owner included, while the same ticket sat in the sidebar. A real sweep of the hosted web app with six roles found it.

const uuid = () => randomUUID();

async function fixture(t: Parameters<typeof skip>[0]) {
  const known: { id: string; name: string }[] = [];
  const w = await workspace(t, undefined, 'postgres', {
    'project.list': () => known.map(p => ({ id: p.id, name: p.name, goal: `Goal of ${p.name}`, archived: false, primaryFolderId: null, folderIds: [] })),
    'project.members.list': () => ({ members: [], settings: undefined }),
    'project.work': () => ({ tasks: { items: [], truncated: false }, activity: { items: [], truncated: false }, dispatching: null, scheduler: { paused: false, autoDispatch: false }, context: {}, decisions: { items: [] }, eventSeq: 0 }),
    'paperclip.snapshot': () => ({ paperclip: null, tasks: [], agents: [], goals: [], runs: [], inbox: [], agentCounts: { active: 0, paused: 0, resumable: { paperclip: 0, local: 0, projects: {} } }, counts: { liveRuns: 0, inbox: 0, failedRuns: 0, openTasks: 0 }, fetchedAt: new Date().toISOString(),
      projects: known.map(p => ({ id: p.id, name: p.name, status: 'in_progress', description: '', source: 'local', repo: null, cwd: null, taskCount: 0, openCount: 0, paused: false, memory: null, org: null })) }),
    // What the desktop runtime says for an id it does not hold.
    'paperclip.task': () => { throw new Error('That task no longer exists.'); },
  });
  const make = async (name: string) => {
    const projectId = await w.project(name);
    known.push({ id: projectId, name });
    const { token, worker } = await w.createWorker(`${name.split(' ')[0]!.toLowerCase()}-runner-1`, [projectId], { maxActive: 2, synthetic: true });
    const ticket = await w.add(projectId, w.adminSession, `Reconcile PO-1042 in ${name}`, { id: worker.serviceUserId }, [], { acceptance: 'Ordered 50, received 46: explain the 4 missing.' });
    return { projectId, token, ticket };
  };
  return { w, make };
}
// Spec: MUS-SPEC-13-1279A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1279a)

// Spec: MUS-SPEC-13-1278A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1278a)
test('Hosted ticket page: paperclip.task with only an id returns the PostgreSQL ticket in the page shape, for the people who may read it', async t => {
  if (skip(t)) return;
  const { w, make } = await fixture(t);
  const mine = await make('Quarterly close'), other = await make('Payroll audit');
  const run = await w.worker(mine.token, 'worker.claimNext', { requestId: uuid() });
  const lease = run.body.value as { leaseId: string; revision: number; task: { id: string } };
  assert.equal((await w.worker(mine.token, 'worker.ack', { projectId: mine.projectId, id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid() })).status, 200);

  const detail = await w.call('paperclip.task', { id: mine.ticket.id }, w.adminSession) as WorkspaceTaskDetail;
  assert.equal(detail.task.id, mine.ticket.id);
  assert.equal(detail.task.hosted, true, 'the page knows this ticket is a hosted worker ticket');
  assert.match(detail.composerNote ?? '', /worker on this server/, 'the composer note says why a message is not sent');
  assert.equal(detail.addressee, null);
  assert.equal(detail.task.title, 'Reconcile PO-1042 in Quarterly close');
  assert.equal(detail.task.projectId, mine.projectId);
  assert.match(detail.task.key, /^[A-Z]+-\d+$/, 'the page header shows the ticket key');
  assert.equal(detail.task.status, 'in_progress');
  assert.equal(detail.task.assigneeLabel, 'quarterly-runner-1');
  assert.equal(detail.description, 'Ordered 50, received 46: explain the 4 missing.');
  assert.ok(Array.isArray(detail.comments) && Array.isArray(detail.runs) && Array.isArray(detail.cards) && Array.isArray(detail.mentionable));
  assert.equal(detail.runs.length >= 1 && detail.runs[0]!.taskId === mine.ticket.id, true, 'the worker holding the ticket is a run of it');
  assert.equal(JSON.stringify(detail).includes('Agensh'), false);

  // A ticket this server does not hold is still the desktop's to answer.
  await assert.rejects(() => w.call('paperclip.task', { id: uuid() }, w.adminSession), /no longer exists/);

  // A member sees the tickets of the project they were granted, and only those.
  const mia = await w.person('mia', 'member');
  await w.grant(mine.projectId, mia, 'viewer');
  const session = await w.session('mia');
  assert.equal(((await w.call('paperclip.task', { id: mine.ticket.id }, session)) as WorkspaceTaskDetail).task.id, mine.ticket.id);
  await assert.rejects(() => w.call('paperclip.task', { id: other.ticket.id }, session), /(read access|no longer exists|not found)/i);
  await w.person('sam', 'member');
  const sam = await w.session('sam');
  await assert.rejects(() => w.call('paperclip.task', { id: mine.ticket.id }, sam), /(read access|no longer exists|not found)/i);
});

// Spec: MUS-SPEC-13-1278B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1278b)
test('Hosted ticket owner: a ticket owned by a person carries their name for everyone else and "You" for them', async t => {
  if (skip(t)) return;
  const { w, make } = await fixture(t);
  const s = await make('Quarterly close');
  const lea = await w.person('lea', 'member');
  await w.grant(s.projectId, lea, 'editor');
  const mine = await w.add(s.projectId, w.adminSession, 'Approve the PO variance', { id: lea.id });
  const leaSession = await w.session('lea');

  const asAdmin = await w.call('paperclip.task', { id: mine.id }, w.adminSession) as WorkspaceTaskDetail;
  assert.equal(asAdmin.task.assigneeLabel, 'lea', 'the administrator sees whose ticket it is, not "You"');
  const asLea = await w.call('paperclip.task', { id: mine.id }, leaSession) as WorkspaceTaskDetail;
  assert.equal(asLea.task.assigneeLabel, 'You', 'the owner sees "You"');

  const row = async (who: typeof leaSession) => ((await w.call('paperclip.snapshot', {}, who)) as { tasks: { id: string; assigneeLabel: string }[] }).tasks.find(x => x.id === mine.id)!.assigneeLabel;
  assert.equal(await row(w.adminSession), 'lea');
  assert.equal(await row(leaSession), 'You');
});

// Spec: MUS-SPEC-13-1278C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1278c)
test('Hosted project views for members: Outputs, Activity, badge and one project\'s spend answer from the projects they may read, never from the desktop runtime', async t => {
  if (skip(t)) return;
  const known: { id: string; name: string }[] = [];
  const zero = { days: [], runs: [], tasksByDay: [], activity: [], spend: { usd: null, pricedTurns: 0, unpricedTurns: 0, since: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString(), source: 'ledger', tokens: 0 }, generatedAt: new Date().toISOString() };
  const w = await workspace(t, undefined, 'postgres', {
    'project.list': () => known.map(p => ({ id: p.id, name: p.name, goal: '', archived: false, primaryFolderId: null, folderIds: [] })),
    'project.members.list': () => ({ members: [], settings: undefined }),
    'project.work': () => ({ tasks: { items: [], truncated: false }, activity: { items: [], truncated: false }, dispatching: null, scheduler: { paused: false, autoDispatch: false }, context: {}, decisions: { items: [] }, eventSeq: 0 }),
    // What the desktop runtime holds that is not a person's to see: a row of its own and a badge count.
    'paperclip.list': (i: { kind: string }) => ({ kind: i.kind, rows: [{ id: 'desktop-1', title: 'DESKTOP-ONLY row', detail: '', status: null, at: null, source: 'local', projectId: null }], note: '' }),
    'paperclip.badge': () => ({ connected: false, inbox: 7, liveRuns: 3, mail: 2, chatIds: ['desktop-chat'], company: null, orgs: {} }),
    'paperclip.dashboard': () => zero,
  });
  const make = async (name: string) => {
    const projectId = await w.project(name); known.push({ id: projectId, name });
    const { token, worker } = await w.createWorker(`${name.split(' ')[0]!.toLowerCase()}-runner-1`, [projectId], { maxActive: 2, synthetic: true });
    const ticket = await w.add(projectId, w.adminSession, `Finish ${name}`, { id: worker.serviceUserId });
    const l = (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as { leaseId: string; revision: number; task: { id: string } };
    const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
    assert.equal((await call('worker.ack', { id: l.task.id, revision: l.revision, leaseId: l.leaseId, requestId: uuid() })).status, 200);
    const done = await call('worker.complete', { id: l.task.id, revision: l.revision, leaseId: l.leaseId, requestId: uuid(), entries: [`Update: ${name} reconciled.`],
      usage: { provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd: 0.05, durationMs: 1500, synthetic: true } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    return { projectId, ticket };
  };
  const mine = await make('Quarterly close'), other = await make('Payroll audit');
  const eli = await w.person('eli', 'member'); await w.grant(mine.projectId, eli, 'editor');
  await w.person('sam', 'member');
  const [eliS, samS] = [await w.session('eli'), await w.session('sam')];
  type Rows = { rows: { id: string; title: string; projectId?: string | null; taskId?: string | null }[] };

  const admin = await w.call('paperclip.list', { kind: 'artifacts' }, w.adminSession) as Rows;
  assert.ok(admin.rows.some(r => r.title === 'DESKTOP-ONLY row'), 'an administrator still gets the desktop runtime\'s own rows');
  assert.equal(admin.rows.filter(r => r.projectId).length, 2);

  for (const kind of ['artifacts', 'audit'] as const) {
    const rows = ((await w.call('paperclip.list', { kind }, eliS)) as Rows).rows;
    assert.equal(rows.some(r => r.title === 'DESKTOP-ONLY row'), false, `${kind}: nothing from the desktop runtime reaches a member`);
    assert.ok(rows.length > 0 && rows.every(r => r.projectId === mine.projectId), `${kind}: only the granted project's rows: ${JSON.stringify(rows.map(r => r.projectId))}`);
    assert.deepEqual(((await w.call('paperclip.list', { kind }, samS)) as Rows).rows, [], `${kind}: a member with no grant sees nothing`);
  }
  await assert.rejects(() => w.call('paperclip.list', { kind: 'routines' }, eliS), /server-wide data/);

  const badge = await w.call('paperclip.badge', {}, eliS) as { inbox: number; liveRuns: number; mail: number; chatIds: string[] };
  assert.deepEqual([badge.inbox, badge.liveRuns, badge.mail, badge.chatIds], [0, 0, 0, []], 'the desktop runtime\'s counts and chats are not a member\'s');

  const spend = await w.call('paperclip.dashboard', { projectId: mine.projectId }, eliS) as { spend: { usd: number | null } };
  assert.equal(spend.spend.usd, 0.05, 'the project they may read: its own spend');
  await assert.rejects(() => w.call('paperclip.dashboard', { projectId: other.projectId }, eliS), /(access|server-wide)/i);
  await assert.rejects(() => w.call('paperclip.dashboard', {}, eliS), /server-wide data/);
  await assert.rejects(() => w.call('paperclip.dashboard', { projectId: mine.projectId }, samS), /(access|server-wide)/i);
});
