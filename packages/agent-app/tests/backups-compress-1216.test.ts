/** #1216: backups are stored compressed, unchanged scheduled backups are skipped, and older backups are compressed safely in the background. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { zstdDecompressSync } from 'node:zlib';
import { applyPendingRestore, BACKUP_DIR, compressLegacyBackups, listBackups, pendingRestore, stageRestore, takeBackup, verifyBackup } from '../src/runtime/backups.ts';
import { backupsClock, createBackupsDomain } from '../src/runtime/domains/backups.ts';
import type { BackupEntry, BackupStatus } from '../src/shared/domains/backups-protocol.ts';
import { FakeClock } from './wave1-harness.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const NAMES = ['muster-agent.sqlite', 'muster-project-tasks.sqlite'];

async function fixture(t: TestContext, rows = 2000, text = (i: number) => `message ${i} ${'the quick brown fox jumps over the lazy dog '.repeat(8)}`) {
  const d = await mkdtemp(join(tmpdir(), 'muster-1216-'));
  t.after(async () => {
    backupsClock.now = undefined; backupsClock.timers = undefined; backupsClock.startupDelayMs = undefined; backupsClock.migrateDelayMs = undefined;
    await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const a = new DatabaseSync(join(d, NAMES[0]!)); a.exec('PRAGMA journal_mode=WAL; CREATE TABLE t(v TEXT);');
  const insert = a.prepare('INSERT INTO t VALUES (?)');
  a.exec('BEGIN'); for (let i = 0; i < rows; i++) insert.run(text(i)); a.exec('COMMIT');
  const b = new DatabaseSync(join(d, NAMES[1]!)); b.exec("CREATE TABLE tasks(v TEXT); INSERT INTO tasks VALUES('task');");
  t.after(() => { for (const x of [a, b]) try { x.close(); } catch { /* closed by the test */ } });
  return { d, a, b };
}
/** A backup in the format every version before #1216 wrote: VACUUM INTO copies, uncompressed, and a manifest without sizes on disk. */
function legacyBackup(d: string, at: Date, suffix = 'a1b2c3'): string {
  const id = `${at.toISOString().replace(/[:.]/g, '-')}-${suffix}`, dir = join(d, BACKUP_DIR, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const files = NAMES.map(name => {
    const db = new DatabaseSync(join(d, name), { readOnly: true });
    try { db.exec(`VACUUM INTO '${join(dir, name).replace(/'/g, "''")}'`); } finally { db.close(); }
    chmodSync(join(dir, name), 0o600);
    const buf = readFileSync(join(dir, name));
    return { name, bytes: buf.length, sha256: sha(buf) };
  });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ id, createdAt: at.toISOString(), trigger: 'schedule', appVersion: '0.3.26', files }, null, 2), { mode: 0o600 });
  return id;
}
const rowsIn = (file: string) => { const x = new DatabaseSync(file, { readOnly: true }); try { return (x.prepare('SELECT COUNT(*) AS n FROM t').get() as { n: number }).n; } finally { x.close(); } };
const ctx = (d: string, events: unknown[] = []) => ({ dataDir: d, emit: (e: unknown) => { events.push(e); } }) as never;
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 500; i++) { if (check()) return; await new Promise(r => setTimeout(r, 10)); }
  assert.fail(`timed out waiting for ${what}`);
}
const useFakeClock = (startupDelayMs = 1000) => {
  const clock = new FakeClock();
  backupsClock.now = clock.now; backupsClock.timers = { set: clock.set, clear: clock.clear }; backupsClock.startupDelayMs = startupDelayMs;
  return clock;
};

// Spec: MUS-SPEC-20-1216A (docs/spec/clauses/20-performance.md#mus-spec-20-1216a)
test('a backup is stored compressed and its manifest records the database hash and both sizes', async t => {
  const { d } = await fixture(t);
  const e = (await takeBackup(d, 'manual', '0.3.27'))!;
  const dir = join(d, BACKUP_DIR, e.id);
  assert.deepEqual(readdirSync(dir).sort(), ['manifest.json', ...NAMES.map(n => `${n}.zst`)], 'only the compressed copies are kept');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { files: { name: string; bytes: number; sha256: string; compression?: string; storedBytes?: number }[] };
  for (const f of manifest.files) {
    const stored = join(dir, `${f.name}.zst`);
    assert.equal(f.compression, 'zstd', f.name);
    assert.equal(f.storedBytes, statSync(stored).size, `${f.name}: stored bytes`);
    assert.equal(statSync(stored).mode & 0o777, 0o600, `${f.name}: readable only by you`);
    const raw = zstdDecompressSync(readFileSync(stored));
    assert.equal(raw.length, f.bytes, `${f.name}: database bytes`);
    assert.equal(sha(raw), f.sha256, `${f.name}: the hash is of the database, not the compressed file`);
  }
  assert.equal(e.bytes, manifest.files.reduce((n, f) => n + f.storedBytes!, 0), 'the size shown is what the backup takes on disk');
  assert.equal(e.databaseBytes, manifest.files.reduce((n, f) => n + f.bytes, 0));
  assert.ok(e.bytes * 3 < e.databaseBytes!, `stored ${e.bytes} bytes for ${e.databaseBytes} bytes of databases`);
  const out = join(d, 'check.sqlite'); writeFileSync(out, zstdDecompressSync(readFileSync(join(dir, `${NAMES[0]}.zst`))));
  assert.equal(rowsIn(out), 2000, 'the stored database opens and holds the live rows');
});

// Spec: MUS-SPEC-20-1216B (docs/spec/clauses/20-performance.md#mus-spec-20-1216b)
test('compressed and older uncompressed backups both verify, and a restore of either puts the same data back', async t => {
  const { d, a } = await fixture(t, 50);
  const live = join(d, NAMES[0]!);
  const old = legacyBackup(d, new Date('2026-12-01T00:00:00Z'));
  a.exec("INSERT INTO t VALUES('after the old backup')");
  const fresh = (await takeBackup(d, 'manual', null, new Date('2026-12-02T00:00:00Z')))!;
  assert.ok(fresh.files.every(f => f.compression === 'zstd'), 'the new backup is compressed');
  a.exec("INSERT INTO t VALUES('only live')"); a.exec('PRAGMA wal_checkpoint(TRUNCATE)'); a.close();
  for (const id of [old, fresh.id]) assert.equal((await verifyBackup(d, id)).id, id);
  await stageRestore(d, fresh.id);
  assert.match(applyPendingRestore(d)!, /Restored the backup/); assert.equal(rowsIn(live), 51, 'the compressed backup is back');
  await stageRestore(d, old);
  assert.match(applyPendingRestore(d)!, /Restored the backup/); assert.equal(rowsIn(live), 50, 'the older uncompressed backup is back');
  // A damaged compressed file is refused, and nothing is staged.
  const stored = join(d, BACKUP_DIR, fresh.id, `${NAMES[0]}.zst`), buf = readFileSync(stored);
  buf[buf.length >> 1]! ^= 0xff; writeFileSync(stored, buf);
  await assert.rejects(verifyBackup(d, fresh.id), /changed after it was made/);
  await assert.rejects(stageRestore(d, fresh.id), /changed after it was made/);
  assert.equal(pendingRestore(d), null);
});

// Spec: MUS-SPEC-20-1216C (docs/spec/clauses/20-performance.md#mus-spec-20-1216c)
test('a scheduled backup is skipped when nothing changed, and a change or a manual backup always makes one', async t => {
  const { d, a, b } = await fixture(t, 50);
  let minute = 0; const at = () => new Date(Date.UTC(2026, 11, 1, 0, minute++));
  const scheduled = () => takeBackup(d, 'schedule', null, at(), { unlessUnchanged: true });
  assert.ok(await scheduled(), 'the first backup is always made');
  assert.equal(await scheduled(), null, 'nothing changed: skipped');
  assert.equal(listBackups(d).length, 1);
  assert.ok(await takeBackup(d, 'manual', null, at()), 'a manual backup is never skipped');
  assert.equal(listBackups(d).length, 2);
  a.exec("INSERT INTO t VALUES('changed')");
  assert.ok(await scheduled(), 'a change to the chat database makes a backup');
  b.exec("INSERT INTO tasks VALUES('changed')");
  assert.ok(await scheduled(), 'a change to the task database makes a backup');
  assert.equal(await scheduled(), null);
  rmSync(join(d, BACKUP_DIR, listBackups(d)[0]!.id, `${NAMES[0]}.zst`));
  assert.ok(await scheduled(), 'the newest backup lost a file: a new one is made');
  const extra = new DatabaseSync(join(d, 'muster-extra.sqlite')); extra.exec('CREATE TABLE x(v)'); extra.close();
  assert.ok(await scheduled(), 'a new database makes a backup');
  const count = listBackups(d).length;

  // Through the domain: the skipped run is recorded as a check, and the next one is an interval after it.
  const clock = useFakeClock();
  const m = createBackupsDomain(ctx(d)), status = () => m.handlers['backups.status']!({}) as BackupStatus;
  await clock.advance(1000); await until(() => !status().running, 'the scheduled run');
  assert.equal(status().backups.length, count, 'nothing changed: no backup');
  assert.equal(status().lastError, null);
  assert.equal(status().lastCheckedAt, new Date(clock.now()).toISOString());
  assert.equal(status().nextAt, new Date(clock.now() + 24 * 3_600_000).toISOString());
  assert.equal(clock.pending, 1);
  await m.handlers['backups.run']!({});
  assert.equal(status().backups.length, count + 1, 'a manual backup is made anyway');
  m.dispose?.();
});

// Spec: MUS-SPEC-20-1216D (docs/spec/clauses/20-performance.md#mus-spec-20-1216d)
test('older uncompressed backups are compressed in the background, and an interruption at any step keeps a backup that verifies', async t => {
  const { d } = await fixture(t);
  const dirOf = (id: string) => join(d, BACKUP_DIR, id);
  const sizeOf = (id: string) => readdirSync(dirOf(id)).reduce((n, f) => n + statSync(join(dirOf(id), f)).size, 0);
  let day = 1;
  for (const step of ['written', 'checked', 'manifest'] as const) {
    const id = legacyBackup(d, new Date(Date.UTC(2026, 10, day++)));
    const before = sizeOf(id);
    await assert.rejects(compressLegacyBackups(d, { stop: s => { if (s === step) throw new Error(`stopped after ${s}`); } }), /stopped after/);
    assert.equal((await verifyBackup(d, id)).id, id, `the backup verifies after a stop once ${step}`);
    const done = await compressLegacyBackups(d);
    assert.deepEqual(done.compressed, [id], `the next run finishes it (${step})`);
    assert.deepEqual(readdirSync(dirOf(id)).sort(), ['manifest.json', ...NAMES.map(n => `${n}.zst`)], `no stray files after a stop once ${step}`);
    const entry = await verifyBackup(d, id);
    assert.ok(entry.files.every(f => f.compression === 'zstd' && f.storedBytes === statSync(join(dirOf(id), `${f.name}.zst`)).size));
    assert.ok(sizeOf(id) * 3 < before, `${step}: ${sizeOf(id)} bytes, was ${before}`);
  }
  assert.deepEqual((await compressLegacyBackups(d)).compressed, [], 'nothing left to do');

  // A backup whose original no longer matches its manifest is never replaced.
  const broken = legacyBackup(d, new Date(Date.UTC(2026, 10, 20)), 'bad000');
  writeFileSync(join(dirOf(broken), NAMES[1]!), 'not the database it was');
  const result = await compressLegacyBackups(d);
  assert.deepEqual(result.failed.map(f => f.id), [broken]);
  assert.deepEqual(readdirSync(dirOf(broken)).sort(), ['manifest.json', ...NAMES], 'left exactly as it was');
  rmSync(dirOf(broken), { recursive: true });

  // A restore staged by an older version reads the uncompressed backup at the next start, so that backup waits.
  const staged = legacyBackup(d, new Date(Date.UTC(2026, 10, 21)), 'cafe00');
  writeFileSync(join(d, 'restore-pending.json'), JSON.stringify({ id: staged, createdAt: '2026-11-21T00:00:00.000Z', requestedAt: '2026-12-01T00:00:00.000Z' }));
  assert.deepEqual((await compressLegacyBackups(d)).skipped, [staged]);
  assert.ok(existsSync(join(dirOf(staged), NAMES[0]!)));
  rmSync(join(d, 'restore-pending.json'));

  // The domain compresses older backups after a delay, with one timer for it only when there is something to do.
  const clock = useFakeClock(); backupsClock.migrateDelayMs = 500;
  const events: unknown[] = [];
  const m = createBackupsDomain(ctx(d, events));
  assert.equal(clock.pending, 2, 'the schedule timer and the one-off compression timer');
  await clock.advance(600);
  await until(() => listBackups(d).find(b => b.id === staged)!.files.every(f => f.compression === 'zstd'), 'the background compression');
  await until(() => events.length > 0, 'the change event');
  m.dispose?.();
  const again = createBackupsDomain(ctx(d));
  assert.equal(clock.pending, 1, 'nothing left to compress: only the schedule timer');
  again.dispose?.();
});

// Spec: MUS-SPEC-20-1216E (docs/spec/clauses/20-performance.md#mus-spec-20-1216e)
test('taking a backup keeps the event loop turning', async t => {
  const { d } = await fixture(t, 30_000, () => randomBytes(200).toString('hex'));
  assert.ok(statSync(join(d, NAMES[0]!)).size + statSync(join(d, `${NAMES[0]}-wal`)).size > 10 * 1024 * 1024, 'a database of more than 10 MB');
  let turns = 0, longest = 0, last = performance.now();
  const tick = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; turns++; }, 1);
  let entry: BackupEntry | null;
  try { last = performance.now(); entry = await takeBackup(d, 'manual', null); } finally { clearInterval(tick); }
  assert.ok(entry);
  assert.ok(turns >= 5, `timers fired ${turns} times while the backup ran`);
  assert.ok(longest < 150, `the longest stall was ${Math.round(longest)} ms`);
});

// Spec: MUS-SPEC-20-1216F (docs/spec/clauses/20-performance.md#mus-spec-20-1216f)
test('an older backup is compressed only when there is enough free disk, and is left as it was otherwise', async t => {
  const { d } = await fixture(t);
  const id = legacyBackup(d, new Date(Date.UTC(2026, 10, 1)));
  const dir = join(d, BACKUP_DIR, id);
  const snapshot = () => Object.fromEntries(readdirSync(dir).sort().map(f => [f, sha(readFileSync(join(dir, f)))]));
  const before = snapshot();
  const GiB = 1024 ** 3, asked: string[] = [];

  const low = await compressLegacyBackups(d, { freeBytes: at => { asked.push(at); return GiB; } });
  assert.deepEqual(low, { compressed: [], skipped: [id], failed: [], savedBytes: 0 }, 'skipped for this run, not failed');
  assert.deepEqual(asked, [join(d, BACKUP_DIR)], 'free space is read on the backup folder');
  assert.deepEqual(snapshot(), before, 'left exactly as it was');
  assert.equal((await verifyBackup(d, id)).id, id);

  const unknown = await compressLegacyBackups(d, { freeBytes: () => { throw new Error('statfs failed'); } });
  assert.deepEqual(unknown.skipped, [id], 'a failed reading skips it too');
  assert.deepEqual(snapshot(), before);

  const room = await compressLegacyBackups(d, { freeBytes: async () => 2 * GiB });
  assert.deepEqual(room.compressed, [id], 'a later run with room compresses it');
  assert.deepEqual(readdirSync(dir).sort(), ['manifest.json', ...NAMES.map(n => `${n}.zst`)]);
});

// Spec: MUS-SPEC-20-1216G (docs/spec/clauses/20-performance.md#mus-spec-20-1216g)
test('stopping the runtime waits for a running backup, starts no queued work, and nothing writes to the data folder after', async t => {
  const { d } = await fixture(t, 30_000, () => randomBytes(200).toString('hex'));
  const events: unknown[] = [];
  const clock = useFakeClock();
  const m = createBackupsDomain(ctx(d, events)), status = () => m.handlers['backups.status']!({}) as BackupStatus;
  await clock.advance(1000);
  assert.equal(status().running, true, 'the scheduled backup is running when the runtime stops');
  // Retention queued behind the running backup.
  const retention = m.handlers['backups.settings.set']!({ keep: 3 });
  const eventsAtStop = events.length;
  const stopped = m.dispose?.();
  assert.ok(stopped instanceof Promise, 'dispose returns a promise the runtime awaits');
  await stopped;
  assert.equal(status().running, false, 'the running backup has finished when dispose resolves');
  await retention;
  const tree = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return [`${p}/`, ...tree(p)];
    const s = statSync(p); return [`${p} ${s.size} ${s.mtimeMs}`];
  }).sort();
  const before = tree(d);
  await new Promise(r => setTimeout(r, 500));
  assert.deepEqual(tree(d), before, 'no file in the data folder is created, changed or removed after dispose');
  assert.equal(events.length, eventsAtStop, 'no change is announced after dispose');
  assert.equal(clock.pending, 0, 'no timer is left armed');
  const [entry] = listBackups(d);
  assert.equal(listBackups(d).length, 1, 'the backup that was running is kept');
  assert.equal((await verifyBackup(d, entry!.id)).id, entry!.id, 'and it verifies');
  await assert.rejects(Promise.resolve().then(() => m.handlers['backups.run']!({})), /stopping/, 'a backup asked for after stop is refused');
  // The data folder can be removed at once, without retries.
  await rm(join(d, BACKUP_DIR), { recursive: true });
});
