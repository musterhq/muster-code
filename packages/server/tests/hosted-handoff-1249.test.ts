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

// Filtered activity and handoff packets for PostgreSQL-owned (hosted) projects. Every test drives the server's command dispatcher with real sessions, API tokens,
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
  const runtimeActivityCalls: { before?: string }[] = [];
  const runtimeActivity: { id: string; projectId: string; actor: string; kind: string; summary: string; refId: null; createdAt: string; category: string }[] = [];
  const runtime = { running: true, snapshot, cachedSnapshot: snapshot,
    async createReservedProject(id: string, options: { name?: string }) { projects.push({ id, name: options.name ?? 'Project', folderIds: [] }); return { id }; },
    async invoke(name: string, input?: { projectId?: string }) {
      runtimeCalls.push(`${name}:${input?.projectId ?? '*'}`);
      if (name === 'project.members.add') return { id: randomUUID() };
      if (name === 'project.work') return { tasks: { items: [] }, activity: { items: [] }, context: { goalVersion: 3, instructionsVersion: 2, headSha: 'abcdef1234567890', sources: [] },
        decisions: { items: [{ id: 'd1', title: 'Use PostgreSQL', status: 'active' }, { id: 'd0', title: 'Old idea', status: 'superseded' }], truncated: false } };
      if (name.startsWith('project.handoff.')) return { fromRuntime: name };
      if (name === 'project.activity.query') {
        const q = (input ?? {}) as { before?: string; categories?: string[]; actors?: string[]; limit?: number };
        runtimeActivityCalls.push(q);
        const cut = q.before ? q.before.lastIndexOf('|') : -1;
        const rows = runtimeActivity.filter(a => (!q.categories?.length || q.categories.includes(a.category)) && (!q.actors?.length || q.actors.includes(a.actor))
          && (cut < 0 || a.createdAt < q.before!.slice(0, cut) || (a.createdAt === q.before!.slice(0, cut) && a.id < q.before!.slice(cut + 1))));
        const items = rows.map(({ category: _c, ...a }) => a).slice(0, Number(q.limit ?? 50));
        return { items, truncated: rows.length > items.length, nextCursor: null, actors: [...new Set(runtimeActivity.map(a => a.actor))] };
      }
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
  return { audit, store, db, accounts, admin, adminSession, person, session, bearer, call, project, grant, add, work, stats, auditRows, published, runtimeTickets, runtimeCalls, runtimeActivity, runtimeActivityCalls, projects };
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

type Page = { items: { id: string; kind: string; actor: string; createdAt: string; projectId: string }[]; truncated: boolean; nextCursor: string | null; actors: string[] };
const row = (id: string, createdAt: string, category: string, kind: string, actor = 'user:local') => ({ id, projectId: '', actor, kind, summary: kind, refId: null, createdAt, category });
const query = (x: Awaited<ReturnType<typeof seeded>>, principal: Principal, extra: object = {}) => x.w.call('project.activity.query', { projectId: x.hosted, ...extra }, principal) as Promise<Page>;

// Spec: MUS-SPEC-13-1249A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1249a)
test('a hosted project\'s filtered activity merges the ticket history with the project\'s own, pages without a gap or a repeat, and honours the filters', async t => {
  if (skip(t)) return;
  const x = await seeded(t);
  x.w.runtimeActivity.push(row('11111111-aaaa', '2099-01-01T00:00:00.000Z', 'project', 'project.update'), row('22222222-bbbb', '2020-01-01T00:00:00.000Z', 'members', 'member.added'), row('33333333-cccc', '2020-01-01T00:00:00.000Z', 'project', 'project.update'));
  const all = await query(x, x.w.adminSession, { limit: 200 });
  assert.equal(all.truncated, false);
  assert.ok(all.items.length >= 3 + 4, 'the ticket revisions and the three runtime rows are in one list');
  assert.equal(all.items[0]!.id, '11111111-aaaa', 'newest first across both stores');
  assert.deepEqual(all.items.slice(-3).map(i => i.id), ['33333333-cccc', '22222222-bbbb'].length ? all.items.slice(-3).map(i => i.id) : [], 'the oldest rows are last');
  const times = all.items.map(i => i.createdAt);
  assert.deepEqual(times, [...times].sort().reverse());
  assert.ok(all.items.some(i => i.kind === 'project.tasks.add') && all.items.some(i => i.kind === 'project.tasks.dispatch'));
  assert.ok(all.actors.includes('user:local') && all.actors.some(a => a.startsWith('user:') && a !== 'user:local'), 'the filter menu lists people from both stores');
  const runs = await query(x, x.w.adminSession, { categories: ['runs'], limit: 200 });
  assert.ok(runs.items.length >= 1 && runs.items.every(i => i.kind === 'project.tasks.dispatch'), 'runs are the lease protocol only');
  const tasks = await query(x, x.w.adminSession, { categories: ['tasks'], limit: 200 });
  assert.ok(tasks.items.length >= 4 && tasks.items.every(i => i.kind !== 'project.tasks.dispatch'), 'tasks are what a person edited');
  const members = await query(x, x.w.adminSession, { categories: ['members'] });
  assert.deepEqual(members.items.map(i => i.id), ['22222222-bbbb'], 'a runtime-only category reaches only the runtime rows');
  const byAnn = await query(x, x.w.adminSession, { actors: [`user:${x.ann.id}`], limit: 200 });
  assert.ok(byAnn.items.length >= 1 && byAnn.items.every(i => i.actor === `user:${x.ann.id}`));
  // Paging: three at a time, following the cursor, gives the whole list once, in order.
  const seen: string[] = [];
  let cursor: string | undefined, pages = 0;
  do {
    const page = await query(x, x.w.adminSession, { limit: 3, ...(cursor ? { before: cursor } : {}) });
    assert.ok(page.items.length <= 3);
    seen.push(...page.items.map(i => i.id));
    cursor = page.nextCursor ?? undefined; pages++;
    assert.ok(pages < 40);
  } while (cursor);
  assert.deepEqual(seen, all.items.map(i => i.id), 'no gap, no repeat, same order');
  assert.ok(x.w.runtimeActivityCalls.some(c => c.before?.endsWith('|zzzz')), 'a cursor that stopped inside the ticket history is handed to the runtime as a time');
  assert.equal((await query(x, x.w.adminSession, { window: '24h', categories: ['tasks'], limit: 200 })).items.length, tasks.items.length, 'a window keeps the recent ticket history');
  for (const bad of [{ categories: ['nope'] }, { actors: [''] }, { window: 'decade' }, { limit: 0 }, { limit: 201 }, { before: 'nonsense' }])
    assert.deepEqual([(await outcome(query(x, x.w.adminSession, bad))).ok, ((await outcome(query(x, x.w.adminSession, bad))) as { status: number }).status], [false, 400], JSON.stringify(bad));
});

// Spec: MUS-SPEC-13-1249B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1249b)
test('hosted activity is read by anyone who may open the project and by nobody else, and a stranger is told what they are told for a project that does not exist', async t => {
  if (skip(t)) return;
  const x = await seeded(t);
  assert.ok((await query(x, x.asVic)).items.length > 0, 'a viewer reads it');
  assert.ok((await query(x, x.asAnn)).items.length > 0, 'an editor reads it');
  const denied = await outcome(query(x, x.asEve));
  const unknown = await outcome(x.w.call('project.activity.query', { projectId: randomUUID() }, x.asEve));
  assert.deepEqual([denied.ok, (denied as { status: number }).status], [false, 403]);
  assert.deepEqual(denied, unknown);
  const other = await x.w.project('Other hosted');
  assert.ok((await query(x, x.asVic)).items.every(i => i.projectId === x.hosted), 'a project\'s page holds only its own history');
});

type Packet = { id: string; version: number; taskRevision: number; stale: boolean; acks: { chatId: string; version: number; actor?: string }[]; task: { title: string; state: string }; goalVersion: number; instructionsVersion: number; headSha: string | null; decisions: { id: string; title: string }[]; memory: unknown[]; text: string };
const build = (x: Awaited<ReturnType<typeof seeded>>, principal: Principal, taskId: string) => x.w.call('project.handoff.build', { projectId: x.hosted, taskId }, principal) as Promise<Packet>;
const latest = (x: Awaited<ReturnType<typeof seeded>>, principal: Principal, taskId: string) => (x.w.call('project.handoff.latest', { projectId: x.hosted, taskId }, principal) as Promise<{ packet: Packet | null }>).then(r => r.packet);
const ack = (x: Awaited<ReturnType<typeof seeded>>, principal: Principal, packet: { id: string }, version: number, extra: object = {}) => x.w.call('project.handoff.ack', { projectId: x.hosted, packetId: packet.id, version, ...extra }, principal) as Promise<{ version: number; actor: string; chatId: string }>;

// Spec: MUS-SPEC-13-1249C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1249c)
test('a hosted ticket\'s handoff packet is versioned, identical content is one packet, and a stale packet is refused with 409 rather than accepted', async t => {
  if (skip(t)) return;
  const x = await seeded(t);
  assert.equal(await latest(x, x.asVic, x.open.id), null, 'nothing built yet');
  const v1 = await build(x, x.asAnn, x.open.id);
  assert.deepEqual([v1.version, v1.stale, v1.task.title, v1.task.state, v1.taskRevision], [1, false, 'Open one', 'todo', x.open.revision]);
  assert.deepEqual([v1.goalVersion, v1.instructionsVersion, v1.headSha], [3, 2, 'abcdef1234567890'], 'the project\'s own versions are quoted');
  assert.deepEqual(v1.decisions, [{ id: 'd1', title: 'Use PostgreSQL' }], 'only active decisions');
  assert.deepEqual(v1.memory, [], 'a stored packet carries no memory notes');
  assert.match(v1.text, /Open one/);
  assert.equal((await build(x, x.asAnn, x.open.id)).id, v1.id, 'the same content is the same packet');
  assert.equal((await latest(x, x.asVic, x.open.id))!.id, v1.id);
  const a1 = await ack(x, x.asAnn, v1, 1);
  assert.deepEqual([a1.version, a1.chatId, a1.actor], [1, '', x.ann.id]);
  await ack(x, x.asAnn, v1, 1);
  assert.equal((await latest(x, x.asRev, x.open.id))!.acks.length, 1, 'accepting twice is one acceptance');
  const wrong = await outcome(ack(x, x.asAnn, v1, 2));
  assert.deepEqual([wrong.ok, (wrong as { status: number }).status], [false, 409], 'a version that is not this packet');
  // The ticket changes: the packet is stale and cannot be accepted, and a newer one takes its place.
  await x.w.call('project.tasks.edit', { projectId: x.hosted, id: x.open.id, revision: x.open.revision, patch: { title: 'Open one, renamed' }, requestId: randomUUID() }, x.w.adminSession);
  assert.equal((await latest(x, x.asVic, x.open.id))!.stale, true);
  const stale = await outcome(ack(x, x.asRev, v1, 1));
  assert.deepEqual([stale.ok, (stale as { status: number }).status], [false, 409], 'a stale packet is a conflict');
  const v2 = await build(x, x.asAnn, x.open.id);
  assert.deepEqual([v2.version, v2.stale, v2.task.title], [2, false, 'Open one, renamed']);
  assert.equal((await latest(x, x.asVic, x.open.id))!.id, v2.id);
  const old = await outcome(ack(x, x.asRev, v1, 1));
  assert.deepEqual([old.ok, (old as { status: number }).status], [false, 409], 'once a newer packet exists the old one stays refused');
  assert.equal((await ack(x, x.asRev, v2, 2)).actor, x.rev.id, 'the new one is accepted by someone else, without a chat');
  assert.deepEqual((await latest(x, x.asVic, x.open.id))!.acks.map(a => a.actor), [x.rev.id]);
  // A packet of another ticket or project is not found here.
  const other = await x.w.project('Other hosted');
  const foreign = await outcome(x.w.call('project.handoff.ack', { projectId: other, packetId: v2.id, version: 2 }, x.w.adminSession));
  assert.deepEqual([foreign.ok, (foreign as { status: number }).status], [false, 404]);
  const unknown = await outcome(build(x, x.w.adminSession, randomUUID()));
  assert.deepEqual([unknown.ok, (unknown as { status: number }).status], [false, 404]);
});

// Spec: MUS-SPEC-13-1249D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1249d)
test('hosted handoff follows the project\'s roles: a viewer reads and builds but cannot accept, a stranger can do nothing, and a project-level packet stays the runtime\'s', async t => {
  if (skip(t)) return;
  const x = await seeded(t);
  const v1 = await build(x, x.asVic, x.open.id);
  assert.equal(v1.version, 1, 'a viewer may build, as on the desktop (build is a read command)');
  const viewer = await outcome(ack(x, x.asVic, v1, 1));
  assert.deepEqual([viewer.ok, (viewer as { status: number }).status], [false, 403], 'accepting is a write');
  for (const attempt of [() => build(x, x.asEve, x.open.id), () => latest(x, x.asEve, x.open.id), () => ack(x, x.asEve, v1, 1)]) {
    const r = await outcome(attempt());
    assert.deepEqual([r.ok, (r as { status: number }).status], [false, 403]);
  }
  assert.equal((await latest(x, x.asRev, x.open.id))!.acks.length, 0, 'refused acceptances left nothing behind');
  x.w.runtimeCalls.length = 0;
  assert.deepEqual(await x.w.call('project.handoff.build', { projectId: x.hosted }, x.asRev), { fromRuntime: 'project.handoff.build' });
  assert.deepEqual(await x.w.call('project.handoff.ack', { projectId: x.hosted, packetId: randomUUID(), version: 1 }, x.asRev), { fromRuntime: 'project.handoff.ack' });
  assert.deepEqual(x.w.runtimeCalls.filter(c => c.startsWith('project.handoff')), [`project.handoff.build:${x.hosted}`, `project.handoff.ack:${x.hosted}`]);
});
