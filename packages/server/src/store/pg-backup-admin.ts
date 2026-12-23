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
}
export interface PgBackupsOptions {
  url: string; dir: string; keys: { name: string; why: string; path: string }[]; minGapMs?: number; now?: () => number;
  /** Verified backups to keep. Default 14. A stored setting (server.backup.pg.settings) takes precedence. */
  keep?: number;
  /** Fingerprint of this server's secret key (keyFingerprint in audit.ts), recorded in every backup made here. */
  keyFingerprint?: string | null;
}
export interface PruneHooks { /** Called before a backup folder is removed; if it throws, that backup is kept. */ beforePrune?: (entry: PgBackupEntry, why: string) => Promise<void> }

export const KEY_WARNING = 'Backups do not include the secret key or the two audit/receipt chain anchor files. Save them somewhere safe and separate: without the original key a restored server cannot read its stored secrets or verify its audit log.';
const STATE = '.backup-state.json', LOCK = '.backup-state.lock', PENDING = 'pending-restore.json';
const RUNNING_STALE_MS = 30 * 60_000, LOCK_STALE_MS = 30_000;
export const DEFAULT_KEEP = 14, MAX_KEEP = 365;

interface State { lastStart?: number; lastCheck?: number; runningSince?: number | null; lastRunAt?: string | null; lastError?: string | null; keep?: number }

export class PgBackups {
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
        restoreWith: this.o.keys.map(k => k.name) } };
  }

  /** Check-and-record under the lock: one backup (or restore check) at a time across every process on this folder, and no two within `minGapMs`. */
  private async gate(kind: 'backup' | 'check'): Promise<void> {
    await this.locked(() => {
      const now = this.now, state = this.readState();
      if (kind === 'backup' && this.runningNow(state, now)) throw new PolicyError('A backup is already running.', 409, 'busy');
      const last = (kind === 'backup' ? state.lastStart : state.lastCheck) ?? 0;
      const wait = (this.o.minGapMs ?? 30_000) - (now - last);
      if (last && wait > 0) throw new PolicyError(kind === 'backup' ? `A backup just started. Try again in ${Math.ceil(wait / 1000)} seconds.` : `A restore check just ran. Try again in ${Math.ceil(wait / 1000)} seconds.`, 429, 'rate-limited');
      if (kind === 'backup') { state.lastStart = now; state.runningSince = now; } else state.lastCheck = now;
      this.writeState(state);
    });
  }
  private async finish(change: (s: State) => void) { await this.locked(() => { const s = this.readState(); change(s); this.writeState(s); }).catch(() => undefined); }

  /** One backup at a time; a second request while one runs, or straight after one started, is refused (by any server process that shares the folder). Old backups beyond `keep` are then removed. */
  async run(hooks: PruneHooks = {}): Promise<PgBackupEntry & { pruned: PgBackupEntry[] }> {
    await this.gate('backup');
    const name = new Date(this.now).toISOString().replace(/[:.]/g, '-');
    try {
      await backupDatabase(this.o.url, join(this.o.dir, name), { keyFingerprint: this.o.keyFingerprint });
      const made = this.entry(name);
      if (!made) throw new BackupError('The backup finished but could not be read back.');
      await this.finish(s => { s.runningSince = null; s.lastRunAt = new Date().toISOString(); s.lastError = null; });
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
