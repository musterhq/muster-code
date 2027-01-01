/**
 * #1316: the durable inbound event log. Every event that comes into Muster from outside a chat (a webhook, a mail or message
 * watcher's delivery, a repository or CI change, an approval answer from another surface) is appended here first, under an
 * idempotency key, before anything acts on it. The log gives three guarantees:
 *
 * - At most once per key: a second delivery of the same key is a duplicate while the first is pending, being processed or done.
 * - Nothing accepted is lost: an event still `pending` when Muster quit or crashed (or while its consumer was asleep or busy) is
 *   replayed after the next start. An event left `processing` by a crash is never run again; it is marked `interrupted`.
 * - Bounded: settled rows older than the retention window are pruned, and the table never holds more than `maxRows`.
 *
 * An event whose consumer refused it before doing anything (held by a cap, paused, not connected) is `released`, so the sender's
 * own retry of the same key is accepted again; nothing ran, so this keeps "at most once" and never drops a retried event.
 */
import type {DatabaseSync} from 'node:sqlite';

export type InboundSource = 'webhook' | 'repo' | 'approval';
export type InboundState = 'pending' | 'processing' | 'done' | 'failed' | 'released' | 'interrupted';
export interface InboundEvent {seq: number; source: InboundSource; key: string; target: string; payload: Record<string, unknown>; receivedAt: number; state: InboundState; processedAt: number | null; outcome: string | null}
export const INBOUND_LIMITS = {retentionMs: 7 * 24 * 60 * 60_000, maxRows: 5_000, keyChars: 512, payloadBytes: 64 * 1024, outcomeChars: 500} as const;

interface Row {seq: number; source: string; key: string; target: string; payload: string; received_at: number; state: string; processed_at: number | null; outcome: string | null}
const toEvent = (row: Row): InboundEvent => {
  let payload: Record<string, unknown> = {};
  try { const parsed = JSON.parse(row.payload) as unknown; if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>; } catch { /* an unreadable payload replays as empty */ }
  return {seq: row.seq, source: row.source as InboundSource, key: row.key, target: row.target, payload, receivedAt: row.received_at, state: row.state as InboundState, processedAt: row.processed_at, outcome: row.outcome};
};

export function ensureInboundTables(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS inbound_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, key TEXT NOT NULL, target TEXT NOT NULL,
      payload TEXT NOT NULL, received_at INTEGER NOT NULL, state TEXT NOT NULL, processed_at INTEGER, outcome TEXT, UNIQUE(source, key));
    CREATE INDEX IF NOT EXISTS inbound_events_state ON inbound_events(state, source, seq);
    CREATE INDEX IF NOT EXISTS inbound_events_received ON inbound_events(received_at);`);
}

export class InboundEventLog {
  constructor(private readonly db: DatabaseSync, private readonly now: () => number = Date.now, private readonly limits: {retentionMs: number; maxRows: number} = INBOUND_LIMITS) {
    ensureInboundTables(db);
  }
  /** Appends an event under its idempotency key. `duplicate` when that key is already pending, processing or settled (and kept);
   *  a released key (its consumer refused it before acting) is accepted again as a fresh pending event. */
  append(input: {source: InboundSource; key: string; target: string; payload?: Record<string, unknown>}): {event: InboundEvent; duplicate: boolean} {
    const key = input.key.slice(0, INBOUND_LIMITS.keyChars), at = this.now();
    let payload = JSON.stringify(input.payload ?? {});
    if (Buffer.byteLength(payload) > INBOUND_LIMITS.payloadBytes) payload = JSON.stringify({truncated: true});
    const fresh = this.db.prepare(`INSERT INTO inbound_events (source, key, target, payload, received_at, state) VALUES (?, ?, ?, ?, ?, 'pending')
      ON CONFLICT(source, key) DO UPDATE SET target = excluded.target, payload = excluded.payload, received_at = excluded.received_at, state = 'pending', processed_at = NULL, outcome = NULL
      WHERE inbound_events.state = 'released' RETURNING *`).get(input.source, key, input.target, payload, at) as Row | undefined;
    if (fresh) { this.prune(); return {event: toEvent(fresh), duplicate: false}; }
    return {event: toEvent(this.db.prepare('SELECT * FROM inbound_events WHERE source = ? AND key = ?').get(input.source, key) as unknown as Row), duplicate: true};
  }
  get(source: InboundSource, key: string): InboundEvent | undefined {
    const row = this.db.prepare('SELECT * FROM inbound_events WHERE source = ? AND key = ?').get(source, key.slice(0, INBOUND_LIMITS.keyChars)) as Row | undefined;
    return row ? toEvent(row) : undefined;
  }
  /** Takes a pending event for processing. False when it is not pending any more (another consumer took it, or it settled). */
  claim(seq: number): boolean {
    return this.db.prepare(`UPDATE inbound_events SET state = 'processing' WHERE seq = ? AND state = 'pending'`).run(seq).changes === 1;
  }
  /** Settles a claimed event: `done` (it acted), `failed` (it tried and threw) or `released` (it refused before acting). */
  finish(seq: number, state: 'done' | 'failed' | 'released', outcome?: string): void {
    this.db.prepare(`UPDATE inbound_events SET state = ?, processed_at = ?, outcome = ? WHERE seq = ? AND state = 'processing'`).run(state, this.now(), outcome ? outcome.slice(0, INBOUND_LIMITS.outcomeChars) : null, seq);
  }
  /** Events accepted but not yet processed, oldest first. */
  pending(source: InboundSource): InboundEvent[] {
    return (this.db.prepare(`SELECT * FROM inbound_events WHERE state = 'pending' AND source = ? ORDER BY seq LIMIT 500`).all(source) as unknown as Row[]).map(toEvent);
  }
  /** At start: an event a crash left `processing` may have acted already, so it is never run again. Returns how many. */
  recover(): number {
    return Number(this.db.prepare(`UPDATE inbound_events SET state = 'interrupted', processed_at = ?, outcome = 'Muster closed while this was being handled; it was not run again.' WHERE state = 'processing'`).run(this.now()).changes);
  }
  /** Drops settled rows past the retention window (and pending ones older than it: too old to act on), then caps the table. */
  prune(): number {
    const cutoff = this.now() - this.limits.retentionMs;
    let removed = Number(this.db.prepare('DELETE FROM inbound_events WHERE received_at < ?').run(cutoff).changes);
    const over = Number((this.db.prepare('SELECT count(*) AS n FROM inbound_events').get() as {n: number}).n) - this.limits.maxRows;
    if (over > 0) removed += Number(this.db.prepare(`DELETE FROM inbound_events WHERE seq IN (SELECT seq FROM inbound_events WHERE state NOT IN ('pending', 'processing') ORDER BY seq LIMIT ?)`).run(over).changes);
    return removed;
  }
  count(): number { return Number((this.db.prepare('SELECT count(*) AS n FROM inbound_events').get() as {n: number}).n); }
}
