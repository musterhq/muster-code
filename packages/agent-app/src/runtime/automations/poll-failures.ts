/**
 * Consecutive read failures per poll trigger (repository triggers, Inbox watchers). A rate limit is the service asking
 * to slow down, not a broken trigger, so it is never counted; a success resets the count. After `POLL_FAILURE_LIMIT`
 * failures in a row the caller stops polling that trigger and says so once.
 */
export const POLL_FAILURE_LIMIT = 8;

const RATE = /\b429\b|rate[ _-]?limit|too many requests/i;
type Headers = { get(name: string): string | null };

/** An HTTP failure that remembers its status and whether the service rate-limited it (429, or 403 with rate-limit headers). */
export function httpError(message: string, response: { status: number; headers?: Headers }): Error & { status: number; rateLimited: boolean } {
  const h = response.headers;
  const limited = response.status === 429 || (response.status === 403 && Boolean(h && (h.get('x-ratelimit-remaining') === '0' || h.get('retry-after') !== null)));
  return Object.assign(new Error(message), { status: response.status, rateLimited: limited });
}

/** A rate-limit refusal: an `httpError` that says so, GitHub's `rate_limit` code, a 429 status, or the words. */
export function isRateLimitError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return typeof error === 'string' && RATE.test(error);
  const e = error as { rateLimited?: unknown; code?: unknown; status?: unknown; message?: unknown };
  if (e.rateLimited === true || e.code === 'rate_limit' || e.status === 429) return true;
  return typeof e.message === 'string' && RATE.test(e.message);
}

export type PollFailureVerdict = 'ignored' | 'counted' | 'stopped';
export class PollFailures {
  private readonly counts = new Map<string, number>();
  constructor(private readonly limit = POLL_FAILURE_LIMIT) {}
  /** One failed read. 'stopped' exactly once, on the failure that reaches the limit. */
  failed(key: string, error: unknown): PollFailureVerdict {
    if (isRateLimitError(error)) return 'ignored';
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return count === this.limit ? 'stopped' : 'counted';
  }
  succeeded(key: string): void { this.counts.delete(key); }
  count(key: string): number { return this.counts.get(key) ?? 0; }
}

/** One watcher read: `sync`, then a heartbeat. After the limit the heartbeat carries `stoppedAfter` and this returns false, so
 *  the caller schedules no further reads for that trigger (until it is edited or resumed, which starts the watcher again). */
export async function pollOnce(key: string, failures: PollFailures, sync: () => Promise<unknown>, report: (state: 'connected' | 'error', stoppedAfter?: number) => Promise<void>): Promise<boolean> {
  try {
    await sync();
  } catch (error) {
    const verdict = failures.failed(key, error);
    await report('error', verdict === 'stopped' ? failures.count(key) : undefined);
    return verdict !== 'stopped';
  }
  failures.succeeded(key);
  await report('connected');
  return true;
}
