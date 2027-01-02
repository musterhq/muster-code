/**
 * The backups domain (Wave 4, G30). Contract: shared/domains/backups-protocol.ts.
 * One timer, set for the next due time and nowhere else: no polling. A backup that is overdue when the app opens runs a couple of
 * minutes later, off the start-up path. After sleep the timer is re-set from the clock, so a laptop that slept through its time catches up.
 * A scheduled run that finds nothing changed since the newest backup keeps none and counts as a check (#1216); a manual one always backs up.
 * Work on the backup folders (a backup, retention, a restore, a delete, compressing an older backup) runs one at a time.
 */
import { existsSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_BACKUP_SETTINGS, type BackupEntry, type BackupSettings, type BackupStatus } from '../../shared/domains/backups-protocol.ts';
import { BACKUP_DIR, cancelRestore, clearRestoreNote, compressLegacyBackups, lastRestoreNote, legacyBackupIds, listBackups, pendingRestore, pruneBackups, removeBackup, stageRestore, takeBackup } from '../backups.ts';
import type { DomainContext, DomainModule } from './types.ts';

const MAX_TIMER_MS = 2 ** 31 - 1, HOUR = 3_600_000, STARTUP_DELAY_MS = 120_000, MIGRATE_DELAY_MS = 5 * 60_000;
/** Tests only: a fake clock, fake timers and short delays. Unset in the app. */
export const backupsClock: { now?: () => number; timers?: { set(fn: () => void, ms: number): unknown; clear(h: unknown): void }; startupDelayMs?: number; migrateDelayMs?: number } = {};

export function createBackupsDomain(ctx: DomainContext): DomainModule {
  const file = join(ctx.dataDir, 'muster-backups.json');
  const now = () => backupsClock.now?.() ?? Date.now();
  const timers = () => backupsClock.timers ?? { set: (fn: () => void, ms: number) => { const t = setTimeout(fn, Math.min(ms, MAX_TIMER_MS)); t.unref?.(); return t; }, clear: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) };
  interface Stored { settings: BackupSettings; lastAt: string | null; lastError: string | null; lastCheckedAt: string | null }
  let state: Stored = { settings: { ...DEFAULT_BACKUP_SETTINGS }, lastAt: null, lastError: null, lastCheckedAt: null }, timer: unknown, migrateTimer: unknown, running = false, disposed = false;
  try { if (existsSync(file)) { const r = JSON.parse(readFileSync(file, 'utf8')) as Partial<Stored>; state = { settings: { ...DEFAULT_BACKUP_SETTINGS, ...(r.settings ?? {}) }, lastAt: r.lastAt ?? null, lastError: r.lastError ?? null, lastCheckedAt: r.lastCheckedAt ?? null }; } } catch { /* defaults */ }
  const save = () => { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 }); renameSync(tmp, file); try { chmodSync(file, 0o600); } catch { /* no modes */ } };
  const time = (s: string | null | undefined) => { const v = s ? Date.parse(s) : NaN; return Number.isFinite(v) ? v : 0; };
  /** The newest backup, or check that found nothing changed: the next one is due an interval after it. */
  const latest = (): number => { const b = listBackups(ctx.dataDir)[0]; return Math.max(b ? time(b.createdAt) : time(state.lastAt), time(state.lastCheckedAt)); };
  const nextAt = (): number | null => state.settings.enabled ? latest() + state.settings.intervalHours * HOUR : null;
  const changedEvent = () => ctx.emit({ type: 'backupsChanged' } as never);
  let queue: Promise<unknown> = Promise.resolve();
  /** Runs work on the backup folders after whatever is already running there. */
  /** Work still queued when the runtime stops does not start, so nothing writes to the data folder after dispose. */
  const exclusive = <T>(work: () => T | Promise<T>): Promise<T> => {
    const guarded = () => { if (disposed) throw new Error('Backups are stopping.'); return work(); };
    const run = queue.then(guarded, guarded); queue = run.catch(() => undefined); return run;
  };

  function arm() {
    if (timer) { timers().clear(timer); timer = undefined; }
    if (disposed || !state.settings.enabled) return;
    const due = latest() + state.settings.intervalHours * HOUR;
    const wait = due <= now() ? (backupsClock.startupDelayMs ?? STARTUP_DELAY_MS) : due - now();
    timer = timers().set(() => { timer = undefined; void runNow('schedule').catch(() => undefined); }, wait);
  }
  function runNow(trigger: BackupEntry['trigger']): Promise<BackupEntry | null> {
    if (disposed) return Promise.reject(new Error('Backups are stopping.'));
    if (running) return Promise.reject(new Error('A backup is already running.'));
    running = true;
    return exclusive(async () => {
      const at = new Date(now());
      try {
        const entry = await takeBackup(ctx.dataDir, trigger, process.env.MUSTER_APP_VERSION ?? null, at, { unlessUnchanged: trigger === 'schedule' });
        if (!entry) { state = { ...state, lastCheckedAt: at.toISOString(), lastError: null }; save(); return null; }
        pruneBackups(ctx.dataDir, state.settings.keep); clearRestoreNote(ctx.dataDir);
        state = { ...state, lastAt: entry.createdAt, lastError: null }; save();
        return entry;
      } catch (e) {
        state = { ...state, lastError: e instanceof Error ? e.message : String(e) }; save();
        throw e;
      } finally { running = false; arm(); if (!disposed) changedEvent(); }
    });
  }
  const status = (): BackupStatus => {
    const n = nextAt();
    return { settings: state.settings, backups: listBackups(ctx.dataDir), nextAt: n === null ? null : new Date(Math.max(n, now())).toISOString(), lastAt: state.lastAt, lastError: state.lastError, running,
      lastCheckedAt: state.lastCheckedAt, pendingRestore: pendingRestore(ctx.dataDir), lastRestore: lastRestoreNote(ctx.dataDir), dir: join(ctx.dataDir, BACKUP_DIR) };
  };
  arm();
  // Backups made before #1216 are uncompressed: shrink them once, a while after start, one backup at a time between other work.
  let legacy = false;
  try { legacy = legacyBackupIds(ctx.dataDir).length > 0; } catch { /* nothing to compress */ }
  if (legacy) migrateTimer = timers().set(() => {
    migrateTimer = undefined;
    void compressLegacyBackups(ctx.dataDir, { each: work => exclusive(work), cancelled: () => disposed })
      .then(r => { if (r.compressed.length && !disposed) changedEvent(); }, () => undefined);
  }, backupsClock.migrateDelayMs ?? MIGRATE_DELAY_MS);
  return {
    handlers: {
      'backups.status': () => status(),
      'backups.settings.set': input => {
        const next = { ...state.settings };
        if (input.enabled !== undefined) next.enabled = input.enabled === true;
        if (input.intervalHours !== undefined) { const v = Number(input.intervalHours); if (!Number.isInteger(v) || v < 6 || v > 168) throw new Error('Back up every 6 to 168 hours.'); next.intervalHours = v; }
        if (input.keep !== undefined) { const v = Number(input.keep); if (!Number.isInteger(v) || v < 1 || v > 30) throw new Error('Keep 1 to 30 backups.'); next.keep = v; }
        state = { ...state, settings: next }; save(); arm();
        // Retention waits for a running backup; the settings change shows at once and the list refreshes once it is applied.
        void exclusive(() => { pruneBackups(ctx.dataDir, state.settings.keep); arm(); }).then(changedEvent, () => undefined);
        return status();
      },
      'backups.run': () => runNow('manual') as Promise<BackupEntry>,
      'backups.restore': input => {
        if (typeof input.id !== 'string') throw new Error('Choose a backup.');
        const id = input.id;
        return exclusive(async () => { await stageRestore(ctx.dataDir, id); changedEvent(); return status(); });
      },
      'backups.restore.cancel': () => exclusive(() => { cancelRestore(ctx.dataDir); changedEvent(); return status(); }),
      'backups.remove': input => {
        if (typeof input.id !== 'string') throw new Error('Choose a backup.');
        const id = input.id;
        return exclusive(() => {
          if (pendingRestore(ctx.dataDir)?.id === id) throw new Error('This backup is staged for a restore. Cancel the restore first.');
          removeBackup(ctx.dataDir, id);
          // A check compared against the backups as they were; with one gone, the next run compares afresh.
          if (state.lastCheckedAt) { state = { ...state, lastCheckedAt: null }; save(); }
          arm(); return status();
        });
      },
    },
    power: event => { if (event.state === 'resume') arm(); },
    // A backup, retention run or compression already writing to the data folder finishes before the runtime reports
    // it has stopped, so the folder can be closed or removed (#1216); nothing queued behind it starts.
    async dispose() {
      disposed = true;
      if (timer) timers().clear(timer); timer = undefined;
      if (migrateTimer) timers().clear(migrateTimer); migrateTimer = undefined;
      await queue;
    },
  };
}
