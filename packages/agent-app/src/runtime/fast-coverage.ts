/**
 * #920: what the selected account says about Fast, read from the account itself.
 *
 * `account/read` names the account type and `account/rateLimits/read` carries its credit snapshot. Both are read-only,
 * run through a short-lived app-server started with the route's own environment (its Codex home), so they describe the
 * account the turn will run on, not whichever account the machine signed in to last. Rate-limit percentages, reset times
 * and rollout logs are never consulted. A failed or malformed read is "unknown", never a guess.
 */
import type {FastCoverage, FastCredits} from '../shared/fast-mode.ts';

const record = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const word = (value: unknown): string | undefined => typeof value === 'string' && /^[\w -]{1,32}$/.test(value) ? value : undefined;

export interface CoverageRoute {
  providerId: string;
  bindingId: string;
  command: string;
  /** The launcher environment of the route: it names the account (Codex home, node). */
  env: Record<string, string>;
  cwd: string;
}
export type CoverageQuery = (method: 'account/read' | 'account/rateLimits/read', params: Record<string, unknown>, options: {command: string; cwd: string; timeoutMs: number; env: Record<string, string>}) => Promise<Record<string, unknown>>;

/** Credits of the snapshot. A missing credits object is unknown, not zero. */
export function creditsFrom(raw: unknown): FastCredits {
  const credits = record(raw);
  if (!credits || typeof credits.hasCredits !== 'boolean' || typeof credits.unlimited !== 'boolean') return {kind: 'unknown'};
  if (credits.unlimited) return {kind: 'unlimited'};
  if (!credits.hasCredits) return {kind: 'none'};
  const balance = typeof credits.balance === 'string' && /^[\d.,]{1,24}$/.test(credits.balance) ? credits.balance : undefined;
  return {kind: 'balance', ...(balance ? {balance} : {})};
}

/** Pure: the coverage the two read responses describe. `limits` is the `account/rateLimits/read` result. */
export function coverageFromReads(route: Pick<CoverageRoute, 'providerId' | 'bindingId'>, account: unknown, limits: unknown, at: number): FastCoverage {
  const who = record(record(account)?.account);
  const accountType = who?.type === 'chatgpt' ? 'chatgpt' : who?.type === 'apiKey' ? 'api-key' : 'other';
  const response = record(limits), snapshot = record(response?.rateLimits);
  const credits = accountType === 'chatgpt' ? creditsFrom(snapshot?.credits) : {kind: 'unknown'} as const;
  const reached = typeof snapshot?.rateLimitReachedType === 'string' ? snapshot.rateLimitReachedType : '';
  const blocked = snapshot?.spendControlReached === true ? 'spend-control' as const : /credits_depleted$/.test(reached) ? 'credits-depleted' as const : undefined;
  const accountId = typeof response?.accountId === 'string' && response.accountId.length <= 200 ? response.accountId : undefined;
  const planType = word(who?.planType) ?? word(snapshot?.planType);
  return {providerId: route.providerId, bindingId: route.bindingId, ...(accountId ? {accountId} : {}), accountType, ...(planType ? {planType} : {}), credits, ...(blocked ? {blocked} : {}), checkedAt: new Date(at).toISOString()};
}

const READ_TIMEOUT_MS = 4_000;
/** A snapshot read this recently is reused instead of read again before every message. */
export const COVERAGE_REUSE_MS = 30_000;
const cache = new Map<string, FastCoverage>();
const reading = new Map<string, Promise<FastCoverage | undefined>>();
const cacheKey = (route: Pick<CoverageRoute, 'providerId' | 'bindingId'>) => `${route.providerId}\0${route.bindingId}`;

export function cachedFastCoverage(route: Pick<CoverageRoute, 'providerId' | 'bindingId'>): FastCoverage | undefined { return cache.get(cacheKey(route)); }
/** Forget what was read for a route (its account changed, or the person signed out). */
export function forgetFastCoverage(providerId: string, bindingId?: string): void {
  for (const [key, value] of cache) if (value.providerId === providerId && (bindingId === undefined || value.bindingId === bindingId)) cache.delete(key);
}

/** Reads the account's snapshot once. Concurrent callers share the read. Never throws: undefined means it could not be read. */
export function readFastCoverage(route: CoverageRoute, query: CoverageQuery, now: () => number = Date.now): Promise<FastCoverage | undefined> {
  const key = cacheKey(route), running = reading.get(key);
  if (running) return running;
  const options = {command: route.command, cwd: route.cwd, timeoutMs: READ_TIMEOUT_MS, env: route.env};
  const started = (async (): Promise<FastCoverage | undefined> => {
    const [account, limits] = await Promise.allSettled([query('account/read', {refreshToken: false}, options), query('account/rateLimits/read', {}, options)]);
    if (account.status !== 'fulfilled') { cache.delete(key); return undefined; }
    const accountType = coverageFromReads(route, account.value, undefined, now()).accountType;
    // An API-key account has no credit snapshot to read; its failed limits call is expected, not an error.
    if (accountType === 'chatgpt' && limits.status !== 'fulfilled') { cache.delete(key); return undefined; }
    const coverage = coverageFromReads(route, account.value, limits.status === 'fulfilled' ? limits.value : undefined, now());
    cache.set(key, coverage);
    return coverage;
  })().catch(() => undefined).finally(() => { reading.delete(key); });
  reading.set(key, started);
  return started;
}

/** The snapshot to decide with: the cached one while it is recent, otherwise a fresh read, falling back to the cached one only when the read fails. */
export async function fastCoverageFor(route: CoverageRoute, query: CoverageQuery, now: () => number = Date.now): Promise<FastCoverage | undefined> {
  const known = cache.get(cacheKey(route));
  if (known && now() - Date.parse(known.checkedAt) < COVERAGE_REUSE_MS && now() >= Date.parse(known.checkedAt)) return known;
  return (await readFastCoverage(route, query, now)) ?? known;
}

/**
 * A live `account/rateLimits/updated` or `account/updated` notice. Rate-limit updates are sparse, so they never make a
 * snapshot better: one that reports no credits left only downgrades the cached snapshot, and an account update drops it so
 * the next Fast turn reads the account again.
 */
export function noteAccountEvent(providerId: string, bindingId: string, method: string, params: Record<string, unknown>): void {
  if (method === 'account/updated') { forgetFastCoverage(providerId, bindingId); return; }
  if (method !== 'account/rateLimits/updated') return;
  const known = cache.get(cacheKey({providerId, bindingId}));
  const snapshot = record(params.rateLimits);
  if (!known || !snapshot) return;
  const credits = creditsFrom(snapshot.credits);
  const reached = typeof snapshot.rateLimitReachedType === 'string' ? snapshot.rateLimitReachedType : '';
  if (credits.kind === 'none') cache.set(cacheKey(known), {...known, credits});
  if (snapshot.spendControlReached === true) cache.set(cacheKey(known), {...cache.get(cacheKey(known))!, blocked: 'spend-control'});
  else if (/credits_depleted$/.test(reached)) cache.set(cacheKey(known), {...cache.get(cacheKey(known))!, blocked: 'credits-depleted'});
}
