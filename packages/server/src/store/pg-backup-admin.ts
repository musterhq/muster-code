import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PolicyError } from '../policy.ts';
import { backupDatabase, BackupError, checkBackup, sealManifest, type BackupManifest } from './pg-backup.ts';

/*
 * The administrator's view of PostgreSQL backups: list what is in the backup folder, take one now, keep the newest N, and prepare a restore.
 * It is the same code the command line uses (backupDatabase), so a backup taken here restores with `muster-server restore --from <folder>`.
 *
 * Restore is deliberately NOT performed from here: it needs an empty database and a stopped server, and a button must never be able to overwrite
 * live data. What the button does is "prepare": it checks the chosen backup the way a restore would (manifest, checksum, pg_restore can read it,
 * made under this server's key), marks it as the pending restore so retention cannot delete it, and shows the exact command to run.
 *
 * Nothing here returns file contents, a connection string or a path outside the backup folder. A backup does not contain the secret key or the
 * two chain anchor files (they live outside the database on purpose), so every listing says so and names them.
 *
 * Rate limits and the running flag live in a small state file inside the backup folder, so they hold across server processes that share the
 * folder and across restarts. A lock file makes the check-and-record step atomic.
 */

export interface PgBackupEntry {
  name: string; createdAt: string; bytes: number; sha256: string; tables: number; auditEntries: number; verified: boolean;
  /** True when the backup was made under this server's secret key, false when under another, null for a backup that predates the fingerprint. */
  keyMatches: boolean | null;
}
export interface PgPendingRestore { name: string; requestedAt: string; requestedBy: string; sha256: string }
export interface PgBackupStatus {
  directory: string; running: boolean; lastRunAt: string | null; lastError: string | null; backups: PgBackupEntry[];
  /** How many verified backups are kept; older verified ones are removed after each new backup. The newest verified backup and the pending restore are never removed. */
  keep: number;
  pendingRestore: PgPendingRestore | null;
  /** Always separate: the dump never holds these. `present` says whether this server has the file now. `warning` is the text to show next to every backup. */
  keys: { included: false; warning: string; saveSeparately: { name: string; why: string; present: boolean }[] };
  restore: { command: string; stopFirst: string; restoreWith: string[] };
  schedule: PgBackupSchedule;
}
/** Automatic backups: off by default. `source` says where the setting came from (an administrator's saved setting wins over the environment). */
export interface PgBackupScheduleSetting { enabled: boolean; intervalHours: number; /** UTC hour (0-23) the run is moved to; null means any time once the interval has passed. */ atHour: number | null }
export interface PgBackupSchedule extends PgBackupScheduleSetting { source: 'off' | 'setting' | 'environment'; nextRunAt: string | null; lastScheduledAt: string | null }
export interface ScheduleHooks extends PruneHooks {
  /** A scheduled backup finished. */
  onScheduled?: (made: PgBackupEntry, pruned: PgBackupEntry[]) => Promise<void> | void;
  /** A scheduled backup failed (the message is the same one an administrator would be shown). */
  onFailed?: (message: string) => Promise<void> | void;
}
export interface PgBackupsOptions {
  url: string; dir: string; keys: { name: string; why: string; path: string }[]; minGapMs?: number; now?: () => number;
  /** Verified backups to keep. Default 14. A stored setting (server.backup.pg.settings) takes precedence. */
  keep?: number;
  /** Fingerprint of this server's secret key (keyFingerprint in audit.ts), recorded in every backup made here. */
  keyFingerprint?: string | null;
  /** Interval from MUSTER_SERVER_BACKUP_INTERVAL_HOURS: turns automatic backups on when no saved setting exists. */
  scheduleIntervalHours?: number;
  /** How often the timer looks at the clock. Default 60 s. */
  tickMs?: number;
  /** Largest random delay before the first look after start-up, so servers restarted together do not all dump at once. Default 60 s. */
  jitterMs?: number;
}
export interface PruneHooks { /** Called before a backup folder is removed; if it throws, that backup is kept. */ beforePrune?: (entry: PgBackupEntry, why: string) => Promise<void> }

export const KEY_WARNING = 'Backups do not include the secret key or the two audit/receipt chain anchor files. Save them somewhere safe and separate: without the original key a restored server cannot read its stored secrets or verify its audit log.';
const STATE = '.backup-state.json', LOCK = '.backup-state.lock', PENDING = 'pending-restore.json';
const RUNNING_STALE_MS = 30 * 60_000, LOCK_STALE_MS = 30_000;
export const DEFAULT_KEEP = 14, MAX_KEEP = 365, MAX_INTERVAL_HOURS = 168, HOUR_MS = 3_600_000;

interface State { lastStart?: number; lastCheck?: number; runningSince?: number | null; lastRunAt?: string | null; lastError?: string | null; keep?: number;
  schedule?: PgBackupScheduleSetting; lastScheduledAt?: number | null }

const validInterval = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_INTERVAL_HOURS;

export class PgBackups {
  private timers: { first?: NodeJS.Timeout; every?: NodeJS.Timeout } | null = null;
  private ticking = false;
  constructor(private readonly o: PgBackupsOptions) {}

  private get now() { return (this.o.now ?? Date.now)(); }
  private file(name: string) { return join(this.o.dir, name); }
  private readState(): State { try { return JSON.parse(readFileSync(this.file(STATE), 'utf8')) as State; } catch { return {}; } }
  private writeState(s: State) {
    mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
    const tmp = this.file(`${STATE}.${process.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 }); renameSync(tmp, this.file(STATE));
  }
  /** Runs `fn` while holding the folder's lock, so two processes cannot both pass the rate-limit check. A lock left by a crashed process is taken over after 30 seconds. */
  private async locked<T>(fn: () => T): Promise<T> {
    mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
    const lock = this.file(LOCK), until = Date.now() + 10_000;
    for (;;) {
      try { closeSync(openSync(lock, 'wx', 0o600)); break; } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        try { if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmSync(lock, { force: true }); } catch { /* gone */ }
        if (Date.now() > until) throw new PolicyError('Another backup request is being checked. Try again in a moment.', 409, 'busy');
        await new Promise(r => setTimeout(r, 15));
      }
    }
    try { return fn(); } finally { rmSync(lock, { force: true }); }
  }
  private keep(state = this.readState()): number {
    const n = state.keep ?? this.o.keep ?? DEFAULT_KEEP;
    return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_KEEP) : DEFAULT_KEEP;
  }
  private scheduleSetting(state = this.readState()): { setting: PgBackupScheduleSetting; source: PgBackupSchedule['source'] } {
    const saved = state.schedule;
    if (saved && typeof saved.enabled === 'boolean' && validInterval(saved.intervalHours)) return { setting: { enabled: saved.enabled, intervalHours: saved.intervalHours, atHour: Number.isInteger(saved.atHour) ? saved.atHour : null }, source: saved.enabled ? 'setting' : 'off' };
    if (validInterval(this.o.scheduleIntervalHours)) return { setting: { enabled: true, intervalHours: this.o.scheduleIntervalHours, atHour: null }, source: 'environment' };
    return { setting: { enabled: false, intervalHours: 24, atHour: null }, source: 'off' };
  }
  /**
   * When the next automatic backup is due (ms), or null when they are off. The last successful backup of any kind counts, so a backup an administrator
   * took an hour ago does not trigger another. After a failure the retry waits an hour (or one interval if shorter) instead of trying on every look.
   * A backup that was missed while the server was down is simply overdue, so it happens once at the next start. With an hour set, the run waits for it.
   */
  private nextDue(state: State, setting: PgBackupScheduleSetting, now: number): number | null {
    if (!setting.enabled) return null;
    const interval = setting.intervalHours * HOUR_MS, last = state.lastRunAt ? Date.parse(state.lastRunAt) : Number.NaN, known = !Number.isNaN(last);
    // A server that has never made a backup makes one straight away. With an hour set (intervals of a day or more) the run moves to the first such UTC hour after the last backup plus (interval - 1 day).
    let due = known ? last + interval : now;
    if (known && setting.atHour !== null && interval >= 24 * HOUR_MS) {
      const base = last + interval - 24 * HOUR_MS, d = new Date(base); d.setUTCHours(setting.atHour, 0, 0, 0);
      if (d.getTime() <= base) d.setUTCDate(d.getUTCDate() + 1);
      due = d.getTime();
    }
    if (state.lastError && state.lastScheduledAt) due = Math.max(due, state.lastScheduledAt + Math.min(interval, HOUR_MS));
    return due;
  }
  private scheduleView(state: State, now = this.now): PgBackupSchedule {
    const { setting, source } = this.scheduleSetting(state), due = this.nextDue(state, setting, now);
    return { ...setting, source, nextRunAt: due === null ? null : new Date(Math.max(due, now)).toISOString(), lastScheduledAt: state.lastScheduledAt ? new Date(state.lastScheduledAt).toISOString() : null };
  }
  private runningNow(state: State, now = this.now): boolean { return !!state.runningSince && now - state.runningSince < RUNNING_STALE_MS; }

  private entries(): PgBackupEntry[] {
    const out: PgBackupEntry[] = [];
    if (existsSync(this.o.dir)) for (const name of readdirSync(this.o.dir).sort().reverse()) { const e = this.entry(name); if (e) out.push(e); }
    return out;
  }
  private pending(entries = this.entries()): PgPendingRestore | null {
    try {
      const p = JSON.parse(readFileSync(this.file(PENDING), 'utf8')) as PgPendingRestore;
      const e = entries.find(x => x.name === p.name);
      // A marker whose backup is gone or no longer matches is stale: it protects nothing and offers nothing.
      return e && e.verified && e.sha256 === p.sha256 ? p : null;
    } catch { return null; }
  }

  async status(): Promise<PgBackupStatus> {
    const backups = this.entries(), state = this.readState();
    return { directory: this.o.dir, running: this.runningNow(state), lastRunAt: state.lastRunAt ?? backups[0]?.createdAt ?? null, lastError: state.lastError ?? null, backups,
      keep: this.keep(state), pendingRestore: this.pending(backups),
      keys: { included: false, warning: KEY_WARNING, saveSeparately: this.o.keys.map(k => ({ name: k.name, why: k.why, present: existsSync(k.path) })) },
      restore: { command: `muster-server restore --from ${join(this.o.dir, '<backup name>')}`,
        stopFirst: 'Stop the Muster Server, then point MUSTER_SERVER_DATABASE_URL at a new, empty PostgreSQL database. Restore refuses a database that already has tables.',
        restoreWith: this.o.keys.map(k => k.name) },
      schedule: this.scheduleView(state) };
  }

  /** Saves the automatic-backup setting. It takes effect at the next look of the timer, in every process that shares the folder. */
  async setSchedule(input: { enabled?: unknown; intervalHours?: unknown; atHour?: unknown }): Promise<PgBackupSchedule> {
    if (typeof input.enabled !== 'boolean') throw new PolicyError('Say whether automatic backups are on or off.', 400, 'bad-request');
    if (!validInterval(input.intervalHours)) throw new PolicyError(`Automatic backups run every 1 to ${MAX_INTERVAL_HOURS} hours.`, 400, 'bad-request');
    const at = input.atHour ?? null;
    if (at !== null && !(typeof at === 'number' && Number.isInteger(at) && at >= 0 && at <= 23)) throw new PolicyError('The hour must be a whole number from 0 to 23 (UTC).', 400, 'bad-request');
    if (at !== null && input.intervalHours < 24) throw new PolicyError('A fixed hour only applies to backups every 24 hours or more.', 400, 'bad-request');
    await this.locked(() => { const s = this.readState(); s.schedule = { enabled: input.enabled as boolean, intervalHours: input.intervalHours as number, atHour: at as number | null }; this.writeState(s); });
    return this.scheduleView(this.readState());
  }

  /**
   * One look at the clock. If an automatic backup is due it takes one through the same gate as "Back up now": the due check is repeated under the
   * folder's lock, so two server processes that wake together make one backup, and the other quietly does nothing. Never throws.
   */
  async tick(hooks: ScheduleHooks = {}): Promise<{ ran: boolean; skipped?: string; made?: PgBackupEntry; error?: string }> {
    if (this.ticking) return { ran: false, skipped: 'busy' };
    this.ticking = true;
    try {
      const { setting } = this.scheduleSetting(), state = this.readState(), due = this.nextDue(state, setting, this.now);
      if (due === null || due > this.now) return { ran: false, skipped: due === null ? 'off' : 'not-due' };
      try {
        const made = await this.run(hooks, true);
        await Promise.resolve(hooks.onScheduled?.(made, made.pruned)).catch(() => undefined);
        return { ran: true, made };
      } catch (e) {
        if (e instanceof PolicyError && (e.code === 'busy' || e.code === 'rate-limited' || e.code === 'not-due')) return { ran: false, skipped: e.code };
        const error = e instanceof Error ? e.message : 'The backup failed.';
        await Promise.resolve(hooks.onFailed?.(error)).catch(() => undefined);
        return { ran: false, error };
      }
    } finally { this.ticking = false; }
  }

  /** Starts the timer (unref'd, so it never keeps the process alive). The first look is delayed by a random amount so servers restarted together spread out. Does nothing while the schedule is off, because every look re-reads the setting. */
  startSchedule(hooks: ScheduleHooks = {}): void {
    if (this.timers) return;
    const tickMs = this.o.tickMs ?? 60_000, jitter = this.o.jitterMs ?? 60_000, timers: { first?: NodeJS.Timeout; every?: NodeJS.Timeout } = {};
    this.timers = timers;
    const look = () => { void this.tick(hooks); };
    timers.first = setTimeout(() => { look(); timers.every = setInterval(look, tickMs); timers.every.unref(); }, Math.floor(Math.random() * Math.max(0, jitter)));
    timers.first.unref();
  }
  stopSchedule(): void {
    if (!this.timers) return;
    clearTimeout(this.timers.first); clearInterval(this.timers.every); this.timers = null;
  }

  /** Check-and-record under the lock: one backup (or restore check) at a time across every process on this folder, and no two within `minGapMs`. */
  private async gate(kind: 'backup' | 'check', scheduled = false): Promise<void> {
    await this.locked(() => {
      const now = this.now, state = this.readState();
      if (kind === 'backup' && this.runningNow(state, now)) throw new PolicyError('A backup is already running.', 409, 'busy');
      if (scheduled) { const due = this.nextDue(state, this.scheduleSetting(state).setting, now); if (due === null || due > now) throw new PolicyError('No automatic backup is due.', 409, 'not-due'); }
      const last = (kind === 'backup' ? state.lastStart : state.lastCheck) ?? 0;
      const wait = (this.o.minGapMs ?? 30_000) - (now - last);
      if (last && wait > 0) throw new PolicyError(kind === 'backup' ? `A backup just started. Try again in ${Math.ceil(wait / 1000)} seconds.` : `A restore check just ran. Try again in ${Math.ceil(wait / 1000)} seconds.`, 429, 'rate-limited');
      if (kind === 'backup') { state.lastStart = now; state.runningSince = now; if (scheduled) state.lastScheduledAt = now; } else state.lastCheck = now;
      this.writeState(state);
    });
  }
  private async finish(change: (s: State) => void) { await this.locked(() => { const s = this.readState(); change(s); this.writeState(s); }).catch(() => undefined); }

  /** One backup at a time; a second request while one runs, or straight after one started, is refused (by any server process that shares the folder). Old backups beyond `keep` are then removed. */
  async run(hooks: PruneHooks = {}, scheduled = false): Promise<PgBackupEntry & { pruned: PgBackupEntry[] }> {
    await this.gate('backup', scheduled);
    const name = new Date(this.now).toISOString().replace(/[:.]/g, '-');
    try {
      await backupDatabase(this.o.url, join(this.o.dir, name), { keyFingerprint: this.o.keyFingerprint });
      const made = this.entry(name);
      if (!made) throw new BackupError('The backup finished but could not be read back.');
      await this.finish(s => { s.runningSince = null; s.lastRunAt = new Date(this.now).toISOString(); s.lastError = null; });
      // A prune problem never fails the backup that just succeeded; it is reported on the next status.
      const pruned = await this.prune(hooks).catch(() => []);
      return { ...made, pruned };
    } catch (e) {
      const message = e instanceof BackupError ? e.message : e instanceof PolicyError ? e.message : 'The backup failed. See the server log.';
      await this.finish(s => { s.runningSince = null; s.lastError = message; });
      throw e instanceof PolicyError ? e : new PolicyError(message, e instanceof BackupError ? 502 : 500, 'backup-failed');
    }
  }

  /**
   * Removes verified backups beyond the newest `keep`. Never the newest verified backup, never the pending restore, never a folder that is not a
   * readable backup (a backup still being written has no manifest yet, a damaged one is left for the administrator to look at). Returns what it removed.
   */
  async prune(hooks: PruneHooks = {}): Promise<PgBackupEntry[]> {
    const all = this.entries(), keep = this.keep(), pending = this.pending(all)?.name;
    const verified = all.filter(e => e.verified).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
    const removed: PgBackupEntry[] = [];
    for (const [i, e] of verified.entries()) {
      if (i < Math.max(1, keep) || e.name === pending) continue;
      const dir = this.file(e.name);
      let isDir = false; try { const l = lstatSync(dir); isDir = l.isDirectory() && !l.isSymbolicLink(); } catch { /* gone */ }
      if (!isDir) continue;
      try { await hooks.beforePrune?.(e, `older than the newest ${keep}`); } catch { continue; }
      rmSync(dir, { recursive: true, force: true });
      removed.push(e);
    }
    return removed;
  }

  /** Changes how many verified backups are kept, then prunes to the new number. */
  async setKeep(keep: number, hooks: PruneHooks = {}): Promise<{ keep: number; pruned: PgBackupEntry[] }> {
    if (!Number.isInteger(keep) || keep < 1 || keep > MAX_KEEP) throw new PolicyError(`Keep must be a whole number from 1 to ${MAX_KEEP}.`, 400, 'bad-request');
    await this.finish(s => { s.keep = keep; });
    return { keep, pruned: await this.prune(hooks) };
  }

  /**
   * "Restore" in the admin screen. It changes nothing in the live database: it checks the backup exactly as a restore would, refuses one made under
   * another key, and marks it pending so retention keeps it. The administrator then runs the command shown, on a stopped server, into an empty database.
   */
  async prepareRestore(name: string, by: string): Promise<PgPendingRestore> {
    const e = this.entry(name);
    if (!e) throw new PolicyError('There is no such backup.', 404, 'not-found');
    if (!e.verified) throw new PolicyError('That backup does not match its own checksum: it is damaged, so it cannot be restored.', 409, 'unverified');
    if (e.keyMatches === false) throw new PolicyError('That backup was made under a different server secret key than this server holds. A restore here could not read its secrets or verify its audit log. Restore it on a server that has the original key.', 409, 'wrong-key');
    await this.gate('check');
    let manifest: BackupManifest;
    try { manifest = await checkBackup(this.file(name)); } catch (err) { throw new PolicyError(err instanceof BackupError ? err.message : 'The backup could not be checked.', 409, 'unverified'); }
    const pending: PgPendingRestore = { name, requestedAt: new Date(this.now).toISOString(), requestedBy: by, sha256: manifest.dumpSha256 };
    await this.locked(() => {
      const tmp = this.file(`${PENDING}.${process.pid}.tmp`);
      writeFileSync(tmp, JSON.stringify(pending), { mode: 0o600 }); renameSync(tmp, this.file(PENDING));
    });
    return pending;
  }

  async cancelRestore(): Promise<PgPendingRestore | null> {
    const was = this.pending();
    await this.locked(() => rmSync(this.file(PENDING), { force: true }));
    return was;
  }

  /** Reads one backup folder's manifest. `verified` means the manifest's own checksum matches and the dump file has the size it records. */
  private entry(name: string): PgBackupEntry | null {
    if (!/^[\w.-]+$/.test(name)) return null;
    const dir = join(this.o.dir, name), file = join(dir, 'database.manifest.json');
    if (!existsSync(file)) return null;
    try {
      const m = JSON.parse(readFileSync(file, 'utf8')) as BackupManifest;
      if (!m || m.format !== 1 || typeof m.dumpSha256 !== 'string') return null;
      const dump = join(dir, m.dumpFile);
      const bytes = existsSync(dump) ? statSync(dump).size : 0;
      return { name, createdAt: m.createdAt, bytes, sha256: m.dumpSha256, tables: Object.keys(m.tables ?? {}).length, auditEntries: m.audit?.entries ?? 0,
        verified: sealManifest(m).manifestSha256 === m.manifestSha256 && bytes === m.dumpBytes,
        keyMatches: m.keyFingerprint && this.o.keyFingerprint ? m.keyFingerprint === this.o.keyFingerprint : null };
    } catch { return null; }
  }
}
