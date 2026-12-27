import { createHash, randomBytes } from 'node:crypto';
import type { Principal } from '../auth/accounts.ts';

/** A link works for this long at most: long enough for a phone to hand it to the system browser. */
export const OUTPUT_LINK_TTL_MS = 60_000;
const MAX_OUTSTANDING = 5_000;
const MAX_PER_PERSON = 20;

interface Entry { principal: Principal; outputId: string; expiresAt: number }

/**
 * Short-lived, single-use download links for one worker file, for a device that cannot attach its sign-in to the browser it hands the file to
 * (a phone's system browser). A link is a random 256-bit value bound to one person and one file; only its hash is held, in memory, so it cannot be
 * read back and a restart voids every unused one. It is accepted only for the file it was made for, and it is spent by the attempt that uses it.
 */
export class OutputLinks {
  private readonly entries = new Map<string, Entry>();
  private readonly ttl: number;
  constructor(private readonly options: { now?: () => number; ttlMs?: number } = {}) { this.ttl = Math.min(OUTPUT_LINK_TTL_MS, Math.max(1, options.ttlMs ?? OUTPUT_LINK_TTL_MS)); }
  private now(): number { return this.options.now?.() ?? Date.now(); }
  private static hash(link: string): string { return createHash('sha256').update(link).digest('hex'); }
  private purge(): void { const now = this.now(); for (const [key, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(key); }

  /** Only a person's own session or API token can make one; a worker credential never can. Null when too many are outstanding. */
  mint(principal: Principal, outputId: string): { link: string; expiresInSeconds: number } | null {
    if (principal.via !== 'session' && principal.via !== 'token') return null;
    this.purge();
    if (this.entries.size >= MAX_OUTSTANDING) return null;
    let mine = 0;
    for (const entry of this.entries.values()) if (entry.principal.user.id === principal.user.id) mine++;
    if (mine >= MAX_PER_PERSON) return null;
    const link = `ol_${randomBytes(32).toString('base64url')}`;
    this.entries.set(OutputLinks.hash(link), { principal, outputId, expiresAt: this.now() + this.ttl });
    return { link, expiresInSeconds: Math.ceil(this.ttl / 1000) };
  }

  /** Burns the link whether or not it is good for this file: one attempt, one link. */
  consume(link: unknown, outputId: string): Principal | null {
    if (typeof link !== 'string' || !/^ol_[A-Za-z0-9_-]{43}$/.test(link)) return null;
    const key = OutputLinks.hash(link), entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key);
    return entry.expiresAt > this.now() && entry.outputId === outputId ? entry.principal : null;
  }

  /** The session, token or person behind some links is gone: they stop working at once. */
  forget(match: (principal: Principal) => boolean): void { for (const [key, entry] of this.entries) if (match(entry.principal)) this.entries.delete(key); }
  get size(): number { return this.entries.size; }
}
