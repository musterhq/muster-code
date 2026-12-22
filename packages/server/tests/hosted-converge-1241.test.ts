import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Client } from 'pg';
import { filterEvent, accessView } from '../src/access.ts';
import { Accounts, type Principal } from '../src/auth/accounts.ts';
import { AuditLog } from '../src/audit.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import type { ProjectStats, ProjectTaskView } from '../../agent-app/src/shared/domains/projects-protocol.ts';

// Convergence of PostgreSQL-owned (hosted) projects onto the one read model every client uses: dashboard counts, the change feed,
// export, the decision trail and the live push. Every test drives the server's command dispatcher with real sessions, API tokens,
// grants and the tamper-evident audit chain on a real temporary PostgreSQL cluster. The agent runtime is a stub that behaves like
// the desktop runtime for projects it owns (it counts nothing for a hosted project); no model runs and nothing external is contacted.
// NOT covered: a real WebSocket client receiving the push (the member filter is the server's own filterEvent, called directly).

function cluster(t: TestContext) {
  const dir = mkdtempSync('/tmp/muster-pg-converge-');
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, ['-D', join(dir, 'data'), ...args], { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir } });
  run('initdb', '-A', 'trust', '-U', 'fixture', '-E', 'UTF8', '--no-sync');
  run('pg_ctl', '-l', join(dir, 'log'), '-o', `-h '' -k ${dir}`, '-w', 'start');
  t.after(() => { run('pg_ctl', '-m', 'fast', '-w', 'stop'); rmSync(dir, { recursive: true, force: true }); });
  return `postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}`;
}
const skip = (t: TestContext) => spawnSync('initdb', ['--version']).error || process.getuid?.() === 0 ? (t.skip('requires non-root PostgreSQL'), true) : false;

const empty = (): ProjectStats => ({ states: {}, byDay: [], runsByDay: [], activity: [] });
type Seen = { ok: true; value: unknown } | { ok: false; status: number };
const outcome = (p: Promise<unknown>): Promise<Seen> => p.then(value => ({ ok: true as const, value }), (e: { status?: number }) => ({ ok: false as const, status: Number(e.status) }));

async function workspace(t: TestContext) {
  const url = cluster(t);
  const store = await openServerStore(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  t.after(async () => { await db.end().catch(() => undefined); await store.close(); });
  const projects: { id: string; name: string; folderIds: string[] }[] = [];
  // The desktop runtime counts what it owns: here, two open tickets in the project "Plain" and one activity line.
  const runtimeTickets: Record<string, number> = {};
  const snapshot = () => ({ projects, folders: [], chats: [], version: 1 });
  const runtimeCalls: string[] = [];
  const runtime = { running: true, snapshot, cachedSnapshot: snapshot,
    async createReservedProject(id: string, options: { name?: string }) { projects.push({ id, name: options.name ?? 'Project', folderIds: [] }); return { id }; },
    async invoke(name: string, input?: { projectId?: string }) {
      runtimeCalls.push(`${name}:${input?.projectId ?? '*'}`);
      if (name === 'project.members.add') return { id: randomUUID() };
      if (name === 'project.work') return { tasks: { items: [] }, activity: { items: [] } };
      if (name === 'project.stats') {
        const ids = input?.projectId ? [input.projectId] : projects.map(p => p.id);
        const n = ids.reduce((sum, id) => sum + (runtimeTickets[id] ?? 0), 0);
        return { ...empty(), states: n ? { todo: n } : {},
          activity: ids.filter(id => runtimeTickets[id]).map(id => ({ id: `run:${id}`, projectId: id, actor: 'user:x', kind: 'task.add', summary: `Plain ticket in ${id}`, refId: null, createdAt: '2026-01-01T00:00:00.000Z', projectName: 'x' })) };
      }
      if (name === 'project.export') return { schemaVersion: 2, exportedAt: 'now', project: { id: input?.projectId }, folders: [], chats: { items: [], truncated: false },
        tasks: { items: [], truncated: false }, decisions: { items: [{ id: 'd1', title: 'Use PostgreSQL' }], truncated: false }, activity: { items: [{ id: 'rt:1', projectId: input?.projectId, actor: 'user:x', kind: 'project.update', summary: 'Renamed', refId: null, createdAt: '2020-01-01T00:00:00.000Z' }], truncated: false } };
      throw Error(`runtime fallback: ${name}`);
    } };
  const audit = new AuditLog(store);
  const accounts = new Accounts(store, audit);
  const password = randomUUID();
  const admin = await accounts.initOwner({ username: 'admin', password });
  const person = async (username: string, role: 'member' | 'viewer') => {
    const invite = await accounts.createInvite(admin, { role });
    return accounts.acceptInvite(invite.token, { username, password });
  };
  const session = async (username: string) => (await accounts.authenticateSession((await accounts.login(username, password)).sessionToken))!;
  const bearer = async (user: Awaited<ReturnType<typeof person>>) => (await accounts.authenticateToken((await accounts.createToken(user, { name: `${user.username}-agent` })).token))! as Principal;
  const published: Array<Record<string, unknown>> = [];
  const call = (command: string, input: object, principal: Principal) =>
    dispatch({ store, runtime, audit, accounts, bumpAccess() {}, publish: (event: Record<string, unknown>) => { published.push(event); } } as unknown as RpcContext, principal, command, input);
  const adminSession = await session('admin');
  const project = async (name: string, storage: 'postgres' | 'runtime' = 'postgres') => {
    if (storage === 'runtime') { const id = randomUUID(); projects.push({ id, name, folderIds: [] }); return id; }
    return (await call('project.create', { name, taskStorage: 'postgres', goal: '', folderIds: [] }, adminSession) as { id: string }).id;
  };
  const grant = (projectId: string, user: { id: string }, role: 'editor' | 'viewer') => store.setProjectAccess({ projectId, userId: user.id, role, memberId: null, createdAt: '', grantedBy: admin.id });
  const add = (projectId: string, principal: Principal, title: string, owner: { id: string }, acceptance = '') =>
    call('project.tasks.add', { projectId, title, acceptance, dependencies: [], owner: { kind: 'user', id: owner.id }, requestId: randomUUID() }, principal) as Promise<ProjectTaskView>;
  type Lease = { leaseId: string };
  /** claim, accept once, finish with evidence: what a worker does for one ticket. */
  const work = async (projectId: string, agent: Principal, ticket: ProjectTaskView, entries: string[]) => {
    const key = { projectId, id: ticket.id, revision: ticket.revision };
    const lease = await call('project.tasks.dispatch', { ...key, action: 'claim', requestId: randomUUID() }, agent) as Lease;
    await call('project.tasks.dispatch', { ...key, leaseId: lease.leaseId, action: 'ack', requestId: randomUUID() }, agent);
    return (await call('project.tasks.dispatch', { ...key, leaseId: lease.leaseId, action: 'complete', entries, requestId: randomUUID() }, agent) as { task: ProjectTaskView }).task;
  };
  const stats = (principal: Principal, input: object = {}) => call('project.stats', input, principal) as Promise<ProjectStats>;
  const auditRows = async (action: string) => (await store.listAudit(500)).filter(e => e.action === action);
  return { audit, store, db, accounts, admin, adminSession, person, session, bearer, call, project, grant, add, work, stats, auditRows, published, runtimeTickets, runtimeCalls, projects };
}
type World = Awaited<ReturnType<typeof workspace>>;

/** A hosted project with tickets in four states, worked by `ann` and reviewed by `rev`, plus a viewer and a stranger. */
async function seeded(t: TestContext) {
  const w = await workspace(t);
  const ann = await w.person('ann', 'member'), rev = await w.person('rev', 'member'), vic = await w.person('vic', 'viewer'), eve = await w.person('eve', 'member');
  const hosted = await w.project('Receiving');
  for (const [u, role] of [[ann, 'editor'], [rev, 'editor'], [vic, 'viewer']] as const) await w.grant(hosted, u, role);
  const asAnn = await w.bearer(ann), asRev = await w.session('rev'), asVic = await w.session('vic'), asEve = await w.session('eve');
  const open = await w.add(hosted, w.adminSession, 'Open one', ann);
  await w.add(hosted, w.adminSession, 'Open two', ann);
  const verifiedFirst = await w.work(hosted, asAnn, await w.add(hosted, w.adminSession, 'Compare receiving', ann, 'Short deliveries listed.'), ['Compared 50 ordered with 46 received: 4 outstanding.']);
  const inReview = await w.work(hosted, asAnn, await w.add(hosted, w.adminSession, 'Check invoice', ann), ['Matched invoice lines to the goods receipt.']);
  const decide = (principal: Principal, ticket: ProjectTaskView, decision: 'approve' | 'request_changes', note = 'Matches the delivery notes.') =>
    w.call('project.tasks.decide', { projectId: hosted, id: ticket.id, decision, revision: ticket.revision, note }, principal);
  return { w, ann, rev, vic, eve, hosted, asAnn, asRev, asVic, asEve, open, verifiedFirst, inReview, decide };
}

const total = (s: ProjectStats) => Object.values(s.states).reduce((a, b) => a + (b ?? 0), 0);

// Spec: MUS-SPEC-13-1241A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1241a)
test('the dashboard counts a PostgreSQL project\'s tickets by state, and a project that is archived is not counted', async t => {
  if (skip(t)) return;
  const x = await seeded(t);
  await x.decide(x.asRev, x.verifiedFirst, 'approve');
  const scoped = await x.w.stats(x.w.adminSession, { projectId: x.hosted });
  assert.deepEqual(scoped.states, { todo: 2, review: 1, verified: 1 }, 'the four tickets, in their real states');
  assert.equal(scoped.byDay.reduce((n, r) => n + r.count, 0), 4, 'each ticket is counted once on the day it last changed');
  assert.equal(scoped.runsByDay.reduce((n, r) => n + r.count, 0), 2, 'two worker runs finished');
  assert.ok(scoped.runsByDay.every(r => r.status === 'completed'));
  assert.ok(scoped.activity.length >= 4 && scoped.activity.every(a => a.projectId === x.hosted && a.projectName === 'Receiving'), 'recent changes carry the project name');
  const plain = await x.w.project('Plain', 'runtime');
  x.w.runtimeTickets[plain] = 3;
  const all = await x.w.stats(x.w.adminSession);
  assert.equal(all.states.todo, 5, 'the dashboard adds the desktop-owned tickets to the hosted ones');
  assert.equal(total(all), 7);
  assert.ok(all.activity.some(a => a.projectId === plain) && all.activity.some(a => a.projectId === x.hosted), 'both feeds appear in one list');
  await x.w.store.hostedTasks!.setPaused(x.hosted, true);
  assert.equal(total(await x.w.stats(x.w.adminSession, { projectId: x.hosted })), 0, 'an archived project counts as it does on the desktop');
  assert.equal(total(await x.w.stats(x.w.adminSession)), 3, 'and drops out of the total');
});

// Spec: MUS-SPEC-13-1241B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1241b)
test('a member\'s dashboard and a project\'s counts show only the projects that person was granted', async t => {
  if (skip(t)) return;
  const x = await seeded(t);
  const secret = await x.w.project('Secret hosted');
  await x.w.grant(secret, x.ann, 'editor');
  await x.w.add(secret, x.w.adminSession, 'Hidden ticket', x.ann);
  const plain = await x.w.project('Plain', 'runtime');
  x.w.runtimeTickets[plain] = 3;
  const mine = await x.w.stats(x.asRev);
  assert.equal(total(mine), 4, 'the member sees their project\'s four tickets and nothing of the other two projects');
  assert.ok(mine.activity.every(a => a.projectId === x.hosted), 'and no activity line from a project they cannot open');
  assert.equal(total(await x.w.stats(x.asVic)), 4, 'a viewer sees the same counts');
  assert.equal(total(await x.w.stats(x.asEve)), 0, 'a member with no grant sees an empty dashboard, not the server\'s totals');
  assert.equal(total(await x.w.stats(x.w.adminSession)), 4 + 1 + 3, 'an administrator sees every project');
  const denied = await outcome(x.w.stats(x.asEve, { projectId: x.hosted }));
  const unknown = await outcome(x.w.stats(x.asEve, { projectId: randomUUID() }));
  assert.deepEqual([denied.ok, (denied as { status: number }).status], [false, 403]);
  assert.deepEqual(denied, unknown, 'a stranger is told the same thing for a project that exists and one that never did');
});

// Spec: MUS-SPEC-13-1241C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1241c)
test('a PostgreSQL project has a replayable change feed: a cursor returns only what is newer, a viewer may read it, a stranger may not', async t => {
  if (skip(t)) return;
  const x = await seeded(t);
  const feed = (principal: Principal, after: number, extra: object = {}) =>
    x.w.call('project.events', { projectId: x.hosted, after, ...extra }, principal) as Promise<{ events: { seq: number; projectId: string; taskId: string; at: string }[]; latest: number; reset: boolean; more: boolean }>;
  const first = await feed(x.asVic, 0);
  assert.equal(first.reset, false);
  assert.equal(first.events.length, first.latest, 'one event for each saved revision since the project began');
  assert.ok(first.latest >= 6, 'four tickets, two finished runs');
  assert.deepEqual(first.events.map(e => e.seq), first.events.map((_, i) => i + 1), 'sequence numbers are dense and in order');
  assert.ok(first.events.every(e => e.projectId === x.hosted && /^[0-9a-f-]{36}$/.test(e.taskId) && !Number.isNaN(Date.parse(e.at))));
  const page = await feed(x.asRev, 0, { limit: 2 });
  assert.deepEqual([page.events.length, page.more], [2, true], 'a page is bounded and says more follows');
  const caught = await feed(x.asRev, first.latest);
  assert.deepEqual([caught.events.length, caught.reset, caught.more, caught.latest], [0, false, false, first.latest]);
  await x.decide(x.asRev, x.inReview, 'approve');
  const later = await feed(x.asRev, first.latest);
  assert.deepEqual(later.events.map(e => [e.seq, e.taskId]), [[first.latest + 1, x.inReview.id]], 'only the decision is new');
  const ahead = await feed(x.asRev, first.latest + 50);
  assert.deepEqual([ahead.reset, ahead.events.length], [true, 0], 'a cursor ahead of the server asks the client to reload');
  const strangers = await Promise.all([outcome(feed(x.asEve, 0)), outcome(x.w.call('project.events', { projectId: randomUUID(), after: 0 }, x.asEve))]);
  assert.deepEqual(strangers.map(s => [s.ok, (s as { status: number }).status]), [[false, 403], [false, 403]], 'a stranger cannot tell a project that exists from one that does not');
  assert.equal((await outcome(feed(x.asRev, -1))).ok, false, 'a bad cursor is refused');
});

// Spec: MUS-SPEC-13-1241D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1241d)
test('each human decision on a PostgreSQL ticket is one audit-chain entry naming who decided and which ticket, and a replay adds nothing', async t => {
  if (skip(t)) return;
  const x = await seeded(t);
  const before = (await x.w.auditRows('project.task.decision')).length;
  await x.decide(x.asRev, x.verifiedFirst, 'approve');
  await x.decide(x.asRev, x.verifiedFirst, 'approve');
  await x.decide(x.asRev, x.inReview, 'request_changes', 'Two lines do not match the receipt.');
  const rows = (await x.w.auditRows('project.task.decision')).slice(before);
  assert.equal(rows.length, 2, 'two decisions, the replay is not a third');
  const byTicket = new Map(rows.map(r => [r.target, r]));
  const approved = byTicket.get(`task:${x.verifiedFirst.id}`)!, sent = byTicket.get(`task:${x.inReview.id}`)!;
  assert.deepEqual([approved.actor, approved.detail.decision, approved.detail.projectId, approved.detail.revision], [x.rev.id, 'approved', x.hosted, x.verifiedFirst.revision + 1]);
  assert.deepEqual([sent.actor, sent.detail.decision], [x.rev.id, 'changes_requested']);
  assert.ok(!JSON.stringify(rows).includes('Two lines do not match'), 'the note text stays out of the audit chain');
  // A refused decision (the worker approving their own work, a viewer) changes nothing and leaves no entry.
  const refused = await Promise.all([outcome(x.decide(x.asVic, x.open, 'approve')), outcome(x.decide(await x.w.session('ann'), x.inReview, 'approve'))]);
  assert.ok(refused.every(r => !r.ok));
  assert.equal((await x.w.auditRows('project.task.decision')).length, before + 2, 'refusals are not decisions');
  // The dispatcher's own verify path (an API client that speaks the lease protocol, not the phone commands) is audited the same way.
  const direct = await x.w.work(x.hosted, x.asAnn, await x.w.add(x.hosted, x.w.adminSession, 'Third', x.ann), ['Compared 3 ordered with 3 received: none outstanding.']);
  const requestId = randomUUID();
  const verify = () => x.w.call('project.tasks.verify', { projectId: x.hosted, id: direct.id, revision: direct.revision, kind: 'review', notes: 'Matches the goods receipt.', requestId }, x.asRev);
  await verify(); await verify();
  assert.equal((await x.w.auditRows('project.task.decision')).filter(r => r.target === `task:${direct.id}`).length, 1);
  assert.equal((await x.w.audit.verify()).ok, true, 'the chain is still intact');
});

// Spec: MUS-SPEC-13-1241E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1241e)
test('an administrator exports a PostgreSQL project with its real tickets and history; a stranger cannot', async t => {
  if (skip(t)) return;
  const x = await seeded(t);
  await x.decide(x.asRev, x.verifiedFirst, 'approve');
  const out = await x.w.call('project.export', { projectId: x.hosted }, x.w.adminSession) as { schemaVersion: number; tasks: { items: ProjectTaskView[]; truncated: boolean }; activity: { items: { kind: string }[] }; decisions: { items: unknown[] } };
  assert.equal(out.schemaVersion, 2);
  assert.deepEqual(out.tasks.items.map(i => i.title).sort(), ['Check invoice', 'Compare receiving', 'Open one', 'Open two']);
  assert.equal(out.tasks.items.find(i => i.title === 'Compare receiving')!.state, 'verified');
  assert.equal(out.decisions.items.length, 1, 'project decisions the desktop runtime owns are still in it');
  assert.ok(out.activity.items.some(a => a.kind === 'project.tasks.verify') && out.activity.items.some(a => a.kind === 'project.update'), 'ticket history and project history are in one list');
  const sorted = out.activity.items.map(a => (a as unknown as { createdAt: string }).createdAt);
  assert.deepEqual(sorted, [...sorted].sort().reverse(), 'newest first');
  assert.equal((await x.w.call('project.export', { projectId: x.hosted }, x.asVic) as { tasks: { items: unknown[] } }).tasks.items.length, 4, 'a viewer reads exactly what the project page shows them');
  assert.equal((await outcome(x.w.call('project.export', { projectId: x.hosted }, x.asEve))).ok, false, 'a stranger cannot export');
  // Handoff is a different thing: it builds a packet for a chat run, and a hosted ticket is worked by a worker, not a chat.
  const hand = await outcome(x.w.call('project.handoff.build', { projectId: x.hosted, taskId: x.open.id }, x.w.adminSession));
  assert.deepEqual([hand.ok, (hand as { status: number }).status], [false, 409]);
});

// Spec: MUS-SPEC-13-1241F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1241f)
test('a ticket change publishes one project event after it commits, only to people who can open that project', async t => {
  if (skip(t)) return;
  const x = await seeded(t);
  x.w.published.length = 0;
  const ticket = await x.w.add(x.hosted, x.w.adminSession, 'Fresh', x.ann);
  assert.deepEqual(x.w.published.map(e => [e.type, e.projectId, e.taskId]), [['projectChanged', x.hosted, ticket.id]]);
  assert.equal(x.w.published[0]!.seq, undefined, 'a hosted event carries no runtime cursor number');
  x.w.published.length = 0;
  const key = { projectId: x.hosted, id: ticket.id, revision: ticket.revision };
  await outcome(x.w.call('project.tasks.dispatch', { ...key, action: 'claim', requestId: randomUUID() }, x.asEve));
  await outcome(x.w.call('project.tasks.edit', { ...key, patch: { title: 'Nope' }, requestId: randomUUID() }, x.asVic));
  assert.deepEqual(x.w.published, [], 'a refused change publishes nothing');
  const requestId = randomUUID();
  const edit = () => x.w.call('project.tasks.edit', { ...key, patch: { title: 'Fresh, renamed' }, requestId }, x.w.adminSession);
  await edit(); await edit();
  assert.equal(x.w.published.length, 1, 'a replay is not a second change');
  const lease = await x.w.call('project.tasks.dispatch', { ...key, revision: key.revision + 1, action: 'claim', requestId: randomUUID() }, x.asAnn) as { leaseId: string };
  assert.ok(lease.leaseId);
  assert.equal(x.w.published.length, 2, 'a claim changes who is working on it, so it is announced too');
  const event = x.w.published[0] as never;
  const snapshot = { projects: [], folders: [], chats: [], version: 1 };
  const view = (id: string, role: 'editor' | 'viewer' | null) => accessView({ id, role: 'member' } as never, role ? [{ projectId: x.hosted, role }] : [], new Map());
  assert.ok(filterEvent(view(x.rev.id, 'editor'), event, snapshot as never), 'an editor is told');
  assert.ok(filterEvent(view(x.vic.id, 'viewer'), event, snapshot as never), 'a viewer is told');
  assert.equal(filterEvent(view(x.eve.id, null), event, snapshot as never), null, 'a person without access hears nothing');
});
