import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Client } from 'pg';
import { AuditLog, deriveChainKey, keyFingerprint } from '../src/audit.ts';
import { buildReadiness, type ReadinessInput } from '../src/readiness.ts';
import { backupDatabase, restoreDatabase } from '../src/store/pg-backup.ts';
import { PgBackups, type PgBackupStatus } from '../src/store/pg-backup-admin.ts';
import { cluster, skip, workspace } from './worker-harness.ts';

// Keeping backups tidy and safe: retention, a rate limit that holds across processes, key material, and the admin's Restore button.
// Real PostgreSQL and the real pg_dump / pg_restore on a throwaway cluster; the only stub is the agent runtime.

const KEYS = (dir: string) => [
  { name: 'keys/secret.key', why: 'secret', path: join(dir, 'secret.key') },
  { name: 'keys/audit-chain.keyed-from', why: 'audit anchor', path: join(dir, 'keys', 'audit-chain.keyed-from') }];
const folders = (data: string) => existsSync(data) ? readdirSync(data).filter(n => existsSync(join(data, n, 'database.manifest.json'))).sort() : [];
const tablesIn = async (url: string) => { const c = new Client({ connectionString: url }); await c.connect(); try { return Number((await c.query("SELECT count(*) AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n); } finally { await c.end(); } };
const SECRET_A = Buffer.alloc(32, 0xa1), SECRET_B = Buffer.alloc(32, 0xb2);

async function fixture(t: TestContext, options: { keep?: number; minGapMs?: number; fingerprint?: string | null } = {}) {
  const shared = cluster(t);
  const w = await workspace(t, shared);
  const dir = mkdtempSync(join(tmpdir(), 'muster-pgkeep-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'secret.key'), 'not-a-real-key-but-must-never-be-returned');
  const data = join(dir, 'data');
  // A clock the test moves, so every backup folder has its own name and the rate limit can be tested without waiting.
  const clock = { t: Date.parse('2026-12-23T10:00:00Z') };
  const make = () => new PgBackups({ url: w.url, dir: data, keys: KEYS(dir), minGapMs: options.minGapMs ?? 0, keep: options.keep, keyFingerprint: options.fingerprint ?? null, now: () => clock.t });
  const backups = make();
  Object.assign(w.extras, { pgBackups: backups });
  const take = async () => { clock.t += 60_000; return w.call('server.backup.pg.run', {}, w.adminSession) as Promise<{ name: string; pruned: { name: string }[] }>; };
  const status = () => w.call('server.backup.pg.status', {}, w.adminSession) as Promise<PgBackupStatus>;
  return { shared, w, dir, data, clock, make, backups, take, status };
}

// Spec: MUS-SPEC-13-1283A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283a)
test('Retention: after each backup only the newest `keep` verified backups stay, every removal is audited, and the newest is never removed', async t => {
  if (skip(t)) return;
  const f = await fixture(t, { keep: 2 });
  const made: string[] = [];
  for (let i = 0; i < 4; i++) made.push((await f.take()).name);
  assert.deepEqual(folders(f.data), made.slice(2), 'the two newest remain');
  const status = await f.status();
  assert.equal(status.keep, 2);
  assert.deepEqual(status.backups.map(b => b.name).sort(), made.slice(2));
  const prunes = (await f.w.store.listAudit(100)).filter(a => a.action === 'backup.pg.prune');
  assert.deepEqual(prunes.map(a => (a.detail as { name: string }).name).sort(), made.slice(0, 2), 'one audit entry per removed backup');
  for (const p of prunes) { assert.equal(p.actor, `user:${f.w.admin.id}`); assert.match(String((p.detail as { sha256: string }).sha256), /^[0-9a-f]{64}$/); }
  assert.equal((await f.w.audit.verify()).ok, true, 'the audit chain is still intact after the removals');
  // Lowering keep to 1 prunes straight away, and even keep=1 leaves the newest verified backup.
  const lowered = await f.w.call('server.backup.pg.settings', { keep: 1 }, f.w.adminSession) as { keep: number; pruned: unknown[] };
  assert.equal(lowered.keep, 1); assert.equal(lowered.pruned.length, 1);
  assert.deepEqual(folders(f.data), [made[3]]);
  for (const bad of [0, -1, 1.5, 'x', 1000, null]) await assert.rejects(f.w.call('server.backup.pg.settings', { keep: bad }, f.w.adminSession), (e: { status?: number }) => e.status === 400, String(bad));
  assert.deepEqual(folders(f.data), [made[3]], 'a refused setting removes nothing');
});

// Spec: MUS-SPEC-13-1283B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283b)
test('Retention: a pending restore, a damaged backup and a backup whose removal cannot be audited are never removed', async t => {
  if (skip(t)) return;
  const f = await fixture(t, { keep: 1 });
  const first = (await f.take()).name;
  await f.w.call('server.backup.pg.restore.prepare', { name: first }, f.w.adminSession);
  const second = (await f.take()).name, third = (await f.take()).name;
  assert.deepEqual(folders(f.data), [first, third], 'the pending restore stays; the one between is removed; the newest stays');
  assert.equal((await f.status()).pendingRestore?.name, first);
  // A damaged dump is not verified: retention leaves it alone for the administrator to look at.
  appendFileSync(join(f.data, third, 'database.dump'), 'x');
  const fourth = (await f.take()).name;
  const fifth = (await f.take()).name;
  assert.ok(folders(f.data).includes(third), 'a damaged backup is not deleted automatically');
  assert.ok(folders(f.data).includes(fifth), 'the newest verified backup stays');
  assert.equal(folders(f.data).includes(fourth), false, 'a verified backup beyond keep goes');
  assert.equal((await f.status()).backups.find(b => b.name === third)?.verified, false);
  // If the audit write fails the backup is kept: nothing is removed without a record.
  const broken = f.make();
  const before = folders(f.data);
  f.clock.t += 60_000;
  await broken.run({ beforePrune: async () => { throw new Error('audit unavailable'); } });
  assert.deepEqual(folders(f.data).filter(n => before.includes(n)), before, 'nothing that existed was removed');
  void second;
  // Cancelling the pending restore makes it prunable again.
  await f.w.call('server.backup.pg.restore.cancel', {}, f.w.adminSession);
  assert.equal((await f.status()).pendingRestore, null);
  await f.take();
  assert.equal(folders(f.data).includes(first), false);
});

// Spec: MUS-SPEC-13-1283C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283c)
test('Rate limit: a second server process on the same backup folder, or the same server after a restart, is refused too', async t => {
  if (skip(t)) return;
  const f = await fixture(t, { minGapMs: 60_000 });
  f.clock.t += 1;
  await f.backups.run();
  const other = f.make();     // a second process
  const restarted = f.make(); // the same server after a restart: nothing in memory
  for (const p of [other, restarted]) {
    const e = await p.run().then(() => null, (x: { status?: number; code?: string; message?: string }) => x);
    assert.deepEqual([e?.status, e?.code], [429, 'rate-limited']);
    assert.match(e?.message ?? '', /Try again in \d+ seconds/);
  }
  assert.equal(folders(f.data).length, 1, 'neither instance made a backup');
  // Once the gap has passed, either instance may go, and then the other is held back by that run.
  f.clock.t += 61_000;
  await other.run();
  const e = await restarted.run().then(() => null, (x: { code?: string }) => x);
  assert.equal(e?.code, 'rate-limited');
  assert.equal(folders(f.data).length, 2);
});

// Spec: MUS-SPEC-13-1283D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283d)
test('Rate limit: while one process is running a backup, another process is told it is busy, and two at the same instant make one backup', async t => {
  if (skip(t)) return;
  const f = await fixture(t, { minGapMs: 0 });
  const a = f.make(), b = f.make();
  f.clock.t += 1;
  const results = await Promise.all([a.run(), b.run()].map(p => p.then(() => 'ok', (e: { code?: string }) => e.code ?? 'error')));
  assert.deepEqual(results.sort(), ['busy', 'ok']);
  assert.equal(folders(f.data).length, 1);
  assert.equal((await b.status()).running, false, 'the running flag is cleared when the backup ends');
  // Two real operating-system processes (not two objects in one): one backup is made and the other is turned away.
  const real = await fixture(t, { minGapMs: 60_000 });
  const script = `import { PgBackups } from ${JSON.stringify(new URL('../src/store/pg-backup-admin.ts', import.meta.url).href)};
    const b = new PgBackups({ url: process.argv[1], dir: process.argv[2], keys: [], minGapMs: 60000 });
    b.run().then(() => console.log('ok'), e => console.log(e.code ?? 'error'));`;
  const child = () => new Promise<string>(ok => execFile(process.execPath, ['--experimental-transform-types', '--input-type=module', '-e', script, real.w.url, real.data], { env: { ...process.env, NODE_NO_WARNINGS: '1' } }, (_e, out) => ok(out.trim())));
  const outcomes = await Promise.all([child(), child()]);
  assert.equal(outcomes.filter(o => o === 'ok').length, 1, `exactly one process made a backup: ${outcomes}`);
  assert.ok(outcomes.every(o => ['ok', 'busy', 'rate-limited'].includes(o)), `the other was turned away: ${outcomes}`);
  assert.equal(folders(real.data).length, 1, 'one backup between the two processes');
  assert.equal(await child(), 'rate-limited', 'a third process a moment later is rate limited');
  // A restore check is limited the same way across processes.
  const limited = await fixture(t, { minGapMs: 60_000 });
  limited.clock.t += 1;
  const name = (await limited.backups.run()).name;
  limited.clock.t += 61_000;
  await limited.make().prepareRestore(name, 'u1');
  const e = await limited.make().prepareRestore(name, 'u1').then(() => null, (x: { status?: number }) => x);
  assert.equal(e?.status, 429);
});

const FINE: ReadinessInput = {
  store: 'postgres', runtimeRunning: true, tls: true, host: '0.0.0.0', publicUrl: 'https://muster.example.com', activeOwners: 1, audit: { ok: true, entries: 12, brokenAt: null },
  policy: { status: 'ok', mode: 'enforce', rules: 2 }, connectors: [], workers: null, backups: null, now: Date.parse('2026-12-23T12:00:00Z'),
};

// Spec: MUS-SPEC-13-1283E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283e)
test('Key material: the backup list and the readiness check say the secret key and chain anchors are not included, and name any this server lacks', async t => {
  if (skip(t)) return;
  const f = await fixture(t);
  await f.take();
  const status = await f.status();
  assert.equal(status.keys.included, false);
  assert.match(status.keys.warning, /do not include the secret key/i);
  assert.deepEqual(status.keys.saveSeparately.map(k => [k.name, k.present]), [['keys/secret.key', true], ['keys/audit-chain.keyed-from', false]]);
  const report = buildReadiness({ ...FINE, pgBackups: { count: 1, newestVerifiedAt: '2026-12-23T11:00:00Z', lastError: null, pendingRestore: null, keyFilesMissing: ['keys/audit-chain.keyed-from'], keep: 14 } });
  const keys = report.checks.find(c => c.id === 'backup-keys')!;
  assert.equal(keys.status, 'warn');
  assert.match(keys.detail, /Key material is not included in backups/);
  assert.match(keys.detail, /does not currently have: keys\/audit-chain\.keyed-from/);
  assert.equal(report.checks.find(c => c.id === 'database-backup')!.status, 'ok');
  assert.equal(/\/(tmp|var|Users|srv)\//.test(JSON.stringify(report)), false, 'no file path');
  assert.equal(buildReadiness({ ...FINE, pgBackups: { count: 0, newestVerifiedAt: null, lastError: null, pendingRestore: null, keyFilesMissing: [], keep: 14 } }).checks.find(c => c.id === 'database-backup')!.status, 'warn', 'no verified backup is a warning');
  assert.equal(buildReadiness({ ...FINE, pgBackups: { count: 1, newestVerifiedAt: '2026-12-23T11:00:00Z', lastError: 'pg_dump failed', pendingRestore: null, keyFilesMissing: [], keep: 14 } }).checks.find(c => c.id === 'database-backup')!.status, 'fail');
  // The warning never goes away because of what the server has: the files must be saved elsewhere, and this page cannot see that.
  assert.equal(buildReadiness({ ...FINE, pgBackups: { count: 1, newestVerifiedAt: '2026-12-23T11:00:00Z', lastError: null, pendingRestore: null, keyFilesMissing: [], keep: 14 } }).checks.find(c => c.id === 'backup-keys')!.status, 'warn');
});

// Spec: MUS-SPEC-13-1283F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283f)
test('Key material: a restore under a different secret key is refused with a clear message and leaves the target empty; the right key restores', async t => {
  if (skip(t)) return;
  const shared = cluster(t);
  const w = await workspace(t, shared);
  // The organisation's audit log is signed with key A; its anchor (where the keyed part starts) is remembered outside the database.
  const box: { n: number | null } = { n: null };
  const anchor = { get: () => box.n, set: (n: number) => { box.n = n; } };
  const live = new AuditLog(w.store, deriveChainKey(SECRET_A), anchor);
  await live.append({ actor: 'user:test', action: 'test.signed', target: 'x', detail: {} });
  await live.append({ actor: 'user:test', action: 'test.signed', target: 'y', detail: {} });
  const dir = mkdtempSync(join(tmpdir(), 'muster-pgkey-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const empty = async (name: string) => { const c = new Client({ connectionString: shared.url() }); await c.connect(); await c.query(`CREATE DATABASE ${name}`); await c.end(); return shared.url(name); };

  // 1. A backup that carries the key's fingerprint is refused before the target is touched.
  const withPrint = join(dir, 'with-fingerprint');
  const manifest = await backupDatabase(w.url, withPrint, { keyFingerprint: keyFingerprint(SECRET_A) });
  assert.equal(manifest.keyFingerprint, keyFingerprint(SECRET_A));
  assert.equal(JSON.stringify(manifest).includes(SECRET_A.toString('hex')), false, 'the key itself is not in the manifest');
  const t1 = await empty('wrong_key_one');
  await assert.rejects(restoreDatabase(t1, withPrint, { keyFingerprint: keyFingerprint(SECRET_B), openAudit: s => new AuditLog(s, deriveChainKey(SECRET_B)) }),
    (e: Error) => /different server secret key/.test(e.message) && /keys\/secret\.key/.test(e.message) && /Nothing was restored/.test(e.message));
  assert.equal(await tablesIn(t1), 0, 'the target was not touched');

  // 2. A backup from before fingerprints existed is caught by the audit chain, and the message names the key, not just "broken".
  const old = join(dir, 'no-fingerprint');
  await backupDatabase(w.url, old);
  const t2 = await empty('wrong_key_two');
  await assert.rejects(restoreDatabase(t2, old, { keyFingerprint: keyFingerprint(SECRET_B), openAudit: s => new AuditLog(s, deriveChainKey(SECRET_B), anchor) }),
    (e: Error) => /different server secret key/.test(e.message) && /undone and the target is empty again/.test(e.message));
  assert.equal(await tablesIn(t2), 0, 'the restore was undone');
  const t3 = await empty('wrong_key_three');
  await assert.rejects(restoreDatabase(t3, old, { openAudit: s => new AuditLog(s) }), (e: Error) => /different server secret key|no key is set here/.test(e.message), 'no key at all is the same problem');
  assert.equal(await tablesIn(t3), 0);

  // 3. The original key restores both.
  for (const [i, from] of [withPrint, old].entries()) {
    const target = await empty(`right_key_${i}`);
    const report = await restoreDatabase(target, from, { keepSessions: true, keyFingerprint: keyFingerprint(SECRET_A), openAudit: s => new AuditLog(s, deriveChainKey(SECRET_A), anchor) });
    assert.equal(report.ok, true);
    assert.ok(await tablesIn(target) > 0);
  }
});

// Spec: MUS-SPEC-13-1283G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283g)
test('Restore button (server side): an administrator prepares a restore; the backup is checked and marked, the live database is untouched, and it is audited', async t => {
  if (skip(t)) return;
  const f = await fixture(t, { fingerprint: keyFingerprint(SECRET_A) });
  const name = (await f.take()).name;
  const before = { tables: await tablesIn(f.w.url), audit: (await f.w.store.listAudit(1000)).length };
  const r = await f.w.call('server.backup.pg.restore.prepare', { name }, f.w.adminSession) as { pending: { name: string; requestedBy: string; sha256: string }; status: PgBackupStatus };
  assert.equal(r.pending.name, name); assert.equal(r.pending.requestedBy, f.w.admin.id);
  assert.equal(r.status.pendingRestore?.name, name);
  assert.equal(await tablesIn(f.w.url), before.tables, 'no table was dropped or created');
  const audit = await f.w.store.listAudit(1000);
  assert.equal(audit.length, before.audit + 1, 'one audit entry, nothing else changed');
  assert.deepEqual(audit.filter(a => a.action === 'backup.pg.restore.prepare').map(a => (a.detail as { name: string }).name), [name]);
  assert.equal(JSON.stringify(r.pending).includes(f.data), false, 'the pending marker names the backup, never a path');
  // The prepared backup restores with the command shown, into a new empty database, and the same dump is what was checked.
  const target = `${f.shared.url('prepared_restore')}`;
  const c = new Client({ connectionString: f.shared.url() }); await c.connect(); await c.query('CREATE DATABASE prepared_restore'); await c.end();
  const report = await restoreDatabase(target, join(f.data, name), { keepSessions: true, keyFingerprint: keyFingerprint(SECRET_A) });
  assert.equal(report.dumpSha256, r.pending.sha256);
  // Cancel clears it.
  const cancelled = await f.w.call('server.backup.pg.restore.cancel', {}, f.w.adminSession) as { status: PgBackupStatus };
  assert.equal(cancelled.status.pendingRestore, null);
  assert.equal((await f.w.store.listAudit(1000)).filter(a => a.action === 'backup.pg.restore.cancel').length, 1);
});

// Spec: MUS-SPEC-13-1283H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1283h)
test('Restore button (server side): only an administrator may use it, and a damaged, unknown or other-key backup is refused and audited', async t => {
  if (skip(t)) return;
  const f = await fixture(t, { fingerprint: keyFingerprint(SECRET_A) });
  const good = (await f.take()).name;
  await f.w.person('mia', 'member'); await f.w.person('vic', 'viewer');
  for (const who of ['mia', 'vic']) for (const [command, input] of [['server.backup.pg.restore.prepare', { name: good }], ['server.backup.pg.restore.cancel', {}], ['server.backup.pg.settings', { keep: 3 }]] as const)
    await assert.rejects(f.w.call(command, input, await f.w.session(who)), (e: { status?: number }) => e.status === 403, `${who} ${command}`);
  await assert.rejects(f.w.call('server.backup.pg.restore.prepare', { name: good }, { via: 'worker', worker: { id: 'x' }, user: f.w.adminSession.user } as never), (e: { status?: number }) => e.status === 403);
  assert.equal((await f.status()).pendingRestore, null, 'refused calls marked nothing');
  const refuse = (name: unknown) => f.w.call('server.backup.pg.restore.prepare', { name }, f.w.adminSession).then(() => null, (e: { status?: number; code?: string; message?: string }) => e);
  assert.equal((await refuse('no-such-backup'))?.status, 404);
  assert.equal((await refuse('../etc'))?.status, 404, 'a path is never followed');
  assert.equal((await refuse(5))?.status, 400);
  // Damaged: the dump no longer matches its manifest.
  const bad = (await f.take()).name;
  appendFileSync(join(f.data, bad, 'database.dump'), 'junk');
  const damaged = await refuse(bad);
  assert.deepEqual([damaged?.status, damaged?.code], [409, 'unverified']); assert.match(damaged?.message ?? '', /damaged/);
  // Made under another key.
  const other = new PgBackups({ url: f.w.url, dir: f.data, keys: [], minGapMs: 0, keyFingerprint: keyFingerprint(SECRET_B), now: () => f.clock.t + 10 * 60_000 });
  const foreign = (await other.run()).name;
  const wrong = await refuse(foreign);
  assert.deepEqual([wrong?.status, wrong?.code], [409, 'wrong-key']); assert.match(wrong?.message ?? '', /different server secret key/);
  assert.equal((await f.status()).pendingRestore, null);
  assert.deepEqual((await f.w.store.listAudit(1000)).filter(a => a.action === 'backup.pg.restore.refused').map(a => (a.detail as { reason: string }).reason).sort(), ['unverified', 'wrong-key']);
  assert.equal(existsSync(join(f.data, 'pending-restore.json')), false, 'nothing was marked');
});
