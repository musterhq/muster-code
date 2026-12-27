import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanName, MAX_OUTPUT_BYTES, MAX_OUTPUT_FILES, OutputRefusal, sniff, typeOfName } from '../output-rules.ts';

/**
 * Files a command leaves in `outputs/` of its working directory are the files the ticket is handed in with. The worker process looks at them
 * (never the command, never from inside the sandbox), applies the server's own rules first so a refusal is reported in the evidence instead of
 * failing the hand-in, and uploads each one under the lease. Links are never followed and a name cannot leave the folder.
 */
export interface LocalFile { name: string; path: string; size: number; sha256: string; tooLarge: boolean }
export interface Scan { files: LocalFile[]; skipped: string[] }
export const OUTPUT_DIR = 'outputs';
const SCAN_LIMIT = 200;

const hashFile = (path: string) => new Promise<string>((resolve, reject) => {
  const hash = createHash('sha256');
  createReadStream(path).on('data', chunk => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
});

export async function scanOutputs(workDir: string): Promise<Scan> {
  const root = join(workDir, OUTPUT_DIR), scan: Scan = { files: [], skipped: [] };
  const top = await lstat(root).catch(() => null);
  if (!top) return scan;
  if (!top.isDirectory()) { scan.skipped.push(`${OUTPUT_DIR} (not a folder)`); return scan; }
  let seen = 0;
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (++seen > SCAN_LIMIT) { if (seen === SCAN_LIMIT + 1) scan.skipped.push(`more than ${SCAN_LIMIT} entries (the rest were not looked at)`); return; }
      const name = prefix + entry.name, path = join(dir, entry.name);
      if (entry.isSymbolicLink()) { scan.skipped.push(`${name} (a link)`); continue; }
      if (entry.isDirectory()) { if (depth >= 2) scan.skipped.push(`${name}/ (folders nest at most 3 deep)`); else await walk(path, `${name}/`, depth + 1); continue; }
      if (!entry.isFile()) { scan.skipped.push(`${name} (not a regular file)`); continue; }
      try {
        cleanName(name);
        if (scan.files.length >= MAX_OUTPUT_FILES) { scan.skipped.push(`${name} (a ticket keeps at most ${MAX_OUTPUT_FILES} files)`); continue; }
        const size = (await lstat(path)).size;
        if (size > MAX_OUTPUT_BYTES) {
          // Not sent, but recorded on the server so the ticket says what happened. The type is still checked by name.
          typeOfName(name);
          scan.files.push({ name, path, size, sha256: await hashFile(path), tooLarge: true });
          continue;
        }
        const bytes = await readFile(path);
        sniff(name, bytes);
        scan.files.push({ name, path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), tooLarge: false });
      } catch (error) {
        if (error instanceof OutputRefusal) scan.skipped.push(`${name} (${error.message.replace(/\.$/, '').toLowerCase()})`);
        else scan.skipped.push(`${name} (could not be read)`);
      }
    }
  };
  await walk(root, '', 0);
  return scan;
}

export const size = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
/** What `outputNotes` can take up of a result's evidence: two lines of at most 2,000 characters, up to four bytes each. */
export const OUTPUT_NOTES = { entries: 2, bytes: 16_000 };
/** The evidence lines that say what the server took and what it did not. `files` are the ones it took (or recorded as too large). */
export function outputNotes(scan: Scan): string[] {
  const out: string[] = [];
  const sent = scan.files.filter(f => !f.tooLarge), big = scan.files.filter(f => f.tooLarge);
  if (sent.length) out.push(`Files attached: ${sent.map(f => `${f.name} (${size(f.size)}, sha256 ${f.sha256.slice(0, 12)})`).join(', ')}`.slice(0, 1990));
  const not = [...big.map(f => `${f.name} (${size(f.size)}, over ${MAX_OUTPUT_BYTES / 1048576} MB, not kept)`), ...scan.skipped];
  if (not.length) out.push(`Files not attached: ${not.join('; ')}`.slice(0, 1990));
  return out;
}
