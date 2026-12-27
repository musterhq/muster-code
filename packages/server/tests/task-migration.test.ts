import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Pool } from 'pg';
import { Accounts, type Principal } from '../src/auth/accounts.ts';
import { AuditLog } from '../src/audit.ts';
import { main } from '../src/cli.ts';
import { defaultConfig, paths, writeConfig } from '../src/config.ts';
import { mkdirSync } from 'node:fs';
import { loadSecretKey } from '../src/secret-box.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import { PostgresServerStore } from '../src/store/postgres.ts';
import { TaskMigration, recordHash, taskRecords, type MigrationHooks } from '../src/store/task-migration.ts';
import { ProjectTaskStore } from '../../agent-app/src/runtime/project-tasks.ts';

// Synthetic data only: every id, name and text below is invented for these tests.
const LOG = process.env.MUSTER_MIGRATION_REHEARSAL_LOG;
const log = (line: string) => { if (LOG) appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`); };

function cluster(t: TestContext) {
  const dir = mkdtempSync('/tmp/muster-migrate-');
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, ['-D', join(dir, 'data'), ...args], { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir } });
  run('initdb', '-A', 'trust', '-U', 'fixture', '-E', 'UTF8', '--no-sync');
  run('pg_ctl', '-l', join(dir, 'log'), '-o', `-h '' -k ${dir}`, '-w', 'start');
  t.after(() => { run('pg_ctl', '-m', 'fast', '-w', 'stop'); rmSync(dir, { recursive: true, force: true }); });
  return `postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}`;
}

const P = 'project-synthetic', OTHER = 'project-other';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A runtime task database built by the real ProjectTaskStore, then given the awkward states a real one accumulates. */
function sqliteFixture(dir: string, extra = 0) {
  const store = new ProjectTaskStore(dir);
  const mk = (title: string, owner: { kind: 'user' | 'agent'; id: string }, deps: string[] = [], projectId = P) =>
    store.createTask({ projectId, title, acceptance: `${title} is done`, dependencies: deps, owner, priority: 1 }).id;
  const a = mk('Collect invoices', { kind: 'user', id: 'user-editor' }), b = mk('Match receiving', { kind: 'user', id: 'user-editor' }, [a]);
  const c = mk('Review discrepancies', { kind: 'user', id: 'user-editor' }, [a]), d = mk('Archive batch', { kind: 'user', id: 'user-admin' });
  const e = mk('Draft recommendation', { kind: 'agent', id: 'planner' }, [c]), f = mk('Someday: vendor cleanup', { kind: 'user', id: 'user-editor' });
  const other = mk('Unrelated project task', { kind: 'agent', id: 'agent' }, [], OTHER);
  for (let i = 0; i < extra; i++) mk(`Bulk ${i}`, { kind: 'user', id: 'user-editor' }, i ? [] : [a]);
  store.close();
  const db = new DatabaseSync(join(dir, 'muster-project-tasks.sqlite'));
  const set = db.prepare('UPDATE tasks SET status=?,evidence=?,revision=?,verification=? WHERE id=?');
  set.run('review', JSON.stringify(['invoice 41 matched PO 7', 'tests: 12 passed']), 4, null, c);
  set.run('verified', JSON.stringify(['all lines accepted']), 6, JSON.stringify({ kind: 'review', reviewer: 'user-admin', notes: 'looks right', verifiedAt: '2026-12-01T10:00:00.000Z' }), d);
  set.run('backlog', '[]', 2, null, f);
  db.prepare('INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('att-1', c, P, 'chat-1', 'run-1', 'scheduler', '2026-12-01T09:00:00.000Z', '2026-12-01T09:05:00.000Z', 'completed', 3, null);
  db.prepare('INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('att-2', c, P, 'chat-2', null, 'user', '2026-12-01T09:10:00.000Z', null, 'interrupted', null, 'killed');
  db.prepare('INSERT INTO leases VALUES(?,?,?,?)').run(a, P, 'old-holder', Date.now() - 60_000);
  db.prepare('INSERT INTO dispatch_receipts VALUES(?,?,?,?)').run(d, P, 5, Date.now() - 90_000);
  db.prepare('UPDATE task_seq SET last=9 WHERE project_id=?').run(P);
  db.close();
  return { a, b, c, d, e, f, other };
}

const dump = (path: string, projectId = P) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const q = (sql: string) => db.prepare(sql).all(projectId);
    return { tasks: q('SELECT * FROM tasks WHERE project_id=? ORDER BY id'), attempts: q('SELECT * FROM attempts WHERE project_id=? ORDER BY id'), leases: q('SELECT * FROM leases WHERE project_id=? ORDER BY task_id'),
      receipts: q('SELECT * FROM dispatch_receipts WHERE project_id=?'), seq: q('SELECT * FROM task_seq WHERE project_id=?'), suspended: q('SELECT * FROM suspended_projects WHERE project_id=?') };
  } finally { db.close(); }
};

async function world(t: TestContext, extra = 0) {
  const url = cluster(t), dir = mkdtempSync('/tmp/muster-migrate-sqlite-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = await openServerStore(url) as PostgresServerStore;
  const pool = new Pool({ connectionString: url });
  t.after(async () => { await pool.end(); await store.close(); });
  const accounts = new Accounts(store, new AuditLog(store)), password = randomUUID();
  const admin = await accounts.initOwner({ username: 'olivia', password });
  const mkUser = async (username: string, role: 'member' | 'viewer' | 'admin' = 'member', status: 'active' | 'revoked' = 'active') => {
    const user = { ...admin, id: randomUUID(), username, role, status }; await store.createUser(user); return user;
  };
  const editor = await mkUser('eddie'), outsider = await mkUser('otto'), gone = await mkUser('gail', 'member', 'revoked');
  const grant = (user: { id: string }, role: 'editor' | 'viewer') => store.setProjectAccess({ projectId: P, userId: user.id, role, memberId: null, grantedBy: admin.id, createdAt: new Date().toISOString() });
  await grant(editor, 'editor');
  const ids = sqliteFixture(dir, extra), path = join(dir, 'muster-project-tasks.sqlite');
  const principal = async (username: string): Promise<Principal> => { const login = await accounts.login(username, password); return (await accounts.authenticateSession(login.sessionToken))!; };
  const options = { projectId: P, ownerMap: { 'user:user-editor': editor.id, 'user:user-admin': admin.id, 'agent:planner': editor.id } };
  const migration = (hooks?: MigrationHooks) => new TaskMigration(pool, path, hooks);
  const pg = (sql: string, args: unknown[] = []) => pool.query(sql, args).then(r => r.rows);
  return { url, dir, path, store, pool, admin, editor, outsider, gone, ids, options, migration, pg, principal, grant };
}

const stableOf = (r: Record<string, unknown>) => { const c = JSON.parse(JSON.stringify(r)); delete c.ready; delete c.verificationStale; delete c.waitingChatId; return c; };
const skip = (t: TestContext) => spawnSync('initdb', ['--version']).error || process.getuid?.() === 0 ? (t.skip('requires non-root PostgreSQL'), true) : false;

// Spec: MUS-SPEC-13-1222A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1222a)
test('a task migration dry run reports counts and hashes and refuses unsafe sources without touching anything', async t => {
  if (skip(t)) return;
  const w = await world(t);
  const before = dump(w.path);
  const plan = await w.migration().plan(w.options);
  assert.equal(plan.counts.tasks, 6);
  assert.deepEqual(plan.counts.byState, { todo: 3, review: 1, verified: 1, backlog: 1 });
  assert.equal(plan.counts.evidence, 3);
  assert.equal(plan.counts.attempts, 2);
  assert.equal(plan.counts.dependencies, 3);
  assert.equal(plan.seqFloor, 9);
  assert.deepEqual(plan.blockers, []);
  assert.deepEqual(plan.warnings.map(x => [x.code, x.needsAck]).sort(), [['closed-states', true], ['prior-revisions-unavailable', false], ['runtime-records-stay', false]]);
  assert.equal(Object.keys(plan.taskHashes).length, 6);
  assert.equal((await w.migration().plan(w.options)).hash, plan.hash, 'the plan is deterministic');
  // Read-only: no fence table, no archive, identical rows, nothing in PostgreSQL.
  assert.deepEqual(dump(w.path), before);
  const sqlite = new DatabaseSync(w.path, { readOnly: true });
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'task_migration%'").get()!.n, 0);
  sqlite.close();
  assert.equal((await w.pg('SELECT count(*)::int AS n FROM hosted_task_migrations'))[0].n, 0);
  assert.equal((await w.pg('SELECT count(*)::int AS n FROM hosted_task_history'))[0].n, 0);

  // Owners with no server identity or no write access are named, not guessed.
  const noMap = await w.migration().plan({ projectId: P });
  assert.deepEqual(noMap.blockers.map(b => b.code).sort(), ['owner-no-access', 'owner-no-access', 'unmapped-owner']);
  const weak = await w.migration().plan({ ...w.options, ownerMap: { ...w.options.ownerMap, 'user:user-editor': w.outsider.id, 'agent:planner': w.gone.id } });
  assert.equal(weak.blockers.filter(b => b.code === 'owner-no-access').length, 2);

  // Awkward sources.
  const db = new DatabaseSync(w.path);
  db.prepare("UPDATE tasks SET status='running' WHERE id=?").run(w.ids.b);
  db.prepare('UPDATE leases SET expires_at=? WHERE task_id=?').run(Date.now() + 60_000, w.ids.a);
  db.prepare("UPDATE tasks SET id='not-a-uuid' WHERE id=?").run(w.ids.f);
  db.prepare("UPDATE tasks SET dependencies=? WHERE id=?").run(JSON.stringify([w.ids.e]), w.ids.c);
  db.prepare("UPDATE tasks SET dependencies=? WHERE id=?").run(JSON.stringify([w.ids.other, randomUUID()]), w.ids.d);
  db.prepare('INSERT INTO group_assignments(project_id,chat_id,request_id,task_id,member_id,name,fingerprint,delivered) VALUES(?,?,?,?,?,?,?,0)').run(P, 'chat', 'req', w.ids.a, 'm', 'n', 'f');
  db.prepare('INSERT INTO team_queue VALUES(?,?,?)').run(P, w.ids.e, 1);
  db.close();
  const bad = await w.migration().plan(w.options);
  const codes = new Set(bad.blockers.map(b => b.code));
  for (const code of ['running-task', 'active-lease', 'bad-task-id', 'dependency-cycle', 'dependency-missing', 'pending-assignment', 'queued-team']) assert.ok(codes.has(code), code);
  await assert.rejects(w.migration().apply({ ...w.options, operator: w.admin.id }), /blocked/);
  assert.equal((await w.pg('SELECT count(*)::int AS n FROM hosted_task_history'))[0].n, 0);
  log(`dry-run ok: 6 tasks, plan ${plan.hash.slice(0, 12)}, ${codes.size} blocker classes proven`);
});

// Spec: MUS-SPEC-13-1222B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1222b)
test('a task migration maps source rows exactly as the runtime reads them', async t => {
  const dir = mkdtempSync('/tmp/muster-migrate-map-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ids = sqliteFixture(dir);
  const store = new ProjectTaskStore(dir), runtime = store.listTasks(P).items;
  store.close();
  const db = new DatabaseSync(join(dir, 'muster-project-tasks.sqlite'), { readOnly: true });
  const rows = (sql: string) => db.prepare(sql).all(P) as Record<string, unknown>[];
  const mapped = taskRecords(rows('SELECT * FROM tasks WHERE project_id=? ORDER BY created_at,id'), rows('SELECT * FROM attempts WHERE project_id=?'), r => ({ kind: r.owner_kind as 'user', id: String(r.owner_id) }));
  db.close();
  assert.equal(mapped.length, 6);
  assert.deepEqual(mapped.map(m => stableOf(m as never)), runtime.map(r => stableOf(r as never)), 'the migration module and ProjectTaskStore agree on every field');
  assert.ok(ids.c);
});

// Spec: MUS-SPEC-13-1222C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1222c)
test('a task migration moves one owner to PostgreSQL, fences SQLite and keeps working afterwards', async t => {
  if (skip(t)) return;
  const w = await world(t);
  const otherBefore = dump(w.path, OTHER);
  const plan = await w.migration().plan(w.options);
  await assert.rejects(w.migration().apply({ ...w.options, operator: w.admin.id }), /Acknowledge before migrating: closed-states/);
  await assert.rejects(w.migration().apply({ ...w.options, acknowledge: ['closed-states'], operator: w.editor.id }), /owner or administrator/);
  const started = Date.now();
  const { migrationId } = await w.migration().apply({ ...w.options, acknowledge: ['closed-states'], expectPlanHash: plan.hash, operator: w.admin.id });
  log(`apply ok in ${Date.now() - started} ms: migration ${migrationId.slice(0, 8)}`);

  // PostgreSQL holds every task with identical content; SQLite holds none and refuses new ones.
  const stored = await w.pg(`SELECT record,actor,request_id,operation FROM hosted_task_history WHERE project_id=$1 ORDER BY (record->>'seq')::int`, [P]);
  assert.equal(stored.length, 6);
  for (const row of stored) { assert.equal(plan.taskHashes[row.record.id], recordHash(row.record)); assert.equal(row.actor, w.admin.id); assert.match(row.request_id, /^migrate:/); assert.equal(row.operation, 'project.tasks.migrate'); }
  assert.deepEqual(stored.find(r => r.record.id === w.ids.c)!.record.owner, { kind: 'user', id: w.editor.id });
  assert.deepEqual(stored.find(r => r.record.id === w.ids.e)!.record.owner, { kind: 'user', id: w.editor.id }, 'the mapped agent owner');
  assert.equal(stored.find(r => r.record.id === w.ids.c)!.record.revision, 4);
  const sqlite = dump(w.path);
  assert.deepEqual([sqlite.tasks.length, sqlite.attempts.length, sqlite.leases.length, sqlite.receipts.length], [0, 0, 0, 0]);
  assert.equal(sqlite.suspended.length, 1, 'the runtime scheduler skips the project');
  assert.deepEqual(dump(w.path, OTHER), otherBefore, 'another project is untouched');
  const runtime = new ProjectTaskStore(w.dir);
  assert.throws(() => runtime.createTask({ projectId: P, title: 'sneaky', acceptance: '', dependencies: [] }), /moved to PostgreSQL/);
  assert.equal(runtime.listTasks(P).items.length, 0);
  assert.equal(runtime.createTask({ projectId: OTHER, title: 'still fine', acceptance: '', dependencies: [] }).projectId, OTHER);
  runtime.close();
  assert.deepEqual(await w.migration().status(P), { owner: 'postgres', migrationId, state: 'cutover' });
  assert.deepEqual(await w.migration().verify(P), { ok: true, checked: 6, unchanged: 6, changedSince: 0, createdSince: 0, missing: [], mismatched: [] });
  await assert.rejects(w.migration().apply({ ...w.options, acknowledge: ['closed-states'], operator: w.admin.id }), /blocked/, 'already in PostgreSQL');

  // Native hosted operations continue from the migrated state, with person-level access and stable keys.
  const owner = await w.principal('olivia'), editor = await w.principal('eddie'), outsider = await w.principal('otto');
  assert.equal(await w.store.hostedTasks.owns(P), true);
  const list = await w.store.hostedTasks.run(P, owner, 'project.tasks.list', {}) as { items: Array<{ id: string; seq: number; state: string; ready: boolean }> };
  assert.equal(list.items.length, 6);
  assert.equal(list.items.find(x => x.id === w.ids.b)!.ready, false, 'B waits for A');
  assert.deepEqual(list.items.map(x => x.seq).sort((x, y) => x - y), [1, 2, 3, 4, 5, 6]);
  await assert.rejects(w.store.hostedTasks.run(P, outsider, 'project.tasks.list', {}), /No project access/);
  const added = await w.store.hostedTasks.run(P, editor, 'project.tasks.add', { projectId: P, title: 'After migration', requestId: 'r-add', dependencies: [] }) as { seq: number; id: string };
  assert.equal(added.seq, 10, 'numbers continue after the highest ever used (floor 9), never reused');
  const task = await w.store.hostedTasks.run(P, editor, 'project.tasks.get', { id: w.ids.a }) as { revision: number };
  const edited = await w.store.hostedTasks.run(P, editor, 'project.tasks.edit', { projectId: P, id: w.ids.a, revision: task.revision, requestId: 'r-edit', patch: { title: 'Collect invoices (edited)' } }) as { revision: number };
  assert.equal(edited.revision, task.revision + 1);
  await assert.rejects(w.store.hostedTasks.run(P, editor, 'project.tasks.edit', { projectId: P, id: w.ids.a, revision: task.revision, requestId: 'r-stale', patch: { title: 'stale' } }), /revision changed/);
  const work = await w.store.hostedTasks.run(P, owner, 'project.work', { projectId: P, activityLimit: 50 }) as { activity: { items: Array<{ kind: string }> } };
  assert.ok(work.activity.items.some(i => i.kind === 'project.tasks.migrate'));
  assert.deepEqual(await w.migration().verify(P), { ok: true, checked: 6, unchanged: 5, changedSince: 1, createdSince: 1, missing: [], mismatched: [] });
});

// Spec: MUS-SPEC-13-1222D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1222d)
test('a task migration that fails or crashes at any step leaves exactly one owner and loses nothing', async t => {
  if (skip(t)) return;
  const w = await world(t);
  const before = dump(w.path), plan = await w.migration().plan(w.options);
  const apply = (hooks: MigrationHooks, expectPlanHash?: string) => w.migration(hooks).apply({ ...w.options, acknowledge: ['closed-states'], operator: w.admin.id, expectPlanHash });
  const untouched = async (state: string) => {
    assert.deepEqual(dump(w.path), before, 'SQLite rows are byte-for-byte back');
    assert.equal((await w.pg('SELECT count(*)::int AS n FROM hosted_task_history'))[0].n, 0);
    assert.equal((await w.pg('SELECT count(*)::int AS n FROM hosted_task_projects'))[0].n, 0);
    assert.equal((await w.migration().status(P)).owner, 'sqlite');
    assert.equal((await w.pg('SELECT state FROM hosted_task_migrations ORDER BY created_at DESC LIMIT 1'))[0].state, state);
    const sqlite = new DatabaseSync(w.path, { readOnly: true });
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM task_migration_fence').get()!.n, 0);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM task_migration_archive').get()!.n, 0);
    sqlite.close();
  };

  // 1. The source changes between the dry run and the apply.
  const db = new DatabaseSync(w.path);
  db.prepare("UPDATE tasks SET title='changed after the dry run' WHERE id=?").run(w.ids.a);
  db.close();
  await assert.rejects(apply({}, plan.hash), /changed since the dry run/);
  const changedBefore = dump(w.path);
  assert.equal((await w.pg('SELECT count(*)::int AS n FROM hosted_task_migrations'))[0].n, 0, 'nothing started');
  assert.deepEqual(dump(w.path), changedBefore);
  const db2 = new DatabaseSync(w.path); db2.prepare("UPDATE tasks SET title='Collect invoices' WHERE id=?").run(w.ids.a); db2.close();
  assert.deepEqual(dump(w.path), before);

  // 2. A fault right after the fence.
  await assert.rejects(apply({ afterFence: () => { throw new Error('fault: after fence'); } }), /after fence/);
  await untouched('failed');
  // 3. A fault inside the PostgreSQL transaction after every row is written and verified.
  await assert.rejects(apply({ beforePostgresCommit: async db => { assert.equal((await db.query('SELECT count(*)::int AS n FROM hosted_task_history')).rows[0].n, 6); throw new Error('fault: before commit'); } }), /before commit/);
  await untouched('failed');
  // 4. The process dies after the fence and cannot compensate: the state is visible and recoverable, and SQLite refuses writes meanwhile.
  const dying = w.migration({ afterFence: () => { throw new Error('process died'); } });
  (dying as unknown as { abort: () => Promise<void> }).abort = async () => undefined;
  await assert.rejects(dying.apply({ ...w.options, acknowledge: ['closed-states'], operator: w.admin.id }), /process died/);
  const stuck = await w.migration().status(P);
  assert.deepEqual([stuck.owner, stuck.state, stuck.next], ['interrupted', 'started', 'recover']);
  assert.equal(dump(w.path).tasks.length, 0);
  assert.equal((await w.pg('SELECT count(*)::int AS n FROM hosted_task_history'))[0].n, 0);
  assert.ok((await w.migration().plan(w.options)).blockers.some(b => b.code === 'already-fenced'));
  await assert.rejects(w.migration().apply({ ...w.options, acknowledge: ['closed-states'], operator: w.admin.id }), /blocked/);
  const recovered = await w.migration().recover(P);
  assert.equal((recovered as { owner?: string }).owner, 'sqlite');
  await untouched('failed');
  // 5. After all of that a clean attempt still succeeds.
  const done = await w.migration().apply({ ...w.options, acknowledge: ['closed-states'], operator: w.admin.id, expectPlanHash: plan.hash });
  assert.equal((await w.migration().status(P)).owner, 'postgres');
  assert.equal((await w.migration().verify(P)).unchanged, 6);
  assert.ok(done.migrationId);
  log('fault injection ok: changed source, after-fence, before-commit, process death + recover, then clean apply');
});

// Spec: MUS-SPEC-13-1222E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1222e)
test('a rolled-back task migration returns every change made in PostgreSQL and can be resumed or repeated', async t => {
  if (skip(t)) return;
  const w = await world(t);
  const before = dump(w.path), apply = () => w.migration().apply({ ...w.options, acknowledge: ['closed-states'], operator: w.admin.id });
  await apply();
  const editor = await w.principal('eddie');
  const edited = await w.store.hostedTasks.run(P, editor, 'project.tasks.edit', { projectId: P, id: w.ids.a, revision: 0, requestId: 'e1', patch: { title: 'Collect invoices (edited)' } }) as { revision: number };
  const evidence = await w.store.hostedTasks.run(P, editor, 'project.tasks.addEvidence', { projectId: P, id: w.ids.b, revision: 0, requestId: 'e2', entries: ['receiving checked'] }) as { revision: number };
  const added = await w.store.hostedTasks.run(P, editor, 'project.tasks.add', { projectId: P, title: 'Created in PostgreSQL', requestId: 'e3', dependencies: [w.ids.a] }) as { id: string; seq: number };

  // A live worker lease blocks the release; an expired one does not.
  const org = (await w.pg('SELECT id FROM hosted_task_org'))[0].id;
  await w.pg(`INSERT INTO hosted_task_leases(org_id,project_id,task_id,revision,lease_id,credential,actor,claim_id,attempts,expires_at,deadline) VALUES($1,$2,$3,2,$4,'session:x',$5,'c',1,now()+interval '1 minute',now()+interval '30 minutes')`, [org, P, w.ids.f, randomUUID(), w.editor.id]);
  await assert.rejects(w.migration().rollback({ projectId: P }), /hold leases/);
  assert.equal(await w.store.hostedTasks.owns(P), true, 'a refused rollback changes nothing');
  await w.pg('DELETE FROM hosted_task_leases');

  // Fault after PostgreSQL released the project but before SQLite took it back: visible, resumable, nothing lost.
  await assert.rejects(w.migration({ afterPostgresRelease: () => { throw new Error('fault: after release'); } }).rollback({ projectId: P }), /after release/);
  assert.equal(await w.store.hostedTasks.owns(P), false);
  assert.deepEqual(await w.migration().status(P).then(s => [s.owner, s.state, s.next]), ['interrupted', 'exporting', 'rollback']);
  assert.equal(dump(w.path).tasks.length, 0, 'SQLite stays fenced until the export lands');
  const result = await w.migration().recover(P);
  assert.equal(result && 'tasks' in result ? result.tasks : -1, 7);

  const after = dump(w.path);
  assert.equal(after.tasks.length, 7);
  const row = (rows: Array<Record<string, unknown>>, taskId: string) => rows.find(r => r.id === taskId)!;
  assert.equal(row(after.tasks, w.ids.a).title, 'Collect invoices (edited)');
  assert.equal(row(after.tasks, w.ids.a).revision, edited.revision);
  assert.deepEqual(JSON.parse(String(row(after.tasks, w.ids.b).evidence)), ['receiving checked']);
  assert.equal(row(after.tasks, w.ids.b).revision, evidence.revision);
  assert.equal(row(after.tasks, added.id).seq, 10);
  for (const untouchedId of [w.ids.c, w.ids.d, w.ids.e, w.ids.f]) assert.deepEqual(row(after.tasks, untouchedId), row(before.tasks, untouchedId), 'unchanged tasks come back byte-for-byte');
  assert.deepEqual(after.attempts, before.attempts);
  assert.deepEqual(after.leases, before.leases);
  assert.deepEqual(after.receipts, before.receipts);
  assert.deepEqual(after.suspended, before.suspended, 'the scheduler suspension the migration added is removed again');
  assert.equal((after.seq[0] as { last: number }).last, 10);
  const db = new DatabaseSync(w.path, { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS n FROM task_migration_fence').get()!.n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM task_migration_archive').get()!.n, 0);
  assert.match(String((db.prepare("SELECT summary FROM activity WHERE kind='project.task-storage'").get() as { summary: string }).summary), /2 changed, 1 new/);
  db.close();
  for (const table of ['hosted_task_history', 'hosted_task_projects', 'hosted_task_seq_floor', 'hosted_task_leases']) assert.equal((await w.pg(`SELECT count(*)::int AS n FROM ${table}`))[0].n, 0, table);
  const run = (await w.pg("SELECT state,export FROM hosted_task_migrations ORDER BY created_at DESC LIMIT 1"))[0];
  assert.equal(run.state, 'rolled-back');
  assert.equal(run.export.history.length, 9, 'every PostgreSQL revision stays on record in the migration row');
  assert.equal((await w.migration().status(P)).owner, 'sqlite');
  assert.equal(await w.store.hostedTasks.owns(P), false);
  const runtime = new ProjectTaskStore(w.dir);
  assert.equal(runtime.listTasks(P).items.length, 7);
  assert.equal(runtime.createTask({ projectId: P, title: 'back on this machine', acceptance: '', dependencies: [] }).seq, 11);
  runtime.close();
  await assert.rejects(w.migration().rollback({ projectId: P }), /No active migration/);

  // The same project can be migrated again afterwards.
  assert.ok((await w.migration().plan(w.options)).blockers.some(b => b.code === 'unmapped-owner'), 'the task created back on this machine has the default agent owner');
  const second = { ...w.options, ownerMap: { ...w.options.ownerMap, 'agent:agent': w.editor.id } };
  const again = await w.migration().plan(second);
  assert.equal(again.counts.tasks, 8);
  await w.migration().apply({ ...second, acknowledge: ['closed-states'], operator: w.admin.id, expectPlanHash: again.hash });
  assert.equal((await w.migration().verify(P)).unchanged, 8);
  assert.equal((await w.pg("SELECT count(*)::int AS n FROM hosted_task_migrations WHERE state='rolled-back'"))[0].n, 1);
  log('rollback rehearsal ok: edits, evidence and a new task returned; unchanged rows byte-identical; resume after fault; re-migrated');
});

// Spec: MUS-SPEC-13-1222F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1222f)
test('a task migration rehearsal on a duplicate of a larger synthetic project matches counts and hashes both ways', async t => {
  if (skip(t)) return;
  const w = await world(t, 600);
  const started = Date.now(), plan = await w.migration().plan(w.options);
  assert.equal(plan.counts.tasks, 606);
  const planMs = Date.now() - started, t1 = Date.now();
  await w.migration().apply({ ...w.options, acknowledge: ['closed-states'], operator: w.admin.id, expectPlanHash: plan.hash });
  const applyMs = Date.now() - t1;
  const verify = await w.migration().verify(P);
  assert.deepEqual([verify.ok, verify.checked, verify.unchanged], [true, 606, 606]);
  const sums = (await w.pg(`SELECT count(*)::int AS tasks, coalesce(sum(jsonb_array_length(record->'evidence')),0)::int AS evidence, coalesce(sum(jsonb_array_length(record->'dependencies')),0)::int AS deps FROM hosted_task_history WHERE project_id=$1`, [P]))[0];
  assert.deepEqual(sums, { tasks: 606, evidence: plan.counts.evidence, deps: plan.counts.dependencies });
  const t2 = Date.now();
  await w.migration().rollback({ projectId: P });
  const rollbackMs = Date.now() - t2;
  const db = new DatabaseSync(w.path, { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS n FROM tasks WHERE project_id=?').get(P)!.n, 606);
  db.close();
  const back = await w.migration().plan(w.options);
  assert.equal(back.hash, plan.hash, 'after apply and rollback the source hashes to the same value as the first dry run');
  log(`rehearsal on a duplicate of ${plan.counts.tasks} synthetic tasks: plan ${planMs} ms, apply ${applyMs} ms, rollback ${rollbackMs} ms; plan hash ${plan.hash.slice(0, 16)} identical after rollback; ${plan.counts.evidence} evidence entries, ${plan.counts.dependencies} dependencies, ${plan.counts.attempts} attempts matched`);
});

// Spec: MUS-SPEC-13-1222G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1222g)
test('the task-storage command plans, applies, verifies and rolls back from the command line', async t => {
  if (skip(t)) return;
  const w = await world(t), dataDir = mkdtempSync('/tmp/muster-migrate-cli-');
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const pt = paths(dataDir);
  mkdirSync(pt.runtime, { recursive: true });
  const source = new DatabaseSync(w.path, { readOnly: true });
  source.exec(`VACUUM INTO '${join(pt.runtime, 'muster-project-tasks.sqlite')}'`); source.close();
  writeConfig(pt, { ...defaultConfig(), database: 'postgres' });
  const was = { url: process.env.MUSTER_SERVER_DATABASE_URL, write: process.stdout.write.bind(process.stdout) };
  process.env.MUSTER_SERVER_DATABASE_URL = w.url;
  t.after(() => { if (was.url === undefined) delete process.env.MUSTER_SERVER_DATABASE_URL; else process.env.MUSTER_SERVER_DATABASE_URL = was.url; process.exitCode = undefined; });
  const run = async (...args: string[]) => {
    let text = '';
    process.stdout.write = ((chunk: string) => { text += chunk; return true; }) as typeof process.stdout.write;
    try { await main(['task-storage', ...args, '--data-dir', dataDir, '--json']); } finally { process.stdout.write = was.write; }
    return JSON.parse(text);
  };
  const owners = ['--owner-map', 'user:user-editor=eddie', '--owner-map', 'user:user-admin=olivia', '--owner-map', 'agent:planner=eddie'];
  const plan = await run('plan', '--project', P, ...owners);
  assert.equal(plan.plan.counts.tasks, 6);
  assert.equal(plan.ok, true);
  const applied = await run('apply', '--project', P, ...owners, '--ack', 'closed-states', '--expect-hash', plan.plan.hash, '--operator', 'olivia');
  assert.equal(applied.ok, true);
  assert.equal((await run('status', '--project', P)).owner, 'postgres');
  assert.equal((await run('verify', '--project', P)).unchanged, 6);
  const dry = await run('rollback', '--project', P, '--dry-run');
  assert.equal(dry.dryRun, true); assert.equal(dry.ok, true); assert.equal(dry.tasks, 6);
  assert.equal((await run('status', '--project', P)).owner, 'postgres', 'a dry run changes nothing');
  let err = '';
  process.stdout.write = ((chunk: string) => { err += chunk; return true; }) as typeof process.stdout.write;
  try { await main(['task-storage', 'rollback', '--project', P, '--data-dir', dataDir, '--json']); } finally { process.stdout.write = was.write; }
  assert.match(err, /--operator/, 'a real rollback names who does it'); assert.equal(process.exitCode, 2); process.exitCode = undefined;
  assert.equal((await run('status', '--project', P)).owner, 'postgres', 'a refused rollback changes nothing');
  // A server that has lost its key cannot record who did it, so it refuses before anything moves.
  const keyless = await run('rollback', '--project', P, '--operator', 'olivia');
  assert.equal(keyless.ok, false); assert.match(keyless.error, /secret key/); assert.ok(process.exitCode, 'a refusal is a failed command'); process.exitCode = undefined;
  assert.equal((await run('status', '--project', P)).owner, 'postgres', 'a rollback that cannot be recorded changes nothing');
  loadSecretKey(pt.key, {}, true);
  assert.equal((await run('rollback', '--project', P, '--operator', 'olivia')).tasks, 6);
  const audited = (await w.pg("SELECT actor,target FROM audit WHERE action='task-storage.rollback'"));
  assert.equal(audited.length, 1, 'one audit row for the rollback'); assert.equal(audited[0].target, `project:${P}`);
  assert.equal((await run('status', '--project', P)).owner, 'sqlite');
  assert.equal(process.exitCode, undefined, 'no command failed');
});

// Spec: MUS-SPEC-13-1248A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1248a)
test('a rollback has a dry run, and refuses when the machine that takes the tasks back is no longer what the migration left', async t => {
  if (skip(t)) return;
  const w = await world(t);
  await w.migration().apply({ ...w.options, acknowledge: ['closed-states'], operator: w.admin.id });
  const editor = await w.principal('eddie');
  await w.store.hostedTasks.run(P, editor, 'project.tasks.edit', { projectId: P, id: w.ids.a, revision: 0, requestId: 'r1', patch: { title: 'Edited after the move' } });
  const sqlite = <T>(fn: (db: DatabaseSync) => T) => { const db = new DatabaseSync(w.path); try { return fn(db); } finally { db.close(); } };
  const state = async () => [await w.store.hostedTasks.owns(P), (await w.pg('SELECT count(*)::int AS n FROM hosted_task_history'))[0].n, dump(w.path).tasks.length, (await w.pg("SELECT state FROM hosted_task_migrations"))[0].state];

  // Dry run: says what it would do and changes nothing, on either store.
  const before = await state();
  const plan = await w.migration().rollback({ projectId: P, dryRun: true });
  assert.equal(plan.dryRun, true); assert.equal(plan.ok, true); assert.equal(plan.tasks, 6); assert.equal(plan.editedSinceCutover, 1); assert.deepEqual(plan.blockers, []);
  assert.deepEqual(await state(), before);
  assert.deepEqual(before, [true, 7, 0, 'cutover']);

  // Each way the target can have changed refuses, in the dry run and in the real thing, and a refusal changes nothing.
  const refuses = async (code: string, pattern: RegExp) => {
    assert.deepEqual((await w.migration().rollbackPlan(P)).blockers.map(b => b.code), [code]);
    await assert.rejects(w.migration().rollback({ projectId: P, operator: w.admin.id }), pattern);
    const now = await state();
    assert.deepEqual([now[0], now[1], now[3]], [before[0], before[1], before[3]], `${code}: nothing moved`);
  };
  const archive = sqlite(db => db.prepare('SELECT * FROM task_migration_archive').all() as Array<{ migration_id: string; table_name: string; row_json: string }>);
  sqlite(db => db.exec("DELETE FROM task_migration_archive WHERE table_name='tasks'"));
  await refuses('archive-missing', /archive|original/i);
  sqlite(db => { for (const r of archive) db.prepare('INSERT INTO task_migration_archive VALUES(?,?,?)').run(r.migration_id, r.table_name, r.row_json); });
  const fence = sqlite(db => db.prepare('SELECT * FROM task_migration_fence').get() as { project_id: string; migration_id: string; fenced_at: string; added_suspension: number });
  sqlite(db => db.exec('DELETE FROM task_migration_fence'));
  await refuses('target-unfenced', /fence/i);
  sqlite(db => db.prepare('INSERT INTO task_migration_fence VALUES(?,?,?,?)').run(fence.project_id, fence.migration_id, fence.fenced_at, fence.added_suspension));
  // A runtime that wrote tasks for the project while it lived in PostgreSQL (the fence triggers bypassed by hand).
  sqlite(db => { db.exec('DROP TRIGGER task_migration_fence_tasks'); db.prepare('INSERT INTO tasks(id,project_id,title,status,dependencies,acceptance,evidence,revision,created_at,updated_at,owner_kind,owner_id,priority,artifacts) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(), P, 'Written by hand', 'todo', '[]', 'x', '[]', 0, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', 'agent', 'agent', 1, '[]'); });
  await refuses('target-changed', /rows for this project/);
  sqlite(db => db.prepare('DELETE FROM tasks WHERE project_id=?').run(P));

  // Back to a clean target: the rollback goes through, keeps the edit, and records who did it.
  const done = await w.migration().rollback({ projectId: P, operator: w.admin.id });
  assert.equal(done.dryRun, false); assert.equal(done.tasks, 6);
  const row = dump(w.path).tasks.find(r => r.id === w.ids.a)!;
  assert.equal(row.title, 'Edited after the move');
  const run = (await w.pg('SELECT state,detail FROM hosted_task_migrations'))[0];
  assert.equal(run.state, 'rolled-back'); assert.equal(run.detail, `rolled back by ${w.admin.id}`);
});
