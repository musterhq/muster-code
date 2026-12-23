import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { buildReadiness, type ReadinessInput } from '../src/readiness.ts';
import { MusterServer } from '../src/server.ts';
import { PgBackups, type PgBackupsOptions, type PgBackupStatus } from '../src/store/pg-backup-admin.ts';
import { cluster, skip, until, workspace } from './worker-harness.ts';

// Automatic PostgreSQL backups: off by default, one run per due time across processes, audited as `system`, stopped with the server.
// Real PostgreSQL and the real pg_dump on a throwaway cluster. The timer's clock is injected, so nothing here waits for a real interval.

const H = 3_600_000;
const T0 = Date.parse('2026-12-23T10:00:00Z');
const folders = (data: string) => existsSync(data) ? readdirSync(data).filter(n => existsSync(join(data, n, 'database.manifest.json'))).sort() : [];

async function fixture(t: TestContext) {
  const shared = cluster(t);
  const w = await workspace(t, shared);
  const dir = mkdtempSync(join(tmpdir(), 'muster-pgsched-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const data = join(dir, 'data');
  const clock = { t: T0 };
  const make = (extra: Partial<PgBackupsOptions> = {}) => new PgBackups({ url: w.url, dir: data, keys: [], minGapMs: 0, now: () => clock.t, ...extra });
  const backups = make();
  Object.assign(w.extras, { pgBackups: backups });
  const settings = (input: object) => w.call('server.backup.pg.settings', input, w.adminSession) as Promise<{ schedule: { enabled: boolean; intervalHours: number; atHour: number | null; nextRunAt: string | null } }>;
  const status = () => w.call('server.backup.pg.status', {}, w.adminSession) as Promise<PgBackupStatus>;
  return { shared, w, dir, data, clock, make, backups, settings, status };
}

// Spec: MUS-SPEC-13-1284A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1284a)
test('Automatic backups are off by default; the environment turns them on and an administrator\'s saved setting wins over it', async t => {
  if (skip(t)) return;
  const f = await fixture(t);
  const off = (await f.status()).schedule;
  assert.deepEqual({ enabled: off.enabled, source: off.source, nextRunAt: off.nextRunAt, lastScheduledAt: off.lastScheduledAt }, { enabled: false, source: 'off', nextRunAt: null, lastScheduledAt: null });
  assert.deepEqual(await f.backups.tick(), { ran: false, skipped: 'off' });
  assert.equal(folders(f.data).length, 0, 'nothing is backed up while the schedule is off');
  // The environment variable (MUSTER_SERVER_BACKUP_INTERVAL_HOURS) turns it on when nobody has saved a setting.
  const env = f.make({ scheduleIntervalHours: 6 });
  const viaEnv = (await env.status()).schedule;
  assert.deepEqual([viaEnv.enabled, viaEnv.intervalHours, viaEnv.source], [true, 6, 'environment']);
  assert.equal((await f.make({ scheduleIntervalHours: 0 }).status()).schedule.enabled, false, 'zero is not an interval');
  assert.equal((await f.make({ scheduleIntervalHours: 999 }).status()).schedule.enabled, false, 'an out-of-range value in the environment is ignored');
  // A saved "off" beats the environment; a saved interval beats the environment's.
  await f.settings({ schedule: { enabled: false, intervalHours: 24 } });
  assert.equal((await env.status()).schedule.enabled, false);
  assert.deepEqual(await env.tick(), { ran: false, skipped: 'off' });
  await f.settings({ schedule: { enabled: true, intervalHours: 12, atHour: null } });
  const saved = (await env.status()).schedule;
  assert.deepEqual([saved.enabled, saved.intervalHours, saved.source], [true, 12, 'setting']);
});

// Spec: MUS-SPEC-13-1284B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1284b)
test('Schedule setting: administrators only, validated, audited, and it can be sent with the number to keep', async t => {
  if (skip(t)) return;
  const f = await fixture(t);
  const member = await f.w.person('mallory', 'member');
  await assert.rejects(f.w.call('server.backup.pg.settings', { schedule: { enabled: true, intervalHours: 24 } }, await f.w.session('mallory')), (e: { status?: number }) => e.status === 403);
  void member;
  const bad: unknown[] = [{ enabled: true, intervalHours: 0 }, { enabled: true, intervalHours: 169 }, { enabled: true, intervalHours: 1.5 }, { enabled: true, intervalHours: '24' }, { enabled: 'yes', intervalHours: 24 },
    { enabled: true, intervalHours: 24, atHour: 24 }, { enabled: true, intervalHours: 24, atHour: -1 }, { enabled: true, intervalHours: 24, atHour: 2.5 }, { enabled: true, intervalHours: 12, atHour: 3 }, {}, null];
  for (const schedule of bad) await assert.rejects(f.settings({ schedule }), (e: { status?: number }) => e.status === 400, JSON.stringify(schedule));
  assert.equal((await f.status()).schedule.enabled, false, 'a refused setting changes nothing');
  const r = await f.settings({ schedule: { enabled: true, intervalHours: 24, atHour: 3 }, keep: 5 }) as unknown as { schedule: { atHour: number | null }; keep: number };
  assert.equal(r.schedule.atHour, 3); assert.equal(r.keep, 5);
  const entries = (await f.w.store.listAudit(100)).filter(a => a.action === 'backup.pg.settings');
  assert.ok(entries.some(a => JSON.stringify(a.detail) === JSON.stringify({ schedule: { enabled: true, intervalHours: 24, atHour: 3 } })), 'the schedule change is audited');
  assert.ok(entries.every(a => a.actor === `user:${f.w.admin.id}`));
  await assert.rejects(f.settings({ schedule: { enabled: true, intervalHours: 24 }, keep: 0 }), (e: { status?: number }) => e.status === 400);
  assert.equal((await f.status()).keep, 5, 'a bad keep sent with a schedule refuses the whole request');
  await assert.rejects(f.settings({}), (e: { status?: number }) => e.status === 400);
});

// Spec: MUS-SPEC-13-1284C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1284c)
test('Timing: a due backup runs once, a manual backup counts, a backup missed while the server was down is made once at start-up, and a fixed hour is respected', async t => {
  if (skip(t)) return;
  const f = await fixture(t);
  await f.settings({ schedule: { enabled: true, intervalHours: 6, atHour: null } });
  const hooks: string[] = [];
  const h = { onScheduled: (m: { name: string }) => { hooks.push(m.name); } };
  assert.equal((await f.backups.tick(h)).ran, true, 'never backed up and enabled: it goes straight away');
  assert.equal(folders(f.data).length, 1);
  for (const plus of [1, 5.9]) { f.clock.t = T0 + plus * H; assert.deepEqual(await f.backups.tick(h), { ran: false, skipped: 'not-due' }, `+${plus}h`); }
  f.clock.t = T0 + 6 * H; assert.equal((await f.backups.tick(h)).ran, true, 'due after one interval');
  assert.equal(folders(f.data).length, 2);
  assert.equal((await f.status()).schedule.lastScheduledAt, new Date(T0 + 6 * H).toISOString());
  // A backup taken by hand at +9h pushes the next automatic one to +15h.
  f.clock.t = T0 + 9 * H; await f.backups.run();
  f.clock.t = T0 + 14 * H; assert.equal((await f.backups.tick(h)).skipped, 'not-due');
  assert.equal((await f.status()).schedule.nextRunAt, new Date(T0 + 15 * H).toISOString());
  // The server was down for two days: one catch-up backup at start-up, not one per missed interval.
  f.clock.t = T0 + 60 * H;
  const restarted = f.make();
  assert.equal((await restarted.tick(h)).ran, true);
  assert.equal((await restarted.tick(h)).skipped, 'not-due');
  assert.equal(hooks.length, 3);
  // A fixed hour (daily): after a backup at 10:00 the next is the first 03:00 UTC after it.
  const daily = await fixture(t);
  await daily.settings({ schedule: { enabled: true, intervalHours: 24, atHour: 3 } });
  assert.equal((await daily.backups.tick()).ran, true);
  assert.equal((await daily.status()).schedule.nextRunAt, '2026-12-24T03:00:00.000Z');
  daily.clock.t = Date.parse('2026-12-24T02:59:00Z'); assert.equal((await daily.backups.tick()).skipped, 'not-due');
  daily.clock.t = Date.parse('2026-12-24T03:00:00Z'); assert.equal((await daily.backups.tick()).ran, true);
  assert.equal((await daily.status()).schedule.nextRunAt, '2026-12-25T03:00:00.000Z');
});

// Spec: MUS-SPEC-13-1284D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1284d)
test('Two real server processes that wake at the same moment make one scheduled backup', async t => {
  if (skip(t)) return;
  const f = await fixture(t);
  await f.settings({ schedule: { enabled: true, intervalHours: 1, atHour: null } });
  const script = `import { PgBackups } from ${JSON.stringify(new URL('../src/store/pg-backup-admin.ts', import.meta.url).href)};
    const b = new PgBackups({ url: process.argv[1], dir: process.argv[2], keys: [] });
    b.tick().then(r => console.log(r.ran ? 'ran' : r.skipped ?? r.error), e => console.log('threw ' + e.message));`;
  const child = () => new Promise<string>(ok => execFile(process.execPath, ['--experimental-transform-types', '--input-type=module', '-e', script, f.w.url, f.data], { env: { ...process.env, NODE_NO_WARNINGS: '1' } }, (_e, out) => ok(out.trim())));
  const outcomes = await Promise.all([child(), child(), child()]);
  assert.equal(outcomes.filter(o => o === 'ran').length, 1, `exactly one process made the scheduled backup: ${outcomes}`);
  assert.ok(outcomes.every(o => ['ran', 'busy', 'not-due', 'rate-limited'].includes(o)), `the others stood down quietly: ${outcomes}`);
  assert.equal(folders(f.data).length, 1);
  assert.equal(await child(), 'not-due', 'a process that wakes later sees the backup already made');
  assert.equal(folders(f.data).length, 1);
});

// Spec: MUS-SPEC-13-1284E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1284e)
test('A failed scheduled backup is reported, retried after an hour and not on every look, and a prune still writes its audit entry first', async t => {
  if (skip(t)) return;
  const f = await fixture(t);
  const broken = f.make({ url: 'postgres://nobody@127.0.0.1:1/none', scheduleIntervalHours: 24 });
  const failures: string[] = [];
  const h = { onFailed: (m: string) => { failures.push(m); } };
  const first = await broken.tick(h);
  assert.equal(first.ran, false); assert.ok(first.error, 'the failure comes back');
  assert.equal(failures.length, 1);
  assert.equal((await broken.status()).lastError !== null, true);
  f.clock.t += 10 * 60_000; assert.equal((await broken.tick(h)).skipped, 'not-due', 'ten minutes later it does not try again');
  f.clock.t += 61 * 60_000; assert.ok((await broken.tick(h)).error, 'an hour on it tries again');
  assert.equal(failures.length, 2);
  // A failing audit write for a prune keeps the old backup, exactly as for a manual run.
  const keep1 = f.make({ keep: 1 });
  f.clock.t += 24 * H; await f.settings({ schedule: { enabled: true, intervalHours: 1, atHour: null } });
  const before = folders(f.data).length;
  assert.equal((await keep1.tick({ beforePrune: async () => { throw new Error('audit unavailable'); } })).ran, true);
  f.clock.t += 2 * H; assert.equal((await keep1.tick({ beforePrune: async () => { throw new Error('audit unavailable'); } })).ran, true);
  assert.equal(folders(f.data).length, before + 2, 'nothing was removed without a record');
});

// Spec: MUS-SPEC-13-1284F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1284f)
test('The timer never keeps the process alive, looks again on its own, and stops when asked', async t => {
  if (skip(t)) return;
  const f = await fixture(t);
  const timed = f.make({ scheduleIntervalHours: 1, tickMs: 40, jitterMs: 0, now: undefined });
  let scheduled = 0, noted = 0;
  t.after(() => timed.stopSchedule());
  timed.startSchedule({ onScheduled: () => { scheduled++; } });
  timed.startSchedule({ onScheduled: () => { noted++; } }); // a second start changes nothing
  await until(() => scheduled === 1, 15_000, 'the first scheduled backup');
  await new Promise(r => setTimeout(r, 300)); // several more looks: none is due
  assert.equal(scheduled, 1); assert.equal(noted, 0); assert.equal(folders(f.data).length, 1);
  const timers = (timed as unknown as { timers: { first: { hasRef(): boolean }; every: { hasRef(): boolean } } | null }).timers!;
  assert.equal(timers.first.hasRef(), false); assert.equal(timers.every.hasRef(), false);
  timed.stopSchedule();
  assert.equal((timed as unknown as { timers: unknown }).timers, null);
  await f.settings({ schedule: { enabled: true, intervalHours: 1, atHour: null } });
  // Stopped means stopped: move the saved clock far enough that a run would be due, and nothing happens.
  const state = join(f.data, '.backup-state.json');
  writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, 'utf8')), lastRunAt: '2020-01-01T00:00:00.000Z' }));
  await new Promise(r => setTimeout(r, 250));
  assert.equal(folders(f.data).length, 1, 'a stopped timer makes no backup');
  // A quiet look while off does no work: no backup folder, no state change.
  const idle = f.make({ tickMs: 40, jitterMs: 0 });
  rmSync(f.data, { recursive: true, force: true }); mkdirSync(f.data, { recursive: true });
  idle.startSchedule(); t.after(() => idle.stopSchedule());
  await new Promise(r => setTimeout(r, 200));
  assert.equal(folders(f.data).length, 0);
});

const NOW = Date.parse('2026-12-23T12:00:00Z');
const FINE: ReadinessInput = {
  store: 'postgres', runtimeRunning: true, tls: true, host: '0.0.0.0', publicUrl: 'https://muster.example.com', activeOwners: 1, audit: { ok: true, entries: 12, brokenAt: null },
  policy: { status: 'ok', mode: 'enforce', rules: 2 }, connectors: [], workers: null, backups: null, now: NOW,
  pgBackups: { count: 3, newestVerifiedAt: '2026-12-23T06:00:00Z', lastError: null, pendingRestore: null, keyFilesMissing: [], keep: 14 },
};
const sched = (over: object) => buildReadiness({ ...FINE, pgBackups: { ...FINE.pgBackups!, schedule: { enabled: true, intervalHours: 6, lastRunAt: '2026-12-23T06:00:00Z', ...over } } }).checks.find(c => c.id === 'backup-schedule');

// Spec: MUS-SPEC-13-1284G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1284g)
test('Readiness warns when automatic PostgreSQL backups are off, never ran, or fell behind by more than two intervals', () => {
  assert.equal(sched({})?.status, 'ok');
  assert.match(sched({})?.detail ?? '', /every 6 hours/);
  assert.equal(sched({ enabled: false })?.status, 'warn');
  assert.match(sched({ enabled: false })?.detail ?? '', /off/);
  assert.equal(sched({ lastRunAt: null })?.status, 'warn');
  assert.match(sched({ lastRunAt: null })?.detail ?? '', /none has been made yet/);
  assert.equal(sched({ lastRunAt: '2026-12-23T00:00:00Z' })?.status, 'ok', 'twelve hours is exactly two intervals');
  assert.equal(sched({ lastRunAt: '2026-12-22T23:00:00Z' })?.status, 'warn', 'thirteen hours is behind');
  assert.match(sched({ lastRunAt: '2026-12-22T23:00:00Z' })?.detail ?? '', /older than two intervals/);
  // SQLite servers have no PostgreSQL backups to schedule.
  assert.equal(buildReadiness({ ...FINE, store: 'sqlite', pgBackups: null }).checks.some(c => c.id === 'backup-schedule'), false);
});

const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });

// Spec: MUS-SPEC-13-1284H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1284h)
test('A real server on PostgreSQL makes the scheduled backup as `system`, audits it with an intact chain, and stops the timer on stop()', async t => {
  if (skip(t)) return;
  const shared = cluster(t);
  const dir = mkdtempSync(join(tmpdir(), 'muster-pgsched-srv-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer'), backupDir = join(dir, 'pgbackups');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'service.cjs'), `exports.createAgentService = () => ({ async invoke(c) { if (c === 'app.snapshot') return {folders: [], chats: [], version: 1, projects: []}; return null; }, async dispose() {} });`);
  writeFileSync(join(web, 'shim.js'), ''); writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
  const saved = { ...process.env };
  Object.assign(process.env, { MUSTER_SERVER_WEB_DIR: web, MUSTER_SERVER_RENDERER_DIR: renderer, MUSTER_SERVER_SECRET_KEY: 'cd'.repeat(32), MUSTER_SERVER_DATABASE_URL: shared.url(), MUSTER_SERVER_BACKUP_DIR: backupDir, MUSTER_SERVER_BACKUP_INTERVAL_HOURS: '1', MUSTER_SERVER_BACKUP_JITTER_MS: '0' });
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, config: { ...defaultConfig(), host: '127.0.0.1', port: await freePort() } });
  let stopped = false;
  t.after(async () => { if (!stopped) await server.stop().catch(() => undefined); rmSync(dir, { recursive: true, force: true }); for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); });
  await server.open(true);
  await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
  await server.start();
  await until(async () => (await server.store.listAudit(50)).some(a => a.action === 'backup.pg.scheduled'), 30_000, 'the scheduled backup to be audited');
  const entry = (await server.store.listAudit(50)).find(a => a.action === 'backup.pg.scheduled')!;
  assert.equal(entry.actor, 'system');
  assert.match(String((entry.detail as { sha256: string }).sha256), /^[0-9a-f]{64}$/);
  assert.equal(folders(backupDir).length, 1);
  assert.equal((await server.audit.verify()).ok, true);
  const st = await server.pgBackups!.status();
  assert.deepEqual([st.schedule.enabled, st.schedule.source, st.lastError], [true, 'environment', null]);
  assert.ok(st.schedule.lastScheduledAt && st.schedule.nextRunAt && Date.parse(st.schedule.nextRunAt) > Date.now());
  await server.stop(); stopped = true;
  assert.equal((server.pgBackups as unknown as { timers: unknown }).timers, null, 'stop() stops the timer');
});
