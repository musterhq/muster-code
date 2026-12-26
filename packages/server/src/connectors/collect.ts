/**
 * Collects one sender's rapid messages in one conversation thread into a single turn: people type "fix the build", "the one in api/", "thanks"
 * as three posts. The batch is released after `quietMs` without a new message, after `maxWaitMs` from its first message, or at `cap` messages,
 * whichever comes first. Off when `quietMs` is 0. The timer is injectable so tests control time.
 */
import type { InboundMessage } from './types.ts';

export interface Timers { after(ms: number, fn: () => void): () => void }
export const realTimers: Timers = { after: (ms, fn) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); } };
export interface CollectOptions { quietMs: number; maxWaitMs: number; cap: number }
export const DEFAULT_COLLECT: CollectOptions = { quietMs: 1500, maxWaitMs: 8000, cap: 20 };

interface Batch { connectorId: string; messages: InboundMessage[]; waiters: Array<() => void>; cancelQuiet: () => void; cancelMax: () => void }

export class Collector {
  private readonly batches = new Map<string, Batch>();
  constructor(private readonly options: CollectOptions, private readonly timers: Timers, private readonly release: (connectorId: string, merged: InboundMessage) => Promise<void>) {}
  get enabled(): boolean { return this.options.quietMs > 0; }
  get pending(): number { return this.batches.size; }
  private key(connectorId: string, m: InboundMessage) { return JSON.stringify([connectorId, m.conversation.id, m.conversation.threadId ?? null, m.externalUserId]); }
  /** Adds a message; the returned promise settles when the batch it joined has been handled. */
  add(connectorId: string, m: InboundMessage): Promise<void> {
    const key = this.key(connectorId, m);
    let batch = this.batches.get(key);
    const done = new Promise<void>(resolve => {
      if (!batch) {
        const created: Batch = { connectorId, messages: [], waiters: [], cancelQuiet: () => undefined, cancelMax: () => undefined };
        created.cancelMax = this.timers.after(this.options.maxWaitMs, () => void this.flush(key));
        this.batches.set(key, created); batch = created;
      }
      batch.messages.push(m); batch.waiters.push(resolve);
    });
    batch!.cancelQuiet();
    if (batch!.messages.length >= this.options.cap) void this.flush(key);
    else batch!.cancelQuiet = this.timers.after(this.options.quietMs, () => void this.flush(key));
    return done;
  }
  private async flush(key: string): Promise<void> {
    const batch = this.batches.get(key);
    if (!batch) return;
    this.batches.delete(key);
    batch.cancelQuiet(); batch.cancelMax();
    try { await this.release(batch.connectorId, merge(batch.messages)); } catch { /* the registry records failures itself */ }
    finally { for (const w of batch.waiters) w(); }
  }
  /** Releases nothing: used on shutdown so waiters do not hang. */
  cancelAll(): void {
    for (const [key, b] of this.batches) { b.cancelQuiet(); b.cancelMax(); this.batches.delete(key); for (const w of b.waiters) w(); }
  }
}

export function merge(messages: InboundMessage[]): InboundMessage {
  const last = messages[messages.length - 1]!;
  if (messages.length === 1) return last;
  return { ...last, text: messages.map(m => m.text).join('\n'), mentioned: messages.some(m => m.mentioned), guest: messages.some(m => m.guest),
    bot: messages.some(m => m.bot) || undefined };
}
