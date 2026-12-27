import { mkdir, open, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { cleanName, digest } from '../output-rules.ts';
import type { TicketContext, TicketFile } from '../store/ticket-context.ts';
import { size } from './outputs.ts';

/**
 * Files that come with a ticket: what the approved tickets it waited for handed in, and what earlier attempts at it handed in. The worker process fetches them
 * (never the command, never from inside the sandbox) into `inputs/` before the work starts, so the work begins with everything or knows what is missing.
 */
export const INPUT_DIR = 'inputs';

/** A file that will not come, with words for the evidence. Anything else thrown by `get` stops the fetch. */
export class InputMissing extends Error {}
export interface Received { context: Record<string, unknown>; notes: string[] }

/**
 * Fetches every file the context lists and returns the context with each file's `path` (relative to the work directory) or why it is `missing`. The server is
 * trusted for which files these are, not for where they go: names are checked again, a file is only ever created, never written over or through a link.
 */
export async function receiveInputs(raw: Record<string, unknown>, workDir: string, maxBytes: number, get: (id: string) => Promise<Buffer>): Promise<Received> {
  const context = raw as unknown as TicketContext, got: string[] = [], not: string[] = [];
  let left = maxBytes;
  // Only a run that never started gets here, so whatever an interrupted fetch left behind is its own and incomplete.
  await rm(join(workDir, INPUT_DIR), { recursive: true, force: true });
  const receive = async (folder: string, label: string, files: readonly TicketFile[] | undefined) => {
    const out: TicketFile[] = [];
    for (const { id, path: _path, ...file } of files ?? []) {
      let missing = file.missing;
      if (!missing) try {
        if (!id) throw new InputMissing('not available');
        if (!(file.size <= left)) throw new InputMissing('no room for it in the work directory');
        const name = cleanName(file.name), bytes = await get(id);
        if (bytes.length !== file.size || digest(bytes) !== file.sha256) throw new InputMissing('did not arrive intact');
        const target = join(workDir, INPUT_DIR, folder, name);
        try {
          await mkdir(dirname(target), { recursive: true, mode: 0o700 });
          const handle = await open(target, 'wx', 0o600);
          try { await handle.writeFile(bytes); } finally { await handle.close(); }
        } catch (error) {
          // Two names this disk cannot tell apart. A disk that is full or broken is not about this file.
          if (['EEXIST', 'ENOTDIR', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw new InputMissing('its name clashes with another file');
          throw error;
        }
        left -= bytes.length; got.push(`${label} ${name} (${size(bytes.length)}, sha256 ${file.sha256.slice(0, 12)})`);
        out.push({ ...file, path: `${INPUT_DIR}/${folder}/${name}` });
        continue;
      } catch (error) {
        if (!(error instanceof InputMissing)) throw error;
        missing = error.message;
      }
      out.push({ ...file, missing }); not.push(`${label} ${String(file.name).slice(0, 200)} (${missing})`);
    }
    return out.length ? { files: out } : {};
  };
  const results = [];
  for (const r of context.results ?? []) results.push({ ...r, ...await receive(/^#(\d{1,9})$/.exec(r.ticket)?.[1] ?? 'other', r.ticket, r.files) });
  const changes = context.changes ? { ...context.changes, ...await receive('previous', 'earlier', context.changes.files) } : undefined;
  if (context.filesLeftOut) not.push(`${context.filesLeftOut} more (too many to hand over)`);
  const notes = [...(got.length ? [`Files received: ${got.join(', ')}`] : []), ...(not.length ? [`Files not received: ${not.join('; ')}`] : [])].map(n => n.slice(0, 1990));
  return { context: { ...raw, results, ...(changes ? { changes } : {}) }, notes };
}
