import { createHash, randomBytes } from 'node:crypto';
import type { Principal } from '../auth/accounts.ts';

/** A ticket lives this long at most. A phone asks for one immediately before it opens the socket. */
export const EVENTS_TICKET_TTL_MS = 30_000;
const MAX_OUTSTANDING = 10_000;
const MAX_PER_PERSON = 20;

interface Entry { principal: Principal; expiresAt: number }

/**
 * Short-lived, single-use tickets for opening the live events socket without putting a long-lived credential in the address.
 * A ticket is a random 256-bit value; only its hash is held, in this process's memory, so it cannot be read back and a restart
 * voids every unused one (the caller then simply asks for a new one). It is never accepted as a credential for any other request.
 */
export class EventsTickets {
  private readonly entries = new Map<string, Entry>();
  private readonly ttl: number;
  constructor(private readonly options: { now?: () => number; ttlMs?: number } = {}) {
    this.ttl = Math.min(EVENTS_TICKET_TTL_MS, Math.max(1, options.ttlMs ?? EVENTS_TICKET_TTL_MS));
  }
  private now(): number { return this.options.now?.() ?? Date.now(); }
  private static hash(ticket: string): string { return createHash('sha256').update(ticket).digest('hex'); }
  private purge(): void { const now = this.now(); for (const [key, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(key); }

  /** Only a person's own session or API token can mint; a worker credential never can. Returns null when too many are outstanding. */
  mint(principal: Principal): { ticket: string; expiresInSeconds: number } | null {
    if (principal.via !== 'session' && principal.via !== 'token') return null;
    this.purge();
    if (this.entries.size >= MAX_OUTSTANDING) return null;
    let mine = 0;
    for (const entry of this.entries.values()) if (entry.principal.user.id === principal.user.id) mine++;
    if (mine >= MAX_PER_PERSON) return null;
    const ticket = `mt_${randomBytes(32).toString('base64url')}`;
    this.entries.set(EventsTickets.hash(ticket), { principal, expiresAt: this.now() + this.ttl });
    return { ticket, expiresInSeconds: Math.ceil(this.ttl / 1000) };
  }

  /** Burns the ticket whether or not it is still good: one attempt, one ticket. */
  consume(ticket: unknown): Principal | null {
    if (typeof ticket !== 'string' || !/^mt_[A-Za-z0-9_-]{43}$/.test(ticket)) return null;
    const key = EventsTickets.hash(ticket);
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key);
    return entry.expiresAt > this.now() ? entry.principal : null;
  }

  /** The session, token or person behind some tickets is gone: they stop working at once. */
  forget(match: (principal: Principal) => boolean): void { for (const [key, entry] of this.entries) if (match(entry.principal)) this.entries.delete(key); }
  get size(): number { return this.entries.size; }
}
