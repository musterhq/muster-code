/**
 * Two clocks, on purpose. Anything that decides "is it time yet" (heartbeats, deadlines, backoff, retry windows) uses `monoMs`,
 * which cannot jump when an operator or NTP changes the wall clock. `wallMs` is only for labels written into the journal.
 * Adapted from the monotonic retry handling in microsoft/Agensh (see THIRD_PARTY_NOTICES.md; upstream issue 36).
 */
export interface Clock {
  wallMs(): number;
  monoMs(): number;
  /** Resolves after `ms` of monotonic time, or as soon as `signal` aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const systemClock: Clock = {
  wallMs: () => Date.now(),
  monoMs: () => Number(process.hrtime.bigint() / 1000n) / 1000,
  sleep(ms, signal) {
    return new Promise<void>(resolve => {
      if (signal?.aborted) return resolve();
      const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, Math.max(0, ms));
      signal?.addEventListener('abort', done, { once: true });
    });
  },
};

/** Backoff after the given attempt (1-based): 1s, 5s, 30s, then 120s. Same steps and cap as the server's lease retry backoff. */
export const RETRY_BACKOFF_MS: readonly number[] = [1_000, 5_000, 30_000, 120_000];
export function retryBackoffMs(attempts: number, steps: readonly number[] = RETRY_BACKOFF_MS): number {
  return steps[Math.min(Math.max(Math.floor(attempts), 1), steps.length) - 1]!;
}

/** Bounded exponential backoff whose "ready" time is on the monotonic clock. */
export class Backoff {
  private attempts = 0;
  private readyAt = 0;
  constructor(private readonly clock: Clock, private readonly steps: readonly number[] = [250, 1_000, 5_000, 30_000]) {}
  failed(minimumMs = 0): number {
    this.attempts++;
    const wait = Math.max(minimumMs, retryBackoffMs(this.attempts, this.steps));
    this.readyAt = this.clock.monoMs() + wait;
    return wait;
  }
  succeeded() { this.attempts = 0; this.readyAt = 0; }
  remainingMs() { return Math.max(0, this.readyAt - this.clock.monoMs()); }
}
