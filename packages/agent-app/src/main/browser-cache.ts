/**
 * #1218: keeps the built-in browser's caches small. Each browser profile is an Electron partition (`persist:muster-browser-<id>`,
 * stored under `Partitions/muster-browser-<id>`), and its HTTP cache and compiled-script cache grew to hundreds of MB.
 *
 * The HTTP cache is capped as it is used (the `disk-cache-size` switch, set in main/index.ts). The code cache has no size setting,
 * so it is measured a while after start and, when over its limit, marked; the marked folder is moved aside at the next start, before
 * any browser session opens (a cache must never change under a running session), and the moved copy is deleted in the background.
 *
 * Only the `Cache` and `Code Cache` folders of built-in browser partitions are ever moved. Cookies, Local Storage, IndexedDB,
 * service workers and every other folder stay as they are, so sign-ins and site data survive. Nothing here imports Electron.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { lstat, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const MiB = 1024 * 1024;
/** Room for a working cache, well under the 393 MB one profile's HTTP cache reached in #1218. */
export const BROWSER_CACHE_LIMITS: Readonly<CacheLimits> = Object.freeze({ httpBytes: 128 * MiB, codeBytes: 64 * MiB });
export interface CacheLimits { httpBytes: number; codeBytes: number }
export type CacheFolder = 'Cache' | 'Code Cache';
export interface CacheSizes { partition: string; httpBytes: number; codeBytes: number }
export interface CacheTrim { partition: string; folders: CacheFolder[] }

/** Partition folders are the lowercased partition name: only built-in browser profiles match, and never a path. */
const PARTITION = /^muster-browser-[a-z0-9_-]{1,64}$/;
const FOLDERS: readonly CacheFolder[] = ['Cache', 'Code Cache'];
const PARTITIONS = 'Partitions', MARK = 'browser-cache-trim.json', TRASH = 'browser-cache-trash';

/** The cache folders over their limit, per built-in browser partition, in the order given. */
export function planCacheTrim(sizes: readonly CacheSizes[], limits: CacheLimits = BROWSER_CACHE_LIMITS): CacheTrim[] {
  const plan: CacheTrim[] = [];
  for (const s of sizes) {
    if (!PARTITION.test(s.partition)) continue;
    const folders: CacheFolder[] = [];
    if (s.httpBytes > limits.httpBytes) folders.push('Cache');
    if (s.codeBytes > limits.codeBytes) folders.push('Code Cache');
    if (folders.length) plan.push({ partition: s.partition, folders });
  }
  return plan;
}

/** Bytes in the files under a folder; links are not followed. */
async function folderBytes(dir: string): Promise<number> {
  let total = 0, names: string[];
  try { names = await readdir(dir); } catch { return 0; }
  for (const name of names) {
    const full = join(dir, name);
    try { const st = await lstat(full); if (st.isDirectory()) total += await folderBytes(full); else if (st.isFile()) total += st.size; } catch { /* gone meanwhile */ }
  }
  return total;
}
/** The HTTP and code cache sizes of every built-in browser partition. */
export async function measureBrowserCaches(userData: string): Promise<CacheSizes[]> {
  let names: string[];
  try { names = (await readdir(join(userData, PARTITIONS))).filter(n => PARTITION.test(n)).sort(); } catch { return []; }
  const sizes: CacheSizes[] = [];
  for (const partition of names) {
    const dir = join(userData, PARTITIONS, partition);
    sizes.push({ partition, httpBytes: await folderBytes(join(dir, 'Cache')), codeBytes: await folderBytes(join(dir, 'Code Cache')) });
  }
  return sizes;
}
/** Measures, and writes down what the next start should clear (or removes the note when nothing is over). Moves nothing. */
export async function markBrowserCacheTrim(userData: string, limits: CacheLimits = BROWSER_CACHE_LIMITS): Promise<CacheTrim[]> {
  const plan = planCacheTrim(await measureBrowserCaches(userData), limits), mark = join(userData, MARK);
  if (!plan.length) { await rm(mark, { force: true }); return plan; }
  const tmp = `${mark}.${randomUUID().slice(0, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify({ partitions: plan }), { mode: 0o600 });
  await rename(tmp, mark);
  return plan;
}
const realDir = (path: string) => { try { const st = lstatSync(path); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; } };
/**
 * At start, before any browser session opens: moves each marked cache folder into the trash (a rename, so this is quick) and
 * drops the mark. The mark is a file on disk, so it is checked again here: only `Cache` and `Code Cache` of a built-in browser
 * partition, each a real folder, are moved. Returns what was moved, as `partition/folder`.
 */
export function applyBrowserCacheTrim(userData: string): string[] {
  const mark = join(userData, MARK);
  if (!existsSync(mark)) return [];
  let wanted: unknown;
  try { wanted = JSON.parse(readFileSync(mark, 'utf8')); } catch { wanted = null; } finally { rmSync(mark, { force: true }); }
  const items = (wanted as { partitions?: unknown } | null)?.partitions;
  if (!Array.isArray(items)) return [];
  const moved: string[] = [], trash = join(userData, TRASH);
  if (!realDir(join(userData, PARTITIONS))) return [];
  for (const item of items as { partition?: unknown; folders?: unknown }[]) {
    const partition = item?.partition, folders = Array.isArray(item?.folders) ? item.folders : [];
    if (typeof partition !== 'string' || !PARTITION.test(partition) || !realDir(join(userData, PARTITIONS, partition))) continue;
    for (const folder of FOLDERS) {
      const from = join(userData, PARTITIONS, partition, folder);
      if (!folders.includes(folder) || !realDir(from)) continue;
      try {
        mkdirSync(trash, { recursive: true, mode: 0o700 });
        renameSync(from, join(trash, `${partition}--${folder === 'Cache' ? 'cache' : 'code-cache'}--${Date.now()}-${randomUUID().slice(0, 6)}`));
        moved.push(`${partition}/${folder}`);
      } catch { /* left for the next mark */ }
    }
  }
  return moved;
}
/** Deletes what applyBrowserCacheTrim moved aside. Run after start, off the start-up path. */
export async function emptyBrowserCacheTrash(userData: string): Promise<void> {
  await rm(join(userData, TRASH), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
/**
 * After start: empties the trash and measures a few minutes in, then measures once a day. The timers never keep the app open.
 * Returns a stop function.
 */
export function startBrowserCacheUpkeep(userData: string, { firstMs = 5 * 60_000, everyMs = 24 * 3_600_000 } = {}): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, stopped = false;
  const later = (ms: number) => { if (stopped) return; timer = setTimeout(run, ms); timer.unref?.(); };
  function run() {
    void emptyBrowserCacheTrash(userData).then(() => markBrowserCacheTrim(userData)).catch(() => undefined).finally(() => later(everyMs));
  }
  later(firstMs);
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
