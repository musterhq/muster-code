import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Client } from 'pg';
import { Accounts, type Principal } from '../src/auth/accounts.ts';
import { AuditLog } from '../src/audit.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import { keyPrefixOf } from '../../agent-app/src/shared/domains/project-team-protocol.ts';
import type { ProjectTaskView } from '../../agent-app/src/shared/domains/projects-protocol.ts';

// Item 1c: the same ticket identity on every surface, and deep links that respect access.
// These tests drive the hosted (PostgreSQL) task chain as every client does: through the server's
// command dispatcher, with real sessions, API tokens and project grants on a real temporary
// database. The agent runtime is a stub, so nothing real is sent and no model runs.
// What is NOT covered here: untagged-message routing to the lead and the lead's choice of
// specialists (desktop SQLite runtime; see group-delegation.test.ts).

function cluster(t: TestContext) {
  const dir = mkdtempSync('/tmp/muster-ticket-ids-');
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, ['-D', join(dir, 'data'), ...args],
    { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir } });
  run('initdb', '-A', 'trust', '-U', 'fixture', '-E', 'UTF8', '--no-sync');
  run('pg_ctl', '-l', join(dir, 'log'), '-o', `-h '' -k ${dir}`, '-w', 'start');
  t.after(() => { run('pg_ctl', '-m', 'fast', '-w', 'stop'); rmSync(dir, { recursive: true, force: true }); });
  return `postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}`;
}

async function workspace(t: TestContext) {
  const url = cluster(t);
  const store = await openServerStore(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  t.after(async () => { await db.end().catch(() => undefined); await store.close(); });
  const projects: { id: string; folderIds: string[] }[] = [];
  const snapshot = () => ({ projects, folders: [], chats: [], version: 1 });
  const runtime = { running: true, snapshot, cachedSnapshot: snapshot,
    async createReservedProject(id: string) { projects.push({ id, folderIds: [] }); return { id }; },
    async invoke(name: string) {
      if (name === 'project.members.add') return { id: randomUUID() };
      if (name === 'project.work') return { tasks: { items: [] }, activity: { items: [] } };
      throw Error(`runtime fallback: ${name}`);
    } };
  const accounts = new Accounts(store, new AuditLog(store));
  const password = randomUUID();
  const admin = await accounts.initOwner({ username: 'admin', password });
  const person = async (username: string, role: 'member' | 'viewer') => {
    const invite = await accounts.createInvite(admin, { role });
    return accounts.acceptInvite(invite.token, { username, password });
  };
  const session = async (username: string) => (await accounts.authenticateSession((await accounts.login(username, password)).sessionToken))!;
  const bearer = async (user: Awaited<ReturnType<typeof person>>) => (await accounts.authenticateToken((await accounts.createToken(user, { name: `${user.username}-agent` })).token))! as Principal;
  const call = (command: string, input: object, principal: Principal) =>
    dispatch({ store, runtime, audit: new AuditLog(store), bumpAccess() {} } as unknown as RpcContext, principal, command, input);
  const adminSession = await session('admin');
  const projectId = (await call('project.create', { name: 'Fixture', taskStorage: 'postgres', goal: '', folderIds: [] }, adminSession) as { id: string }).id;
  const grant = (user: { id: string }, role: 'editor' | 'viewer') => store.setProjectAccess({ projectId, userId: user.id, role, memberId: null, createdAt: '', grantedBy: admin.id });
  const task = (id: string, principal: Principal) => call('project.tasks.get', { projectId, id }, principal) as Promise<ProjectTaskView>;
  const add = (principal: Principal, title: string, owner: { id: string }, dependencies: string[] = [], acceptance = '') =>
    call('project.tasks.add', { projectId, title, acceptance, dependencies, owner: { kind: 'user', id: owner.id }, requestId: randomUUID() }, principal) as Promise<ProjectTaskView>;
  type Lease = { phase: string; leaseId: string; revision: number };
  /** claim, accept once, finish with evidence: what a worker does for one ticket. */
  const work = async (agent: Principal, ticket: ProjectTaskView, entries: string[]) => {
    const key = { projectId, id: ticket.id, revision: ticket.revision };
    const lease = await call('project.tasks.dispatch', { ...key, action: 'claim', requestId: randomUUID() }, agent) as Lease;
    await call('project.tasks.dispatch', { ...key, leaseId: lease.leaseId, action: 'ack', requestId: randomUUID() }, agent);
    return call('project.tasks.dispatch', { ...key, leaseId: lease.leaseId, action: 'complete', entries, requestId: randomUUID() }, agent) as Promise<{ phase: string; task: ProjectTaskView }>;
  };
  const decide = (principal: Principal, ticket: ProjectTaskView, notes: string, requestId: string = randomUUID()) =>
    call('project.tasks.verify', { projectId, id: ticket.id, revision: ticket.revision, kind: 'review', notes, requestId }, principal) as Promise<ProjectTaskView>;
  const changes = (principal: Principal, ticket: ProjectTaskView, reason: string, requestId: string = randomUUID()) =>
    call('project.tasks.setState', { projectId, id: ticket.id, revision: ticket.revision, state: 'todo', reason, requestId }, principal) as Promise<ProjectTaskView>;
  return { store, db, accounts, admin, adminSession, projectId, person, session, bearer, call, grant, task, add, work, decide, changes };
}

const skip = (t: TestContext) => spawnSync('initdb', ['--version']).error || process.getuid?.() === 0 ? (t.skip('requires non-root PostgreSQL'), true) : false;


type Seen = { ok: true; value: unknown } | { ok: false; status: number; code: string; message: string };
const outcome = (p: Promise<unknown>): Promise<Seen> => p.then(value => ({ ok: true as const, value }),
  (e: { status?: number; code?: string; message?: string }) => ({ ok: false as const, status: Number(e.status), code: String(e.code), message: String(e.message) }));

// Spec: MUS-SPEC-12-1228A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1228a)
test('one ticket keeps one id and one number on every read, through edits and request replays', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const first = await w.add(w.adminSession, 'First ticket', w.admin);
  const second = await w.add(w.adminSession, 'Second ticket', w.admin);
  assert.match(first.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual([first.seq, second.seq], [1, 2]);
  assert.notEqual(first.id, second.id);

  const requestId = randomUUID();
  const patch = { title: 'First ticket (renamed)' };
  const edited = await w.call('project.tasks.edit', { projectId: w.projectId, id: first.id, revision: first.revision, patch, requestId }, w.adminSession) as ProjectTaskView;
  const replay = await w.call('project.tasks.edit', { projectId: w.projectId, id: first.id, revision: first.revision, patch, requestId }, w.adminSession) as ProjectTaskView;
  assert.equal(edited.revision, first.revision + 1);
  assert.deepEqual([replay.id, replay.seq, replay.revision], [first.id, 1, edited.revision], 'a replay returns the same ticket and makes no new revision');

  const viaGet = await w.task(first.id, w.adminSession);
  const list = await w.call('project.tasks.list', { projectId: w.projectId }, w.adminSession) as { items: ProjectTaskView[] };
  const work = await w.call('project.work', { projectId: w.projectId }, w.adminSession) as { tasks: { items: ProjectTaskView[] } };
  const activity = await w.call('project.activity.list', { projectId: w.projectId }, w.adminSession) as { items: { kind: string; refId: string }[] };
  for (const [surface, row] of [['get', viaGet], ['list', list.items.find(x => x.title === patch.title)], ['work', work.tasks.items.find(x => x.title === patch.title)]] as const) {
    assert.ok(row, `${surface} shows the renamed ticket`);
    assert.deepEqual([row.id, row.seq], [first.id, 1], `${surface} id and number`);
  }
  assert.deepEqual(list.items.map(x => x.id).sort(), [first.id, second.id].sort());
  assert.deepEqual(activity.items.filter(x => x.refId === first.id).map(x => x.kind).sort(), ['project.tasks.add', 'project.tasks.edit', 'request.duplicate'], 'the replay is one "ignored" line, not a second edit');
  assert.equal(activity.items.filter(x => x.refId === second.id).length, 1);

  const bob = await w.person('bob', 'member'); await w.grant(bob, 'viewer');
  const asBob = await w.bearer(bob);
  assert.deepEqual([(await w.task(first.id, asBob)).id, (await w.task(first.id, asBob)).seq], [first.id, 1], 'another person, session kind and client sees the same id');
});

// Spec: MUS-SPEC-12-1228B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1228b)
test('the human ticket key is the project prefix and the stable number, and finishing work never renumbers', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const keyOf = (x: ProjectTaskView) => `${keyPrefixOf('Fixture')}-${x.seq}`;
  const a = await w.add(w.adminSession, 'A', w.admin), b = await w.add(w.adminSession, 'B', w.admin), c = await w.add(w.adminSession, 'C', w.admin);
  assert.deepEqual([a, b, c].map(keyOf), ['FIX-1', 'FIX-2', 'FIX-3']);
  const work = await w.work(w.adminSession, b, ['done']);
  assert.equal(work.task.seq, 2, 'finishing work does not renumber');
  const again = await w.add(w.adminSession, 'D', w.admin);
  assert.equal(again.seq, 4, 'the next ticket takes the next number');
  const list = await w.call('project.tasks.list', { projectId: w.projectId }, w.adminSession) as { items: ProjectTaskView[] };
  assert.deepEqual(list.items.map(keyOf).sort(), ['FIX-1', 'FIX-2', 'FIX-3', 'FIX-4']);
});

// Spec: MUS-SPEC-12-1228C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1228c)
test('a deep link to a ticket answers the same way for a real id, a made-up id and a project the person cannot see, and leaks no title', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const other = (await w.call('project.create', { name: 'Other', taskStorage: 'postgres', goal: '', folderIds: [] }, w.adminSession) as { id: string }).id;
  const secret = await w.call('project.tasks.add', { projectId: other, title: 'SECRET-TITLE-9931', acceptance: '', dependencies: [], requestId: randomUUID() }, w.adminSession) as ProjectTaskView;
  const mine = await w.add(w.adminSession, 'Mine', w.admin);
  const bob = await w.person('bob', 'member'); await w.grant(bob, 'editor');
  const asBob = await w.session('bob');
  const get = (projectId: string, id: string) => outcome(w.call('project.tasks.get', { projectId, id }, asBob));

  assert.equal((await get(w.projectId, mine.id)).ok, true, 'the person can open a ticket in a workspace they belong to');
  const invisible = [await get(other, secret.id), await get(other, randomUUID()), await get(randomUUID(), randomUUID()), await get(randomUUID(), secret.id)];
  for (const seen of invisible) assert.deepEqual(seen, invisible[0], 'real, made-up and unknown projects are indistinguishable');
  assert.deepEqual([invisible[0].ok, (invisible[0] as { status: number }).status], [false, 403]);
  const inside = [await get(w.projectId, randomUUID()), await get(w.projectId, secret.id), await get(w.projectId, 'not-an-id')];
  for (const seen of inside) assert.deepEqual(seen, inside[0], 'inside the workspace a foreign id looks like a missing one');
  assert.deepEqual([inside[0].ok, (inside[0] as { status: number }).status], [false, 404]);
  for (const command of ['project.tasks.list', 'project.activity.list', 'project.work'])
    assert.deepEqual(await outcome(w.call(command, { projectId: other }, asBob)), invisible[0], `${command} on a project the person cannot see`);
  assert.ok(!JSON.stringify([invisible, inside]).includes('SECRET-TITLE-9931'), 'no refusal carries the title');

  await w.store.removeProjectAccess?.(w.projectId, bob.id);
  const gone = [await get(w.projectId, mine.id), await get(w.projectId, randomUUID())];
  assert.deepEqual(gone[0], gone[1], 'a removed member cannot tell a real ticket from a made-up one');
  assert.deepEqual(gone[0], invisible[0], 'and gets the same refusal as a project they never saw');
  assert.ok(!JSON.stringify(gone).includes('Mine'));
});
