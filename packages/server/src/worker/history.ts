/*
 * Reading what the server accepted from this worker, page by page, from a cursor that survives a crash.
 *
 * Adapted in spirit from Agensh (https://github.com/microsoft/Agensh, MIT, pinned b1b4a11e67d5dae759240b56c2babbbbf1344f73),
 * core/mini-router/src/state.ts (a persisted position that only moves forward after the work for it is done) and
 * delivery_receipts.ts (idempotent handling keyed by an id the sender chose). The code is written for this server's
 * `worker.history` page API; it is not a copy of the upstream files. MIT licence text: THIRD_PARTY_NOTICES.md.
 *
 * Contract (Agensh #35): the cursor moves only after an entry has been handled, never before, and is fsynced; a page asked for twice
 * returns the same entries; an entry seen again in one run is skipped. That is at-least-once across a crash: the one entry being
 * handled at the moment of a kill can be handled again, so `handle` must be idempotent on `ordinal` (the tests count effects per ordinal).
 */
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import * as realFs from 'node:fs/promises';
import { WorkerNetworkError, type Transport } from './transport.ts';
import { Backoff, type Clock, systemClock } from './clock.ts';
import type { FsOps } from './journal.ts';

export interface HistoryEntry { ordinal: string; projectId: string; taskId: string; revision: number; operation: string; requestId: string; state: string }

export class HistoryCursor {
  private readonly path: string;
  constructor(file: string, private readonly fs: FsOps = realFs) { this.path = resolve(file); }

  async read(): Promise<string> {
    try {
      const value = JSON.parse(await this.fs.readFile(this.path, 'utf8')) as { version?: number; after?: unknown };
      if (value.version !== 1 || typeof value.after !== 'string' || !/^\d{1,15}$/.test(value.after)) throw new Error('unreadable cursor');
      return value.after;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '0';
      // A damaged cursor must not block the worker: start over. Handling is keyed by ordinal, so reading old entries again is safe, only slower.
      return '0';
    }
  }

  async write(after: string): Promise<void> {
    await this.fs.mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const temporary = `${this.path}.${randomUUID()}.tmp`;
    try {
      const file = await this.fs.open(temporary, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify({ version: 1, after }) + '\n'); await file.sync(); } finally { await file.close(); }
      await this.fs.rename(temporary, this.path);
      if (process.platform !== 'win32') { const d = await this.fs.open(dirname(this.path), 'r'); try { await d.sync(); } finally { await d.close(); } }
    } catch (error) { await this.fs.unlink(temporary).catch(() => undefined); throw error; }
  }
}

/**
 * Pages the server's history from the stored cursor to the end. `handle` runs once per entry the cursor has not yet passed; if it
 * throws, the cursor stays just before that entry and the page is read again next time. A dropped connection is retried on a bounded backoff.
 * `seen` suppresses an ordinal that arrives twice inside one run (a repeated page); across runs the cursor does the same job.
 */
export async function syncHistory(options: { transport: Transport; cursor: HistoryCursor; handle: (entry: HistoryEntry) => Promise<void>; limit?: number; clock?: Clock; signal?: AbortSignal; maxNetworkRetries?: number }): Promise<{ handled: number; after: string }> {
  const clock = options.clock ?? systemClock, backoff = new Backoff(clock);
  let after = await options.cursor.read(), handled = 0, retries = 0;
  const seen = new Set<string>();
  for (;;) {
    let page: { entries: HistoryEntry[]; next: string; more: boolean };
    try { page = await options.transport.call('worker.history', { after, limit: options.limit ?? 50 }, { signal: options.signal }); }
    catch (error) {
      if (!(error instanceof WorkerNetworkError) || ++retries > (options.maxNetworkRetries ?? 8) || options.signal?.aborted) throw error;
      await clock.sleep(backoff.failed(), options.signal); continue;
    }
    backoff.succeeded();
    for (const entry of page.entries) {
      if (BigInt(entry.ordinal) <= BigInt(after) || seen.has(entry.ordinal)) continue;
      await options.handle(entry); seen.add(entry.ordinal); handled++;
      await options.cursor.write(entry.ordinal); after = entry.ordinal;
    }
    if (!page.more) return { handled, after };
  }
}
