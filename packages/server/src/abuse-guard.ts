/**
 * Small, bounded in-memory limiters for the doors that take a bearer credential or an inbound chat message.
 * Everything here is per process and forgotten on restart: it sheds repeated bad traffic and bounds work, it is not an audit record
 * (the audit chain and connector events are). Memory is capped, so a flood of distinct keys cannot grow it without bound.
 */

export interface Clock { now(): number }
const realClock: Clock = { now: () => Date.now() };

interface Entry { count: number; windowStart: number; lockedUntil: number; strikes: number; lastStrike: number }

/**
 * Locks a source after repeated failures: `threshold` failures inside `windowMs` lock it for `baseLockMs`, doubling on each further
 * lock (strikes) up to `maxLockMs`; strikes are forgotten after `forgetMs` without a lock. Failures that arrive while locked are
 * shed, not counted, so a hammering client cannot push its own lock out forever by accident.
 */
export class FailureLock {
  private readonly entries = new Map<string, Entry>();
  private readonly o: { threshold: number; windowMs: number; baseLockMs: number; maxLockMs: number; forgetMs: number; maxKeys: number };
  private readonly clock: Clock;
  constructor(options: Partial<{ threshold: number; windowMs: number; baseLockMs: number; maxLockMs: number; forgetMs: number; maxKeys: number; clock: Clock }> = {}) {
    this.o = { threshold: 10, windowMs: 60_000, baseLockMs: 60_000, maxLockMs: 15 * 60_000, forgetMs: 60 * 60_000, maxKeys: 10_000, ...options };
    this.clock = options.clock ?? realClock;
  }
  /** Seconds until the source may try again, or 0 when it is not locked. */
  locked(key: string): number {
    const e = this.entries.get(key);
    if (!e) return 0;
    const left = e.lockedUntil - this.clock.now();
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }
  /** Records a failure. Returns the Retry-After seconds when the source is (now or already) locked, else 0. */
  fail(key: string, threshold = this.o.threshold): number {
    const now = this.clock.now();
    const held = this.locked(key);
    if (held) return held;
    let e = this.entries.get(key);
    if (!e) { e = { count: 0, windowStart: now, lockedUntil: 0, strikes: 0, lastStrike: 0 }; this.entries.delete(key); }
    else this.entries.delete(key); // re-insert below so the oldest-touched key is first in iteration order
    if (now - e.windowStart > this.o.windowMs) { e.count = 0; e.windowStart = now; }
    if (e.strikes && now - e.lastStrike > this.o.forgetMs) e.strikes = 0;
    e.count++;
    let retry = 0;
    if (e.count >= threshold) {
      e.strikes++; e.lastStrike = now; e.count = 0; e.windowStart = now;
      const ms = Math.min(this.o.maxLockMs, this.o.baseLockMs * 2 ** (e.strikes - 1));
      e.lockedUntil = now + ms; retry = Math.ceil(ms / 1000);
    }
    this.entries.set(key, e);
    while (this.entries.size > this.o.maxKeys) this.entries.delete(this.entries.keys().next().value as string);
    return retry;
  }
  /** A good request clears the failure count (not an active lock: that expires on its own). */
  ok(key: string): void {
    const e = this.entries.get(key);
    if (!e) return;
    if (e.lockedUntil > this.clock.now()) return;
    this.entries.delete(key);
  }
  get size(): number { return this.entries.size; }
  get threshold(): number { return this.o.threshold; }
}

/** A token bucket per key: `capacity` messages at once, refilled at `refillPerSec`. */
export class TokenBuckets {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  private readonly o: { capacity: number; refillPerSec: number; maxKeys: number };
  private readonly clock: Clock;
  constructor(options: Partial<{ capacity: number; refillPerSec: number; maxKeys: number; clock: Clock }> = {}) {
    this.o = { capacity: 8, refillPerSec: 0.2, maxKeys: 10_000, ...options };
    this.clock = options.clock ?? realClock;
  }
  /** 0 when the message may pass (one token spent); otherwise the milliseconds until a token is available. */
  take(key: string): number {
    const now = this.clock.now();
    const b = this.buckets.get(key) ?? { tokens: this.o.capacity, at: now };
    this.buckets.delete(key);
    b.tokens = Math.min(this.o.capacity, b.tokens + (now - b.at) / 1000 * this.o.refillPerSec); b.at = now;
    let wait = 0;
    if (b.tokens >= 1) b.tokens -= 1; else wait = Math.ceil((1 - b.tokens) / this.o.refillPerSec * 1000);
    this.buckets.set(key, b);
    while (this.buckets.size > this.o.maxKeys) this.buckets.delete(this.buckets.keys().next().value as string);
    return wait;
  }
  get size(): number { return this.buckets.size; }
}

/**
 * The lock the credential doors share. Two keys per failure: the source address with the (public) credential prefix it presented, and the
 * source address alone (a wider threshold, because many people can sit behind one address). The decision applies only to a request whose
 * credential did NOT authenticate: callers authenticate first, so a valid credential is never refused because of failures around it.
 * Trade-off: because the check follows authentication, the lock does not stop guessing by itself (the credentials are 256-bit random, so
 * guessing is infeasible); it sheds the repeated work and answers 429 so the noise is visible and bounded.
 */
export class CredentialDoorGuard {
  constructor(readonly lock = new FailureLock(), private readonly wide = 3) {}
  private keys(door: string, source: string, credential: string): [string, string] {
    return [`${door}|${source}|${credential.slice(0, 10)}`, `${door}|${source}`];
  }
  /** Seconds a source is shed for (either key), without recording anything. Only for doors that cannot tell a good credential before acting, such as signed webhooks. */
  waiting(door: string, source: string, credential: string): number { const [narrow, broad] = this.keys(door, source, credential); return Math.max(this.lock.locked(narrow), this.lock.locked(broad)); }
  /** A request authenticated: clear the counts that its own source and prefix had built up. */
  accepted(door: string, source: string, credential: string): void { for (const k of this.keys(door, source, credential)) this.lock.ok(k); }
  /** A request failed authentication. Returns Retry-After seconds when the source is locked, else 0. */
  rejected(door: string, source: string, credential: string): number {
    const [narrow, broad] = this.keys(door, source, credential);
    const a = this.lock.fail(narrow), b = this.lock.fail(broad, this.lock.threshold * this.wide);
    return Math.max(a, b);
  }
}
