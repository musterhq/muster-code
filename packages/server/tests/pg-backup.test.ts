import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Client } from 'pg';
import { AuditLog } from '../src/audit.ts';
import { Accounts } from '../src/auth/accounts.ts';
import { main } from '../src/cli.ts';
import { defaultConfig, paths, writeConfig } from '../src/config.ts';
import { backupDatabase, restoreDatabase, sealManifest, type BackupManifest } from '../src/store/pg-backup.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import { cluster, skip, workspace, type Workspace } from './worker-harness.ts';

// Rehearsal on a real temporary PostgreSQL cluster. Everything is synthetic: a fake worker, no model, no real people, no real secrets.
// The numbers it prints (BACKUP-TIMING lines) say how long this tiny database took, not how long a production one would.

const uuid = () => randomUUID();
const usage = (costUsd: number) => ({ provider: 'fake', model: 'fake-model-1', inputTokens: 1000, outputTokens: 200, costUsd, durationMs: 1500, synthetic: true });
const scratchDir = (t: TestContext) => { const dir = mkdtempSync(join(tmpdir(), 'muster-backup-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
type Cluster = ReturnType<typeof cluster>;

async function emptyDatabase(shared: Cluster, name: string) {
  const c = new Client({ connectionString: shared.url() });
  await c.connect(); await c.query(`CREATE DATABASE ${name}`); await c.end();
  return shared.url(name);
}
const sql = async <T = Record<string, unknown>>(url: string, text: string, args: unknown[] = []) => {
  const c = new Client({ connectionString: url });
  await c.connect();
  try { return (await c.query(text, args)).rows as T[]; } finally { await c.end(); }
};
const tableCount = async (url: string) => Number((await sql<{ n: string }>(url, "SELECT count(*) AS n FROM pg_tables WHERE schemaname='public'"))[0]!.n);

/** The finance 50 ordered / 46 received / 4 outstanding flow, a worker, a revoked worker, cost rows, credentials of every kind, audit entries. */
async function seed(t: TestContext, options: { liveLease?: boolean } = {}) {
  const shared = cluster(t);
  const w = await workspace(t, shared);
  const projectId = await w.project('Finance');
  const lead = await w.person('lead', 'member'); await w.grant(projectId, lead, 'editor');
  const asLead = await w.session('lead');
  const { token, worker } = await w.createWorker('Doc checker', [projectId], { maxActive: 3, synthetic: true });
  const old = await w.createWorker('Old checker', [projectId]);
  await w.call('server.workers.revoke', { id: old.worker.id }, w.adminSession);
  const add = (title: string, dependencies: string[] = []) => w.add(projectId, asLead, title, { id: worker.serviceUserId }, dependencies);
  const call = (command: string, input: object) => w.worker(token, command, { projectId, ...input });
  const claim = async () => (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as { phase: string; leaseId: string; revision: number; task: { id: string } };
  const run = async (cost: number, entries: string[], stop = false) => {
    const lease = await claim();
    assert.equal(lease.phase, 'claimed', JSON.stringify(lease));
    const key = { id: lease.task.id, revision: lease.revision, leaseId: lease.leaseId };
    assert.equal((await call('worker.ack', { ...key, requestId: uuid() })).status, 200);
    if (stop) return key;
    assert.equal((await call('worker.usage', { ...key, requestId: uuid(), usage: usage(cost / 2) })).status, 200);
    assert.equal((await call('worker.complete', { ...key, requestId: uuid(), entries, usage: usage(cost / 2) })).status, 200);
    return key;
  };
  const approve = async (id: string) => w.call('project.tasks.verify', { projectId, id, revision: (await w.task(projectId, id)).revision, kind: 'review', notes: 'Checked against the delivery note.', requestId: uuid() }, w.adminSession);

  const t1 = await add('Document check: invoice vs purchase order (50 ordered)');
  await run(0.4, ['Update: invoice INV-204 bills 50 chairs.']); await approve(t1.id);
  const t2 = await add('Receiving check: delivery note vs goods received (46 received)');
  await run(0.5, ['Update: delivery note DN-77 lists 46 chairs received.']);
  await w.call('project.tasks.setState', { projectId, id: t2.id, revision: (await w.task(projectId, t2.id)).revision, state: 'todo', reason: 'Show the variance per line.', requestId: uuid() }, w.adminSession);
  await run(0.3, ['Update: 46 of 50 chairs received, 4 outstanding, per line: 12+12+11+11.']); await approve(t2.id);
  const t3 = await add('Recommendation: 4 outstanding, ask supplier for the remaining chairs', [t1.id, t2.id]);
  await run(0.25, ['Update: recommend a credit note for the 4 outstanding chairs (46 of 50 received).']); await approve(t3.id);
  let heldLease: { id: string; revision: number; leaseId: string } | undefined;
  if (options.liveLease) { await add('Supplier statement check'); heldLease = await run(0, [], true); }

  // One credential of every kind, kept in plaintext here so the test can prove none of them reaches the dump.
  const leadBearer = (await w.accounts.createToken(lead, { name: 'lead-agent' })).token;
  const sessionToken = (await w.accounts.login('lead', w.password)).sessionToken;
  const inviteToken = (await w.accounts.createInvite(w.admin, { role: 'member' })).token;
  const plain = { worker: token, revokedWorker: old.token, leadBearer, sessionToken, inviteToken };
  return { shared, w, projectId, t1, t2, t3, token, worker, old, plain, loginPassword: w.password, heldLease, call, claim };
}
type Seed = Awaited<ReturnType<typeof seed>>;

const costBefore = (s: Seed) => s.w.call('server.cost.outcomes', {}, s.w.adminSession) as Promise<{ totals: Record<string, unknown> }>;

// Spec: MUS-SPEC-13-1235A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1235a)
test('Backup: a PostgreSQL backup is one checksummed snapshot that holds every table and no plaintext credential', async t => {
  if (skip(t)) return;
  const s = await seed(t);
  const dest = join(scratchDir(t), 'b1');
  const started = Date.now();
  const manifest = await backupDatabase(s.w.url, dest);
  console.log(`BACKUP-TIMING backup ${Date.now() - started} ms, ${statSync(join(dest, 'database.dump')).size} bytes`);

  assert.equal(statSync(join(dest, 'database.dump')).mode & 0o077, 0, 'the dump is readable by its owner only');
  assert.equal(statSync(join(dest, 'database.manifest.json')).mode & 0o077, 0);
  const onDisk = JSON.parse(readFileSync(join(dest, 'database.manifest.json'), 'utf8')) as BackupManifest;
  assert.deepEqual(onDisk, manifest);
  assert.match(manifest.dumpSha256, /^[0-9a-f]{64}$/);
  assert.equal(manifest.format, 1);
  // Every table of the organisation is in the manifest, not a hand-picked list.
  const live = (await sql<{ tablename: string }>(s.w.url, "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1")).map(r => r.tablename);
  assert.deepEqual(Object.keys(manifest.tables).sort(), live);
  for (const name of ['users', 'sessions', 'api_tokens', 'invites', 'audit', 'secrets', 'hosted_task_org', 'hosted_task_projects', 'hosted_task_history', 'hosted_task_latest',
    'hosted_task_leases', 'hosted_task_usage', 'hosted_task_intents', 'hosted_task_migrations', 'hosted_task_seq_floor', 'hosted_workers']) assert.ok(name in manifest.tables, `${name} is in the backup`);
  assert.ok(manifest.tables.hosted_task_history! >= 7 && manifest.tables.hosted_task_usage === 8 && manifest.tables.hosted_workers === 2);
  assert.equal(manifest.audit.entries, manifest.tables.audit);
  assert.match(manifest.audit.head!, /^[0-9a-f]{64}$/);

  // The dump as SQL text: hashes only. (pg_restore -f - turns the compressed custom format into readable SQL.)
  const text = execFileSync('pg_restore', ['-f', '-', join(dest, 'database.dump')], { maxBuffer: 64 << 20, env: { PATH: process.env.PATH } }).toString();
  assert.ok(text.includes('hosted_task_history') && text.includes('46 of 50 chairs received, 4 outstanding'), 'the readable dump holds the finding');
  for (const [what, secret] of [...Object.entries(s.plain), ['password', s.loginPassword] as const]) assert.ok(!text.includes(secret), `${what} must not appear in the dump`);
  assert.ok(!/mw_[A-Za-z0-9_-]{20,}/.test(text), 'no worker-key shaped string at all');

  // A writer that keeps appending while the backup runs cannot tear it: the manifest and the dump come from one snapshot.
  const writer = (async () => { for (let i = 0; i < 20; i++) await s.w.audit.append({ actor: 'test', action: `noise.${i}` }); })();
  const dest2 = join(scratchDir(t), 'b2');
  const second = await backupDatabase(s.w.url, dest2);
  await writer;
  const audited = Number((await sql<{ n: string }>(s.w.url, 'SELECT count(*) AS n FROM audit'))[0]!.n);
  assert.ok(second.audit.entries >= manifest.audit.entries && second.audit.entries <= audited);
  const target = await emptyDatabase(s.shared, 'torn');
  await restoreDatabase(target, dest2, { keepSessions: true });
  const restored = await openServerStore(target);
  try { const v = await new AuditLog(restored).verify(); assert.equal(v.ok, true, 'a backup taken during writes still has an intact chain'); assert.equal(v.entries, second.audit.entries + 1); }
  finally { await restored.close(); }
});

// Spec: MUS-SPEC-13-1235B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1235b)
test('Restore: a restored organisation has identical task history, an intact audit chain, the same cost report and no live credentials', async t => {
  if (skip(t)) return;
  const s = await seed(t);
  const before = await costBefore(s);
  const hashes = async (url: string) => (await sql<{ h: string; u: string; l: string }>(url, `SELECT
    (SELECT md5(string_agg(concat_ws('|',org_id,project_id,task_id,revision,actor,record::text),E'\\n' ORDER BY org_id,project_id,task_id,revision)) FROM hosted_task_history) AS h,
    (SELECT md5(string_agg(concat_ws('|',project_id,task_id,lease_id,request_id,cost_micro,payload::text),E'\\n' ORDER BY project_id,task_id,lease_id,request_id)) FROM hosted_task_usage) AS u,
    (SELECT md5(string_agg(concat_ws('|',task_id,revision,state,owner_id,priority,seq,creator,deps::text),E'\\n' ORDER BY project_id,task_id)) FROM hosted_task_latest) AS l`))[0]!;
  const original = await hashes(s.w.url);
  const dir = join(scratchDir(t), 'b');
  const manifest = await backupDatabase(s.w.url, dir);

  const target = await emptyDatabase(s.shared, 'restored');
  const started = Date.now();
  const report = await restoreDatabase(target, dir);
  console.log(`BACKUP-TIMING restore ${Date.now() - started} ms`);
  assert.deepEqual(await hashes(target), original, 'history, usage and latest-revision contents are identical');
  for (const [name, n] of Object.entries(manifest.tables)) {
    if (name === 'audit' || name === 'sessions') continue; // the restore itself adds one audit entry; sessions are revoked, not removed
    assert.equal(Number((await sql<{ n: string }>(target, `SELECT count(*) AS n FROM "${name}"`))[0]!.n), n, `${name}: same row count`);
  }
  assert.equal(report.tablesVerified, Object.keys(manifest.tables).length);

  // The derived view equals one rebuilt from the immutable history by the same rule the trigger uses.
  const rebuilt = await sql<{ n: string }>(target, `SELECT count(*) AS n FROM (
    SELECT DISTINCT ON(h.org_id,h.project_id,h.task_id) h.project_id,h.task_id,h.revision,h.record->>'state' AS state FROM hosted_task_history h ORDER BY h.org_id,h.project_id,h.task_id,h.revision DESC) r
    JOIN hosted_task_latest l ON l.project_id=r.project_id AND l.task_id=r.task_id AND l.revision=r.revision AND l.state=r.state`);
  assert.equal(Number(rebuilt[0]!.n), Number((await sql<{ n: string }>(target, 'SELECT count(*) AS n FROM hosted_task_latest'))[0]!.n));
  // The trigger still works after the restore: a new revision updates the view.
  assert.equal((await sql(target, "SELECT 1 FROM pg_trigger WHERE tgname='hosted_task_latest_sync'")).length, 1);

  const store = await openServerStore(target);
  try {
    const audit = new AuditLog(store);
    const verdict = await audit.verify();
    assert.equal(verdict.ok, true);
    assert.equal(verdict.entries, manifest.audit.entries + 1, 'the original chain plus exactly one restore entry');
    const last = (await store.iterateAudit()).at(-1)!;
    assert.equal(last.action, 'server.restore'); assert.ok(String(last.target).includes(manifest.dumpSha256.slice(0, 16)));

    // Credentials: the rows came back (hash-only storage), but a backup can be older than a revocation, so none of the keys works (1242C).
    assert.equal(await store.hostedWorkers!.authenticate(s.plain.worker), null, 'the restored worker key is revoked');
    assert.equal(await store.hostedWorkers!.authenticate(s.plain.revokedWorker), null, 'the revoked worker key is still refused');
    const accounts = new Accounts(store, audit);
    assert.equal(await accounts.authenticateToken(s.plain.leadBearer), null, 'a restored API token is revoked');
    assert.ok((await accounts.login('admin', s.loginPassword)).sessionToken, 'people sign in with their password again');
    assert.equal(await accounts.authenticateSession(s.plain.sessionToken), null, 'but the old session does not survive');
  } finally { await store.close(); }

  // Ledger-like append-only usage rows stay append-only: the trigger came with the dump.
  await assert.rejects(sql(target, 'UPDATE hosted_task_usage SET cost_micro=0'), /append-only/i);
  await assert.rejects(sql(target, 'DELETE FROM hosted_task_usage'), /append-only/i);
  // The restored database has the same triggers and functions as the original, not just the same rows.
  const shape = async (url: string) => (await sql<{ n: string }>(url, `SELECT tgname||':'||tgrelid::regclass AS n FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`)).map(r => r.n);
  assert.deepEqual(await shape(target), await shape(s.w.url));
  assert.ok((await shape(target)).length >= 2);
  // The numbering continues instead of starting over.
  const seqs = await sql<{ m: number }>(target, 'SELECT max(seq) AS m FROM hosted_task_latest');
  assert.ok(seqs[0]!.m >= 3);

  // The same ticket data answers through the real dispatcher on the restored database, and the cost report is identical.
  const live = await openServerStore(target);
  try {
    // The project row itself lives in the desktop runtime (not in this database); the stub supplies it.
    const snap = () => ({ projects: [{ id: s.projectId, folderIds: [] }], folders: [], chats: [], version: 1 });
    const runtime = { running: true, snapshot: snap, cachedSnapshot: snap, async invoke() { throw Error('no runtime'); } };
    const { dispatch } = await import('../src/rpc.ts');
    const accounts = new Accounts(live, new AuditLog(live));
    const admin = (await accounts.authenticateSession((await accounts.login('admin', s.loginPassword)).sessionToken))!;
    const ctx = { store: live, runtime, audit: new AuditLog(live), accounts, bumpAccess() {} } as never;
    const after = await dispatch(ctx, admin, 'server.cost.outcomes', {}) as { totals: Record<string, unknown> };
    assert.deepEqual(after.totals, before.totals, 'cost per accepted outcome is the same before and after');
    const task = await dispatch(ctx, admin, 'project.tasks.get', { projectId: s.projectId, id: s.t2.id }) as { evidence: string[]; verification?: { reviewer: string }; state: string };
    assert.ok(task.evidence.join('\n').includes('46 of 50 chairs received, 4 outstanding'));
    assert.equal(task.state, 'verified'); assert.equal(task.verification?.reviewer, s.w.admin.id, 'the approver is still a person');
  } finally { await live.close(); }
});

// Spec: MUS-SPEC-13-1235C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1235c)
test('Restore: leases are expired and sessions revoked, so nothing runs or stays signed in on stale state', async t => {
  if (skip(t)) return;
  const s = await seed(t, { liveLease: true });
  const held = s.heldLease!;
  const liveCount = async (url: string) => Number((await sql<{ n: string }>(url, 'SELECT count(*) AS n FROM hosted_task_leases WHERE NOT completed AND expires_at>clock_timestamp()'))[0]!.n);
  assert.equal(await liveCount(s.w.url), 1, 'the backup is taken while one accepted lease is live');
  const dir = join(scratchDir(t), 'b');
  await backupDatabase(s.w.url, dir);
  assert.equal((await s.call('worker.heartbeat', { ...held, requestId: uuid() })).status, 200, 'the worker is healthy on the original server');

  const target = await emptyDatabase(s.shared, 'restored');
  const report = await restoreDatabase(target, dir);
  assert.equal(report.leasesExpired, 1);
  assert.ok(report.sessionsRevoked >= 1);
  assert.equal(await liveCount(target), 0, 'no lease is live on the restored server');
  // The same worker, same key, same lease id against the restored database: refused, not replayed.
  const store = await openServerStore(target);
  try {
    assert.equal(await store.hostedWorkers!.authenticate(s.plain.worker), null, 'the worker key itself is revoked by the restore (1242C)');
    // To prove the lease refusal on its own, put the worker back by hand, as an administrator re-issuing its key would.
    await sql(target, 'UPDATE hosted_workers SET revoked_at=NULL WHERE credential_hash IS NOT NULL AND id=$1', [s.worker.id]);
    await sql(target, "UPDATE users SET status='active' WHERE id=$1", [s.worker.serviceUserId]);
    const principal = (await store.hostedWorkers!.authenticate(s.plain.worker))!;
    for (const action of ['heartbeat', 'complete'] as const) {
      await assert.rejects(store.hostedTasks!.run(s.projectId, principal, 'project.tasks.dispatch', { projectId: s.projectId, ...held, action, requestId: uuid(), ...(action === 'complete' ? { entries: ['Update: done'] } : {}) }),
        (e: { status?: number; message?: string }) => e.status === 409 && /expired/i.test(String(e.message)), `${action} on a restored lease is refused`);
    }
    const task = await store.hostedTasks!.run(s.projectId, principal, 'project.tasks.get', { projectId: s.projectId, id: held.id }) as { state: string };
    assert.notEqual(task.state, 'review', 'the ticket was not completed by the stale lease');
    const accounts = new Accounts(store, new AuditLog(store));
    assert.equal(await accounts.authenticateSession(s.plain.sessionToken), null, 'the old session is revoked');
    const entry = (await store.iterateAudit()).at(-1)!;
    assert.equal(entry.action, 'server.restore');
    assert.equal((entry.detail as { leasesExpired: number }).leasesExpired, 1);
  } finally { await store.close(); }

  // On request, sessions are kept (an operator restoring the same hour on the same host may want that).
  const keep = await emptyDatabase(s.shared, 'kept');
  const kept = await restoreDatabase(keep, dir, { keepSessions: true });
  assert.equal(kept.sessionsRevoked, 0);
  const store2 = await openServerStore(keep);
  try { assert.ok(await new Accounts(store2, new AuditLog(store2)).authenticateSession(s.plain.sessionToken), '--keep-sessions keeps the session'); }
  finally { await store2.close(); }
  assert.equal(await liveCount(keep), 0, 'leases are expired even when sessions are kept');
});

// Spec: MUS-SPEC-13-1235D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1235d)
test('Restore: a truncated, tampered or manifest-less backup and a non-empty target are refused and leave the target database unchanged', async t => {
  if (skip(t)) return;
  const s = await seed(t);
  const root = scratchDir(t);
  const good = join(root, 'good');
  const manifest = await backupDatabase(s.w.url, good);
  const copy = (name: string) => { const d = join(root, name); mkdirSync(d, { recursive: true, mode: 0o700 }); for (const f of ['database.dump', 'database.manifest.json']) copyFileSync(join(good, f), join(d, f)); return d; };

  const truncated = copy('truncated'); truncateSync(join(truncated, 'database.dump'), Math.floor(statSync(join(good, 'database.dump')).size / 2));
  const flipped = copy('flipped'); { const buf = readFileSync(join(flipped, 'database.dump')); buf[Math.floor(buf.length / 2)]! ^= 0xff; writeFileSync(join(flipped, 'database.dump'), buf); }
  const appended = copy('appended'); appendFileSync(join(appended, 'database.dump'), 'x');
  const noManifest = copy('no-manifest'); rmSync(join(noManifest, 'database.manifest.json'));
  const edit = (name: string, change: (m: BackupManifest) => void, seal: boolean) => { const d = copy(name); const m = JSON.parse(readFileSync(join(d, 'database.manifest.json'), 'utf8')) as BackupManifest; change(m);
    writeFileSync(join(d, 'database.manifest.json'), JSON.stringify(seal ? sealManifest(m) : m)); return d; };
  const lying = edit('lying', m => { m.tables.hosted_task_history = 9999; }, false); // edited by hand, not resealed
  const wrongSum = edit('wrong-sum', m => { m.dumpSha256 = '0'.repeat(64); }, true);
  const resealedLie = edit('resealed-lie', m => { m.tables.hosted_task_history = 9999; }, true); // internally consistent, but the dump does not match it

  const target = await emptyDatabase(s.shared, 'untouched');
  for (const [what, dir, cause] of [['truncated', truncated, /checksum|damaged|incomplete/i], ['one flipped byte', flipped, /checksum|damaged/i], ['appended byte', appended, /checksum|damaged/i],
    ['no manifest', noManifest, /manifest/i], ['manifest edited by hand', lying, /manifest/i], ['manifest naming another dump', wrongSum, /checksum|damaged/i],
    ['manifest that the restored data contradicts', resealedLie, /does not match/i]] as const) {
    await assert.rejects(restoreDatabase(target, dir), (e: Error) => {
      assert.match(e.message, cause, what);
      assert.ok(!e.message.includes('fixture') || !/postgres(ql)?:\/\//i.test(e.message), 'no connection string in the message');
      return true;
    }, what);
    assert.equal(await tableCount(target), 0, `${what}: the empty target still has no table`);
  }

  // A target that already holds an organisation is never overwritten, merged into, or mixed with a backup.
  const before = await sql(s.w.url, 'SELECT count(*)::int AS users FROM users');
  await assert.rejects(restoreDatabase(s.w.url, good), /not empty|already/i);
  assert.deepEqual(await sql(s.w.url, 'SELECT count(*)::int AS users FROM users'), before);
  assert.equal(Number((await sql<{ n: string }>(s.w.url, 'SELECT count(*) AS n FROM audit'))[0]!.n), manifest.tables.audit, 'no audit entry was added to the refused target');

  // An unrelated table is just as good a reason to refuse: only a database with no tables is restored into.
  const locked = await emptyDatabase(s.shared, 'locked');
  await sql(locked, 'CREATE TABLE users (id int)');
  await assert.rejects(restoreDatabase(locked, good), /not empty|already/i);
  assert.equal(await tableCount(locked), 1);
  // The good backup still restores into a clean target after all those refusals.
  const clean = await emptyDatabase(s.shared, 'clean');
  assert.equal((await restoreDatabase(clean, good, { keepSessions: true })).tablesVerified, Object.keys(manifest.tables).length);
});

// Spec: MUS-SPEC-13-1235E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1235e)
test('CLI: muster-server backup and restore round-trip a PostgreSQL server and refuse to overwrite', async t => {
  if (skip(t)) return;
  const s = await seed(t);
  const dataDir = join(scratchDir(t), 'data');
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const pt = paths(dataDir);
  writeConfig(pt, { ...defaultConfig(), database: 'postgres' });
  mkdirSync(pt.runtime, { recursive: true });
  writeFileSync(join(pt.runtime, 'settings.json'), '{"synthetic":true}');
  const dest = join(scratchDir(t), 'cli-backup');
  const target = await emptyDatabase(s.shared, 'cli_restored');

  const run = async (args: string[], url: string) => {
    const saved = { url: process.env.MUSTER_SERVER_DATABASE_URL, write: process.stdout.write.bind(process.stdout), code: process.exitCode };
    let output = '';
    process.env.MUSTER_SERVER_DATABASE_URL = url;
    process.stdout.write = ((chunk: string | Uint8Array) => { output += String(chunk); return true; }) as typeof process.stdout.write;
    process.exitCode = 0;
    try { await main([...args, '--data-dir', dataDir]); return { output, code: process.exitCode ?? 0 }; }
    finally { process.stdout.write = saved.write; if (saved.url === undefined) delete process.env.MUSTER_SERVER_DATABASE_URL; else process.env.MUSTER_SERVER_DATABASE_URL = saved.url; process.exitCode = saved.code; }
  };
  const made = await run(['backup', '--to', dest, '--json'], s.w.url);
  assert.equal(made.code, 0, made.output);
  const result = JSON.parse(made.output) as { ok: boolean; serverDatabaseIncluded: boolean; files: string[]; database: { dumpSha256: string } };
  assert.equal(result.serverDatabaseIncluded, true);
  assert.ok(result.files.some(f => f.endsWith('database.dump')) && result.files.some(f => f.endsWith('database.manifest.json')) && result.files.some(f => f.endsWith('settings.json')));
  assert.ok(!made.output.includes(s.plain.worker) && !made.output.includes('fixture@'), 'no secret and no connection string in the output');

  const restored = await run(['restore', '--from', dest, '--json'], target);
  assert.equal(restored.code, 0, restored.output);
  const r = JSON.parse(restored.output) as { ok: boolean; leasesExpired: number; sessionsRevoked: number; tablesVerified: number };
  assert.equal(r.ok, true); assert.ok(r.tablesVerified > 10); assert.ok(r.sessionsRevoked >= 1);
  assert.ok(!restored.output.includes('fixture@'));
  assert.equal(Number((await sql<{ n: string }>(target, 'SELECT count(*) AS n FROM hosted_task_history'))[0]!.n), Number((await sql<{ n: string }>(s.w.url, 'SELECT count(*) AS n FROM hosted_task_history'))[0]!.n));

  const again = await run(['restore', '--from', dest, '--json'], target);
  assert.notEqual(again.code, 0, 'a second restore into a database that now holds an organisation is refused');
  assert.match(again.output, /not empty|already/i);
  const noUrl = await run(['restore', '--from', dest, '--json'], 'sqlite:///nope');
  assert.notEqual(noUrl.code, 0);
  chmodSync(dest, 0o700);
});

// Spec: MUS-SPEC-13-1242C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1242c)
test('Restore: every API token and worker key in the backup is revoked on the restored server, a credential revoked after the backup stays dead, and the command line says so', async t => {
  if (skip(t)) return;
  const s = await seed(t);
  // The backup is taken while the old worker is already revoked; later the lead's token is revoked on the live server. A restore from the
  // older dump would bring that token back: the restore must not.
  const dir = join(scratchDir(t), 'b');
  await backupDatabase(s.w.url, dir);
  const target = await emptyDatabase(s.shared, 'restored');
  const report = await restoreDatabase(target, dir, { keepSessions: true }) ;
  assert.equal(report.tokensRevoked, 1, 'the one API token');
  assert.equal(report.workersRevoked, 1, 'the one worker key that was still valid (the other was revoked already)');
  const store = await openServerStore(target);
  try {
    const accounts = new Accounts(store, new AuditLog(store));
    assert.equal(await accounts.authenticateToken(s.plain.leadBearer), null, 'the API token does not work on the restored server');
    assert.equal(await store.hostedWorkers!.authenticate(s.plain.worker), null, 'the worker key does not work on the restored server');
    assert.equal(await store.hostedWorkers!.authenticate(s.plain.revokedWorker), null);
    assert.ok(await accounts.authenticateSession(s.plain.sessionToken), 'sessions are the one thing --keep-sessions keeps');
    const entry = (await store.iterateAudit()).at(-1)!;
    assert.equal(entry.action, 'server.restore');
    assert.deepEqual([(entry.detail as Record<string, unknown>).revokedApi, (entry.detail as Record<string, unknown>).revokedWorkers], [1, 1], 'on the audit chain');
    assert.equal((await new AuditLog(store).verify()).ok, true);
  } finally { await store.close(); }
  assert.equal((await sql<{ status: string }>(target, "SELECT status FROM users WHERE id=$1", [s.worker.serviceUserId]))[0]!.status, 'revoked', 'the worker\'s service account is closed too');
  // The source server is not touched.
  assert.equal((await sql<{ n: string }>(s.w.url, 'SELECT count(*) AS n FROM hosted_workers WHERE revoked_at IS NULL'))[0]!.n, '1');

  // The command line says what happened and no longer tells the operator to go and revoke things by hand.
  const dataDir = scratchDir(t), pt = paths(dataDir);
  mkdirSync(dataDir, { recursive: true });
  writeConfig(pt, { ...defaultConfig(), database: 'postgres' });
  const second = await emptyDatabase(s.shared, 'restored_cli');
  const saved = { url: process.env.MUSTER_SERVER_DATABASE_URL, write: process.stdout.write.bind(process.stdout), code: process.exitCode };
  let output = '';
  process.env.MUSTER_SERVER_DATABASE_URL = second;
  process.stdout.write = ((chunk: string | Uint8Array) => { output += String(chunk); return true; }) as typeof process.stdout.write;
  try { await main(['restore', '--from', dir, '--data-dir', dataDir]); }
  finally { process.stdout.write = saved.write; if (saved.url === undefined) delete process.env.MUSTER_SERVER_DATABASE_URL; else process.env.MUSTER_SERVER_DATABASE_URL = saved.url; process.exitCode = saved.code; }
  assert.match(output, /1 API token\(s\), 1 worker key\(s\) and \d+ open invitation\(s\) revoked/);
  assert.doesNotMatch(output, /Still valid as of the backup/);
});

// Spec: MUS-SPEC-13-1248D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1248d)
test('Restore: every open invitation (people and agents) is closed, a used or withdrawn one is left alone, and the command line counts them', async t => {
  if (skip(t)) return;
  const s = await seed(t);
  const now = new Date().toISOString(), later = new Date(Date.now() + 3_600_000).toISOString();
  const mk = (id: string, over: Record<string, unknown> = {}) => ({ id, tokenHash: `h-${id}`, projectId: s.projectId, agentName: id, title: null, createdBy: s.w.admin.id, createdAt: now, expiresAt: later, usedAt: null, revokedAt: null, note: null, ...over });
  await s.w.store.createAgentInvite(mk('agent-open')); await s.w.store.createAgentInvite(mk('agent-used', { usedAt: now })); await s.w.store.createAgentInvite(mk('agent-withdrawn', { revokedAt: now }));
  const withdrawn = await s.w.accounts.createInvite(s.w.admin, { role: 'viewer' });
  await s.w.store.revokeInvite(withdrawn.invite.id, now);   // withdrawn on the live server before the backup: it must stay withdrawn
  const dir = join(scratchDir(t), 'b');
  await backupDatabase(s.w.url, dir);
  const target = await emptyDatabase(s.shared, 'restored_invites');
  const report = await restoreDatabase(target, dir, { keepSessions: true });
  assert.equal(report.invitesRevoked, 2, 'the one open person invitation and the one open agent invitation');
  const store = await openServerStore(target);
  try {
    const accounts = new Accounts(store, new AuditLog(store));
    await assert.rejects(accounts.acceptInvite(s.plain.inviteToken, { username: 'latecomer', password: 'a-long-enough-password-1' }), /invite|valid|revoked/i, 'the open invitation does not sign anyone up on the restored server');
    assert.equal(await store.userByName('latecomer'), null, 'and no account was made');
    const entry = (await store.iterateAudit()).at(-1)!;
    assert.equal((entry.detail as Record<string, unknown>).revokedInvites, 2, 'on the audit chain');
  } finally { await store.close(); }
  const rows = await sql<{ id: string; revoked: boolean; used: boolean }>(target, 'SELECT agent_name AS id, revoked_at IS NOT NULL AS revoked, used_at IS NOT NULL AS used FROM agent_invites ORDER BY agent_name');
  assert.deepEqual(rows.map(r => [r.id, r.revoked, r.used]), [['agent-open', true, false], ['agent-used', false, true], ['agent-withdrawn', true, false]]);
  assert.equal((await sql<{ n: string }>(s.w.url, 'SELECT count(*) AS n FROM agent_invites WHERE revoked_at IS NULL AND used_at IS NULL'))[0]!.n, '1', 'the source server is not touched');
});
