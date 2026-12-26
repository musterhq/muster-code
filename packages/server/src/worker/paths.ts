/**
 * Per-run working directories. A run's directory is `<root>/<taskId>/<runId>`, created owner-only. Names are never taken from
 * a task as-is: ids must be UUIDs, and any label a task contributes goes through `safeName`. Unicode and spaces are fine (the root
 * itself may contain them, upstream Agensh issue 61); separators, control characters, `.`/`..` and anything that escapes are not.
 */
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export class PathRefused extends Error { constructor(message: string) { super(message); this.name = 'PathRefused'; } }

/** Joins `parts` under `root`, refusing anything that would land outside it. Each part must be a single plain segment. */
export function safeJoin(root: string, ...parts: string[]): string {
  const base = resolve(root);
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || /[\\/\0]/.test(part)) throw new PathRefused(`Refused path segment: ${JSON.stringify(part).slice(0, 80)}`);
  }
  const target = resolve(base, ...parts);
  if (target !== base && !target.startsWith(base + sep)) throw new PathRefused('Refused: path leaves the working root.');
  return target;
}

/** A file name derived from free text: NFC, no separators or control characters, at most 120 UTF-8 bytes, never empty. */
export function safeName(text: string): string {
  let name = text.normalize('NFC').replace(/[\\/\0-\u001f\u007f:*?"<>|]/g, ' ').replace(/\s+/g, ' ').split(' ').filter(word => !/^\.+$/.test(word)).join(' ').trim().replace(/^\.+/, '');
  while (Buffer.byteLength(name) > 120) name = name.slice(0, -1);
  return name.trim() || 'untitled';
}

export async function makeWorkDir(root: string, taskId: string, runId: string): Promise<string> {
  if (!UUID.test(taskId) || !UUID.test(runId)) throw new PathRefused('Refused: task and run ids must be UUIDs.');
  const dir = safeJoin(root, taskId, runId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** Total bytes under `dir` (files only, not following links), stopping early once `limit` is passed. */
export async function directoryBytes(dir: string, limit = Infinity): Promise<number> {
  let total = 0;
  const walk = async (path: string): Promise<void> => {
    for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
      if (total > limit) return;
      const full = join(path, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) total += (await stat(full).catch(() => ({ size: 0 }))).size;
    }
  };
  await walk(dir);
  return total;
}
