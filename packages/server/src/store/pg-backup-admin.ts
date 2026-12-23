import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PolicyError } from '../policy.ts';
import { backupDatabase, BackupError, sealManifest, type BackupManifest } from './pg-backup.ts';

/*
 * The administrator's view of PostgreSQL backups: list what is in the backup folder and take one now. It is the same code the command line uses
 * (backupDatabase), so a backup taken here restores with `muster-server restore --from <folder>`. Restore is deliberately NOT offered: it needs an
 * empty database and a stopped server, and a button must never be able to overwrite live data.
 *
 * Nothing here returns file contents, a connection string or a path outside the backup folder. A backup does not contain the secret key or the
 * two chain anchor files (they live outside the database on purpose), so every listing says so and names them.
 */

export interface PgBackupEntry {
  name: string; createdAt: string; bytes: number; sha256: string; tables: number; auditEntries: number; verified: boolean;
}
export interface PgBackupStatus {
  directory: string; running: boolean; lastRunAt: string | null; lastError: string | null; backups: PgBackupEntry[];
  /** Always separate: the dump never holds these. `present` says whether this server has the file now. */
  keys: { included: false; saveSeparately: { name: string; why: string; present: boolean }[] };
  restore: { command: string; stopFirst: string; restoreWith: string[] };
}
export interface PgBackupsOptions {
  url: string; dir: string; keys: { name: string; why: string; path: string }[]; minGapMs?: number; now?: () => number;
}

export class PgBackups {
  private busy = false;
  private lastStart = 0;
  private lastRunAt: string | null = null;
  private lastError: string | null = null;
  constructor(private readonly o: PgBackupsOptions) {}

  async status(): Promise<PgBackupStatus> {
    const backups: PgBackupEntry[] = [];
    if (existsSync(this.o.dir)) for (const name of readdirSync(this.o.dir).sort().reverse()) {
      const entry = this.entry(name);
      if (entry) backups.push(entry);
    }
    return { directory: this.o.dir, running: this.busy, lastRunAt: this.lastRunAt ?? backups[0]?.createdAt ?? null, lastError: this.lastError, backups,
      keys: { included: false, saveSeparately: this.o.keys.map(k => ({ name: k.name, why: k.why, present: existsSync(k.path) })) },
      restore: { command: `muster-server restore --from ${join(this.o.dir, '<backup name>')}`,
        stopFirst: 'Stop the Muster Server, then point MUSTER_SERVER_DATABASE_URL at a new, empty PostgreSQL database. Restore refuses a database that already has tables.',
        restoreWith: this.o.keys.map(k => k.name) } };
  }

  /** One backup at a time; a second request while one runs, or straight after one started, is refused. The result carries no file contents. */
  async run(): Promise<PgBackupEntry> {
    const now = (this.o.now ?? Date.now)();
    if (this.busy) throw new PolicyError('A backup is already running.', 409, 'busy');
    const wait = (this.o.minGapMs ?? 30_000) - (now - this.lastStart);
    if (this.lastStart && wait > 0) throw new PolicyError(`A backup just started. Try again in ${Math.ceil(wait / 1000)} seconds.`, 429, 'rate-limited');
    this.busy = true; this.lastStart = now;
    const name = new Date(now).toISOString().replace(/[:.]/g, '-');
    try {
      await backupDatabase(this.o.url, join(this.o.dir, name));
      this.lastRunAt = new Date().toISOString(); this.lastError = null;
      const made = this.entry(name);
      if (!made) throw new BackupError('The backup finished but could not be read back.');
      return made;
    } catch (e) {
      this.lastError = e instanceof BackupError ? e.message : 'The backup failed. See the server log.';
      throw new PolicyError(this.lastError, e instanceof BackupError ? 502 : 500, 'backup-failed');
    } finally { this.busy = false; }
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
        verified: sealManifest(m).manifestSha256 === m.manifestSha256 && bytes === m.dumpBytes };
    } catch { return null; }
  }
}
