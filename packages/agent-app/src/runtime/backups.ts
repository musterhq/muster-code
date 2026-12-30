/**
 * Scheduled backups (G30, #1216): the file work, apart from the domain's timer.
 *
 * Each database is copied with SQLite's online backup (node:sqlite `backup`), which runs on a worker thread and gives a consistent
 * snapshot while the app keeps writing. The snapshot is streamed through zstd into the backup folder, so the main thread only ever
 * handles small chunks: a backup never freezes the app, however large the chat database is.
 *
 * A backup folder holds manifest.json and one `<name>.sqlite.zst` per database. The manifest records, per database, its size and
 * sha256 (of the database itself, not of the compressed file) and the compressed size on disk. Backups made before #1216 hold
 * `<name>.sqlite` uncompressed with no compression field; they still verify and restore, and compressLegacyBackups shrinks them.
 */
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite';
import { createHash, randomUUID, type Hash } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { constants as zlibConstants, createZstdCompress, createZstdDecompress } from 'node:zlib';
import type { BackupEntry, BackupFile } from '../shared/domains/backups-protocol.ts';

export const BACKUP_DIR = 'backups/scheduled';
/** A staged restore is unpacked and checked here, then moved into place at the next start. */
export const RESTORE_STAGED_DIR = 'backups/restore-staged';
const MANIFEST = 'manifest.json', PENDING = 'restore-pending.json', STAGED_MANIFEST = 'staged.json';
const SAFE_DB_NAME = /^[\w.-]+\.sqlite$/;
/** zstd level 3 (its default): fast, and the mostly-text databases shrink several times over. */
const ZSTD_LEVEL = 3;
const stampOf = (d: Date) => d.toISOString().replace(/[:.]/g, '-');
const safeId = (id: unknown): string => { if (typeof id !== 'string' || !/^[0-9TZ-]+-[a-f0-9]{6}$/.test(id)) throw new Error('That backup does not exist.'); return id; };
const storedName = (f: BackupFile) => f.compression === 'zstd' ? `${f.name}.zst` : f.name;
const checkName = (f: { name: unknown }) => {
  // A manifest is a file on disk: its names are never trusted as paths.
  if (typeof f.name !== 'string' || !SAFE_DB_NAME.test(f.name)) throw new Error('This backup lists a file name that is not a database name; it will not be restored.');
};
const changed = (name: string) => new Error(`${name} in this backup was changed after it was made; it will not be restored.`);
/** A compressed file that does not decompress was changed (or damaged) after it was written. */
const isCorrupt = (e: unknown) => typeof (e as { code?: unknown })?.code === 'string' && (e as { code: string }).code.startsWith('ZSTD_error');

/** The SQLite files that make up the app's state: those beside the data folder root, never the backups themselves. */
export function databaseFiles(dataDir: string): string[] {
  return readdirSync(dataDir).filter(n => n.endsWith('.sqlite') && statSync(join(dataDir, n)).isFile()).sort();
}

interface Digest { sha256: string; bytes: number }
/** Passes chunks through unchanged, hashing and counting them on the way. */
const tap = (hash: Hash, seen: { bytes: number }) => new Transform({ transform(chunk: Buffer, _enc, done) { hash.update(chunk); seen.bytes += chunk.length; done(null, chunk); } });
async function flushToDisk(file: string) { const h = await open(file, 'r+'); try { await h.sync(); } finally { await h.close(); } }
/** Compresses src into dst (0600, flushed to disk) and returns the hash and size of the uncompressed bytes. */
async function compressFile(src: string, dst: string): Promise<Digest> {
  const hash = createHash('sha256'), seen = { bytes: 0 };
  await pipeline(createReadStream(src), tap(hash, seen), createZstdCompress({ params: { [zlibConstants.ZSTD_c_compressionLevel]: ZSTD_LEVEL } }), createWriteStream(dst, { mode: 0o600 }));
  await flushToDisk(dst); chmodSync(dst, 0o600);
  return { sha256: hash.digest('hex'), bytes: seen.bytes };
}
/** Writes the database a stored file holds to dst (0600, flushed to disk) and returns its hash and size. */
async function expandFile(src: string, dst: string, compressed: boolean): Promise<Digest> {
  const hash = createHash('sha256'), seen = { bytes: 0 };
  if (compressed) await pipeline(createReadStream(src), createZstdDecompress(), tap(hash, seen), createWriteStream(dst, { mode: 0o600 }));
  else await pipeline(createReadStream(src), tap(hash, seen), createWriteStream(dst, { mode: 0o600 }));
  await flushToDisk(dst); chmodSync(dst, 0o600);
  return { sha256: hash.digest('hex'), bytes: seen.bytes };
}
/** The hash and size of the database a stored file holds, without writing it anywhere. */
async function digestOf(file: string, compressed: boolean): Promise<Digest> {
  const hash = createHash('sha256'); let bytes = 0;
  const sink = new Writable({ write(chunk: Buffer, _enc, done) { hash.update(chunk); bytes += chunk.length; done(); } });
  if (compressed) await pipeline(createReadStream(file), createZstdDecompress(), sink);
  else await pipeline(createReadStream(file), sink);
  return { sha256: hash.digest('hex'), bytes };
}
/** For start-up, before any database is open: reads in 1 MiB chunks rather than loading the file whole. */
function digestSync(file: string): Digest {
  const fd = openSync(file, 'r'), buf = Buffer.allocUnsafe(1 << 20), hash = createHash('sha256'); let bytes = 0;
  try { for (let n: number; (n = readSync(fd, buf, 0, buf.length, null)) > 0;) { hash.update(buf.subarray(0, n)); bytes += n; } } finally { closeSync(fd); }
  return { sha256: hash.digest('hex'), bytes };
}
/** Writes a small file so that a crash leaves either the old content or the new, never part of either. */
async function writeAtomically(file: string, text: string) {
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
  const h = await open(tmp, 'w', 0o600);
  try { await h.writeFile(text); await h.sync(); } finally { await h.close(); }
  renameSync(tmp, file);
}
function integrityCheck(file: string, name: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { const r = (db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check; if (r !== 'ok') throw new Error(`${name} in this backup fails SQLite's integrity check.`); } finally { db.close(); }
}
/**
 * A consistent copy of a live database. SQLite's online backup copies every page in one step on a worker thread, holding a read
 * transaction, so writes made meanwhile are either all in the copy or all out of it. The copy is switched to rollback-journal mode
 * so it is one self-contained file that opens read-only with no side files.
 */
/** Pages per backup step: the largest value Node accepts (newer versions refuse -1), so any database is copied in one step. */
const ALL_PAGES = 2 ** 31 - 1;
async function snapshot(live: string, out: string) {
  const src = new DatabaseSync(live, { readOnly: true });
  try { src.exec('PRAGMA busy_timeout=5000'); await sqliteBackup(src, out, { rate: ALL_PAGES }); } finally { src.close(); }
  const db = new DatabaseSync(out);
  try { db.exec('PRAGMA journal_mode=DELETE'); } finally { db.close(); }
  chmodSync(out, 0o600);
}

/**
 * Backs up every database. With `unlessUnchanged` (the schedule), returns null and keeps nothing when every database is byte for
 * byte what the newest backup holds and that backup's files are all still there. A manual backup is always made.
 */
export async function takeBackup(dataDir: string, trigger: BackupEntry['trigger'], appVersion: string | null, now = new Date(), opts: { unlessUnchanged?: boolean } = {}): Promise<BackupEntry | null> {
  const root = join(dataDir, BACKUP_DIR);
  mkdirSync(root, { recursive: true, mode: 0o700 }); chmodSync(root, 0o700);
  const id = `${stampOf(now)}-${randomUUID().slice(0, 6)}`, dir = join(root, id), tmp = `${dir}.partial`;
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const files: BackupFile[] = [];
  try {
    for (const name of databaseFiles(dataDir)) {
      const snap = join(tmp, `${name}.snapshot`), out = join(tmp, `${name}.zst`);
      await snapshot(join(dataDir, name), snap);
      const { sha256, bytes } = await compressFile(snap, out);
      rmSync(snap, { force: true });
      files.push({ name, bytes, sha256, compression: 'zstd', storedBytes: statSync(out).size });
    }
    if (!files.length) throw new Error('There are no databases to back up yet.');
    if (opts.unlessUnchanged && sameAsNewest(dataDir, files)) { rmSync(tmp, { recursive: true, force: true }); return null; }
    await writeAtomically(join(tmp, MANIFEST), JSON.stringify({ id, createdAt: now.toISOString(), trigger, appVersion, files }, null, 2));
    renameSync(tmp, dir);
  } catch (e) { rmSync(tmp, { recursive: true, force: true }); throw e; }
  return entryOf(dir)!;
}
/** The skip signal: the same set of databases with the same sha256 and size as the newest backup, whose stored files are intact in size. */
function sameAsNewest(dataDir: string, files: BackupFile[]): boolean {
  const last = listBackups(dataDir)[0];
  if (!last || last.files.length !== files.length) return false;
  return files.every(f => {
    const p = last.files.find(x => x.name === f.name);
    if (!p || p.sha256 !== f.sha256 || p.bytes !== f.bytes) return false;
    try { checkName(p); const st = statSync(join(dataDir, BACKUP_DIR, last.id, storedName(p))); return st.isFile() && st.size === (p.compression === 'zstd' ? p.storedBytes : p.bytes); } catch { return false; }
  });
}
interface Manifest { id: string; createdAt: string; trigger: BackupEntry['trigger']; appVersion: string | null; files: BackupFile[] }
const readManifest = (dir: string) => JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8')) as Manifest;
function entryOf(dir: string): BackupEntry | undefined {
  try {
    const m = readManifest(dir);
    return { id: m.id, createdAt: m.createdAt, trigger: m.trigger, appVersion: m.appVersion, files: m.files, bytes: m.files.reduce((n, f) => n + (f.compression === 'zstd' ? f.storedBytes ?? 0 : f.bytes), 0), databaseBytes: m.files.reduce((n, f) => n + f.bytes, 0), verified: true };
  } catch { return undefined; }
}
export function listBackups(dataDir: string): BackupEntry[] {
  const root = join(dataDir, BACKUP_DIR);
  if (!existsSync(root)) return [];
  return readdirSync(root).filter(n => !n.endsWith('.partial')).map(n => entryOf(join(root, n))).filter((e): e is BackupEntry => !!e).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export function pruneBackups(dataDir: string, keep: number): string[] {
  const gone = listBackups(dataDir).slice(Math.max(1, keep)).map(b => b.id);
  for (const id of gone) rmSync(join(dataDir, BACKUP_DIR, id), { recursive: true, force: true });
  // A crash mid-backup leaves a .partial folder, and one mid-check a .verify- folder: neither counts as a backup, so both are swept.
  const root = join(dataDir, BACKUP_DIR);
  if (existsSync(root)) for (const n of readdirSync(root)) if (n.endsWith('.partial')) rmSync(join(root, n), { recursive: true, force: true });
  const top = join(dataDir, 'backups');
  if (existsSync(top)) for (const n of readdirSync(top)) if (n.startsWith('.verify-')) rmSync(join(top, n), { recursive: true, force: true });
  return gone;
}
export function removeBackup(dataDir: string, id: string) { rmSync(join(dataDir, BACKUP_DIR, safeId(id)), { recursive: true, force: true }); }

function readEntry(dataDir: string, id: string): { dir: string; entry: BackupEntry } {
  const dir = join(dataDir, BACKUP_DIR, safeId(id)), entry = entryOf(dir);
  if (!entry) throw new Error('That backup does not exist or its manifest is unreadable.');
  for (const f of entry.files) checkName(f);
  return { dir, entry };
}
/** Checks one database of a backup: its bytes against the manifest and SQLite's integrity check. With `into`, leaves the database there. */
async function checkFile(dir: string, f: BackupFile, into?: string) {
  const src = join(dir, storedName(f)), compressed = f.compression === 'zstd';
  if (!existsSync(src)) throw new Error(`The backup is missing ${f.name}.`);
  let got: Digest;
  try { got = into ? await expandFile(src, into, compressed) : await digestOf(src, compressed); } catch (e) { if (isCorrupt(e)) throw changed(f.name); throw e; }
  if (got.sha256 !== f.sha256 || got.bytes !== f.bytes) throw changed(f.name);
  integrityCheck(into ?? src, f.name);
}
/** Checks every database against the manifest and runs SQLite's integrity check. Rejects with a sentence naming what is wrong. */
export async function verifyBackup(dataDir: string, id: string): Promise<BackupEntry> {
  const { dir, entry } = readEntry(dataDir, id);
  // A compressed database is unpacked beside the backups to run the integrity check, then removed.
  const scratch = join(dataDir, 'backups', `.verify-${randomUUID().slice(0, 8)}`);
  try {
    for (const f of entry.files) {
      if (f.compression === 'zstd') { mkdirSync(scratch, { recursive: true, mode: 0o700 }); await checkFile(dir, f, join(scratch, f.name)); }
      else await checkFile(dir, f);
    }
  } finally { rmSync(scratch, { recursive: true, force: true }); }
  return entry;
}
const note = (dataDir: string, text: string): string => { try { mkdirSync(join(dataDir, 'backups'), { recursive: true, mode: 0o700 }); writeFileSync(join(dataDir, 'backups', 'restore-result.txt'), text, { mode: 0o600 }); } catch { /* the note is a courtesy */ } return text; };
export const lastRestoreNote = (dataDir: string): string | null => { try { return readFileSync(join(dataDir, 'backups', 'restore-result.txt'), 'utf8'); } catch { return null; } };
export const clearRestoreNote = (dataDir: string) => rmSync(join(dataDir, 'backups', 'restore-result.txt'), { force: true });
export const pendingRestore = (dataDir: string): { id: string; createdAt: string; requestedAt: string } | null => {
  try { return JSON.parse(readFileSync(join(dataDir, PENDING), 'utf8')); } catch { return null; }
};
interface Staged { id: string; files: { name: string; bytes: number; sha256: string }[] }
const stagedRestore = (dataDir: string): Staged | null => { try { return JSON.parse(readFileSync(join(dataDir, RESTORE_STAGED_DIR, STAGED_MANIFEST), 'utf8')) as Staged; } catch { return null; } };
/**
 * Checks the backup and unpacks it beside the live data, so the next start only has to move files: no copy, no decompression and no
 * integrity check on the start-up path. The unpacked copy takes as much disk as the databases until the restore is applied or cancelled.
 */
export async function stageRestore(dataDir: string, id: string) {
  const { dir, entry } = readEntry(dataDir, id);
  const final = join(dataDir, RESTORE_STAGED_DIR), tmp = `${final}.partial`;
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true, mode: 0o700 });
  try {
    for (const f of entry.files) await checkFile(dir, f, join(tmp, f.name));
    await writeAtomically(join(tmp, STAGED_MANIFEST), JSON.stringify({ id: entry.id, files: entry.files.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 })) } satisfies Staged));
  } catch (e) { rmSync(tmp, { recursive: true, force: true }); throw e; }
  // Swap in the new copy with no restore pending in between, so a crash here never applies the wrong copy.
  rmSync(join(dataDir, PENDING), { force: true }); rmSync(final, { recursive: true, force: true });
  renameSync(tmp, final);
  await writeAtomically(join(dataDir, PENDING), JSON.stringify({ id: entry.id, createdAt: entry.createdAt, requestedAt: new Date().toISOString() }));
}
export function cancelRestore(dataDir: string) {
  rmSync(join(dataDir, PENDING), { force: true });
  for (const d of [RESTORE_STAGED_DIR, `${RESTORE_STAGED_DIR}.partial`]) rmSync(join(dataDir, d), { recursive: true, force: true });
}
/**
 * Where the files of a pending restore come from. Normally the unpacked copy made when it was staged; a restore staged by a version
 * before #1216 has none and is read from the (then always uncompressed) backup itself, checked the way that version checked it.
 */
function restoreSource(dataDir: string, id: string): { dir: string; files: Staged['files']; move: boolean } {
  const staged = stagedRestore(dataDir);
  if (staged && staged.id === id && Array.isArray(staged.files)) return { dir: join(dataDir, RESTORE_STAGED_DIR), files: staged.files, move: true };
  const { dir, entry } = readEntry(dataDir, id);
  if (entry.files.some(f => f.compression === 'zstd')) throw new Error('The unpacked copy of this backup is missing. Choose the backup and restore it again.');
  for (const f of entry.files) { if (!existsSync(join(dir, f.name))) throw new Error(`The backup is missing ${f.name}.`); integrityCheck(join(dir, f.name), f.name); }
  return { dir, files: entry.files, move: false };
}
/**
 * Called once at the very start of the runtime, before any database is opened: puts a staged backup in place. The live databases are
 * kept first under backups/before-restore/, and each database not in the backup is left alone. Returns a sentence or null.
 */
export function applyPendingRestore(dataDir: string, hooks: { beforeInstall?: (name: string) => void } = {}): string | null {
  const p = pendingRestore(dataDir);
  if (!p) return null;
  const moved: { live: string; keep: string }[] = [], installed: string[] = [], temps: string[] = [];
  try {
    const source = restoreSource(dataDir, safeId(p.id)), keepDir = join(dataDir, 'backups', 'before-restore', stampOf(new Date()));
    // 1. Put everything beside the live files first: a damaged file or a full disk stops here, with nothing moved.
    for (const f of source.files) {
      checkName(f);
      const from = join(source.dir, f.name), tmp = join(dataDir, `${f.name}.restoring`); temps.push(tmp);
      const got = digestSync(from);
      if (got.sha256 !== f.sha256 || got.bytes !== f.bytes) throw changed(f.name);
      if (source.move) renameSync(from, tmp); else copyFileSync(from, tmp);
      chmodSync(tmp, 0o600);
    }
    mkdirSync(keepDir, { recursive: true, mode: 0o700 });
    // 2. Swap. Each step is recorded so a failure puts every live database back.
    for (const f of source.files) {
      const live = join(dataDir, f.name);
      for (const ext of ['', '-wal', '-shm']) if (existsSync(live + ext)) { renameSync(live + ext, join(keepDir, f.name + ext)); moved.push({ live: live + ext, keep: join(keepDir, f.name + ext) }); }
      hooks.beforeInstall?.(f.name);
      renameSync(join(dataDir, `${f.name}.restoring`), live); installed.push(live);
    }
    cancelRestore(dataDir);
    return note(dataDir, `Restored the backup from ${p.createdAt}. The previous data is kept in ${keepDir}.`);
  } catch (e) {
    for (const live of installed) try { rmSync(live, { force: true }); } catch { /* best effort */ }
    for (const m of moved.reverse()) { try { rmSync(m.live, { force: true }); renameSync(m.keep, m.live); } catch { /* the kept copy stays where it is */ } }
    for (const t of temps) try { rmSync(t, { force: true }); } catch { /* best effort */ }
    cancelRestore(dataDir);
    return note(dataDir, `The staged restore was dropped and your data was left as it was: ${e instanceof Error ? e.message : 'error'}`);
  }
}

/** Steps of compressing an older backup, after each of which a test can stop it as a crash would. */
export type CompressStep = 'written' | 'checked' | 'manifest';
/** A test stopped the work at a step, as a crash would: nothing is cleaned up, and the cause reaches the caller. */
class Stopped extends Error { constructor(readonly reason: unknown) { super('stopped'); } }
/** Backups that still hold an uncompressed database, or a leftover of an interrupted compression. */
export function legacyBackupIds(dataDir: string): string[] {
  return listBackups(dataDir).filter(b => {
    const dir = join(dataDir, BACKUP_DIR, b.id);
    try { return b.files.some(f => f.compression !== 'zstd' || existsSync(join(dir, f.name))) || readdirSync(dir).some(n => n.endsWith('.tmp')); } catch { return false; }
  }).map(b => b.id);
}
/** A restore staged by a version before #1216 reads the uncompressed backup at the next start, so that backup must stay as it is. */
const waitsForRestore = (dataDir: string, id: string) => pendingRestore(dataDir)?.id === id && stagedRestore(dataDir)?.id !== id;
/**
 * Compresses one older backup in place. Crash-safe at every step: each database is compressed to a temporary file, flushed, and
 * decompressed again to check it gives back exactly the bytes the manifest names; only then is it renamed into place. The manifest
 * is rewritten atomically once every database has its checked copy, and only after that are the uncompressed files removed. A stop
 * before the manifest is rewritten leaves the old manifest and files untouched; a stop after it leaves the new ones complete.
 * Returns the bytes saved.
 */
async function compressLegacyBackup(dataDir: string, id: string, stop?: (step: CompressStep, id: string) => void): Promise<number> {
  const dir = join(dataDir, BACKUP_DIR, safeId(id));
  let m = readManifest(dir);
  for (const f of m.files) checkName(f);
  const step = (s: CompressStep) => { try { stop?.(s, id); } catch (e) { throw new Stopped(e); } };
  for (const n of readdirSync(dir)) if (n.endsWith('.tmp')) rmSync(join(dir, n), { force: true });
  if (m.files.some(f => f.compression !== 'zstd')) {
    const files: BackupFile[] = [];
    try {
      for (const f of m.files) {
        if (f.compression === 'zstd') { files.push(f); continue; }
        const src = join(dir, f.name), part = join(dir, `${f.name}.zst.tmp`), out = join(dir, `${f.name}.zst`);
        const read = await compressFile(src, part);
        if (read.sha256 !== f.sha256 || read.bytes !== f.bytes) throw new Error(`${f.name} no longer matches this backup's manifest, so the backup was left as it was.`);
        step('written');
        const back = await digestOf(part, true).catch(() => null);
        if (!back || back.sha256 !== f.sha256 || back.bytes !== f.bytes) throw new Error(`The compressed copy of ${f.name} did not read back the same, so the backup was left as it was.`);
        renameSync(part, out);
        step('checked');
        files.push({ ...f, compression: 'zstd', storedBytes: statSync(out).size });
      }
    } catch (e) {
      // The manifest on disk names none of the compressed copies made so far: remove them, so the backup is exactly as it was.
      if (!(e instanceof Stopped)) for (const f of m.files) if (f.compression !== 'zstd') for (const n of [`${f.name}.zst`, `${f.name}.zst.tmp`]) rmSync(join(dir, n), { force: true });
      throw e;
    }
    await writeAtomically(join(dir, MANIFEST), JSON.stringify({ ...m, files }, null, 2));
    step('manifest');
    m = { ...m, files };
  }
  // The manifest names only the compressed copies now, so the uncompressed ones can go.
  let saved = 0;
  for (const f of m.files) { const plain = join(dir, f.name); if (f.compression === 'zstd' && existsSync(plain)) { saved += statSync(plain).size - (f.storedBytes ?? 0); rmSync(plain, { force: true }); } }
  return saved;
}
export interface CompressResult { compressed: string[]; skipped: string[]; failed: { id: string; reason: string }[]; savedBytes: number }
const GiB = 1024 ** 3;
/**
 * The free space a backup needs before it is compressed, or 0 when it has nothing left to compress (only originals to remove).
 * Every database of the backup gets its compressed copy before any original is removed, so the extra space used at the peak is
 * the sum of those copies. zstd shrinks these mostly-text databases several times over, so a quarter of their uncompressed size is
 * a generous bound; the 1 GiB on top keeps room for the live databases, their journals and everything else on the disk, since
 * this work is optional and can wait for a later start.
 */
function roomNeeded(dataDir: string, id: string): number {
  const pending = readManifest(join(dataDir, BACKUP_DIR, safeId(id))).files.filter(f => f.compression !== 'zstd');
  return pending.length ? GiB + Math.ceil(pending.reduce((n, f) => n + f.bytes, 0) / 4) : 0;
}
const freeBytesOn = async (dir: string) => { const s = await statfs(dir); return s.bavail * s.bsize; };
/**
 * Shrinks backups made before #1216, one at a time. `each` runs every backup's work (the domain passes its queue, so a backup, a
 * restore or a delete never runs on the same folder at once); `cancelled` stops between backups.
 */
export async function compressLegacyBackups(dataDir: string, hooks: { stop?: (step: CompressStep, id: string) => void; each?: (work: () => Promise<void>) => Promise<void>; cancelled?: () => boolean; freeBytes?: (dir: string) => number | Promise<number> } = {}): Promise<CompressResult> {
  const result: CompressResult = { compressed: [], skipped: [], failed: [], savedBytes: 0 };
  const each = hooks.each ?? (work => work());
  const freeBytes = hooks.freeBytes ?? freeBytesOn;
  // Too little free disk, or no reading of it: skip the backup for this run, untouched; the next start tries again.
  const lacksRoom = async (id: string) => {
    let needed: number;
    try { needed = roomNeeded(dataDir, id); } catch { return false; } // an unreadable manifest is reported by the compression itself
    if (!needed) return false;
    try { return !(await freeBytes(join(dataDir, BACKUP_DIR)) >= needed); } catch { return true; }
  };
  for (const id of legacyBackupIds(dataDir)) {
    if (hooks.cancelled?.()) break;
    await each(async () => {
      if (!existsSync(join(dataDir, BACKUP_DIR, id))) return;
      if (waitsForRestore(dataDir, id) || await lacksRoom(id)) { result.skipped.push(id); return; }
      try { result.savedBytes += await compressLegacyBackup(dataDir, id, hooks.stop); result.compressed.push(id); }
      catch (e) { if (e instanceof Stopped) throw e.reason; result.failed.push({ id, reason: e instanceof Error ? e.message : String(e) }); }
    });
  }
  return result;
}
