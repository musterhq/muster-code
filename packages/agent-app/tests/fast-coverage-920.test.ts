import assert from 'node:assert/strict';
import {test, beforeEach} from 'node:test';
import {coverageFromReads, fastCoverageFor, forgetFastCoverage, noteAccountEvent, readFastCoverage, COVERAGE_REUSE_MS, type CoverageQuery, type CoverageRoute} from '../src/runtime/fast-coverage.ts';
import {fastDecision} from '../src/shared/fast-mode.ts';

const NOW = Date.parse('2026-12-14T10:00:00.000Z');
const route: CoverageRoute = {providerId: 'codex', bindingId: 'acct-a', command: '/bin/codex', env: {CODEX_HOME: '/homes/a'}, cwd: '/tmp'};
const chatgpt = {account: {type: 'chatgpt', email: null, planType: 'prolite'}, requiresOpenaiAuth: false};
// Shaped like a real `account/rateLimits/read` result: windows, plan and credits side by side.
const limits = (credits: unknown, over: Record<string, unknown> = {}) => ({accountId: 'acct-id-1', ordinaryUsageAllowed: true, rateLimits: {limitId: 'codex', primary: {usedPercent: 100, windowDurationMins: 300, resetsAt: 1}, secondary: {usedPercent: 10, windowDurationMins: 10080, resetsAt: 2}, credits, spendControlReached: false, rateLimitReachedType: null, planType: 'prolite', ...over}});
const decide = (coverage: ReturnType<typeof coverageFromReads> | undefined, now = NOW) => fastDecision({enabled: true, model: {tier: 'priority', label: 'Fast', extraUsage: true}, route, coverage, now});
beforeEach(() => forgetFastCoverage('codex'));

// Spec: MUS-SPEC-03-920H (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920h)
test('credits come from the account snapshot only: a full rate window does not block Fast and an empty one does not allow it', () => {
  const funded = coverageFromReads(route, chatgpt, limits({hasCredits: true, unlimited: false, balance: '42'}), NOW);
  assert.deepEqual(funded.credits, {kind: 'balance', balance: '42'});
  assert.equal(decide(funded).request, true, 'the primary window is at 100% and Fast is still allowed by credits');
  const empty = coverageFromReads(route, chatgpt, limits({hasCredits: false, unlimited: false, balance: '0'}, {primary: {usedPercent: 0}, secondary: {usedPercent: 0}}), NOW);
  assert.deepEqual(empty.credits, {kind: 'none'});
  assert.equal(decide(empty).status, 'insufficient', 'windows at 0% do not make up for no credits');
  assert.deepEqual(coverageFromReads(route, chatgpt, limits({hasCredits: false, unlimited: true, balance: null}), NOW).credits, {kind: 'unlimited'});
  for (const credits of [null, undefined, {}, {hasCredits: 'yes', unlimited: false}, 'rich']) assert.deepEqual(coverageFromReads(route, chatgpt, limits(credits), NOW).credits, {kind: 'unknown'});
  assert.equal(decide(coverageFromReads(route, chatgpt, undefined, NOW)).status, 'unknown');
  assert.equal(decide(coverageFromReads(route, chatgpt, {rateLimits: null}, NOW)).request, false);
  assert.equal(decide(coverageFromReads(route, chatgpt, limits({hasCredits: true, unlimited: false, balance: '1e9; drop table'}), NOW)).request, true);
  assert.deepEqual(coverageFromReads(route, chatgpt, limits({hasCredits: true, unlimited: false, balance: '1e9; drop table'}), NOW).credits, {kind: 'balance'}, 'a balance that is not a number is not shown');
});

// Spec: MUS-SPEC-03-920I (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920i)
test('an API-key account, a signed-out one and a blocked spend never get a tier request', () => {
  const key = coverageFromReads(route, {account: {type: 'apiKey'}, requiresOpenaiAuth: false}, limits({hasCredits: true, unlimited: true}), NOW);
  assert.equal(key.accountType, 'api-key');
  assert.equal(decide(key).status, 'unsupported');
  assert.equal(decide(coverageFromReads(route, {account: null, requiresOpenaiAuth: true}, undefined, NOW)).request, false);
  assert.equal(decide(coverageFromReads(route, {account: {type: 'amazonBedrock'}}, undefined, NOW)).request, false);
  const credits = {hasCredits: true, unlimited: false, balance: '9'};
  assert.equal(decide(coverageFromReads(route, chatgpt, limits(credits, {spendControlReached: true}), NOW)).status, 'insufficient');
  assert.equal(decide(coverageFromReads(route, chatgpt, limits(credits, {rateLimitReachedType: 'workspace_member_credits_depleted'}), NOW)).status, 'insufficient');
  assert.equal(decide(coverageFromReads(route, chatgpt, limits(credits, {rateLimitReachedType: 'rate_limit_reached'}), NOW)).request, true, 'a reached window is not a credit shortage');
});

function counting(responses: {account?: unknown; limits?: unknown}, fail?: 'limits' | 'account') {
  const seen: Array<{method: string; env: Record<string, string>}> = [];
  const query: CoverageQuery = async (method, _params, options) => {
    seen.push({method, env: options.env});
    if (fail === 'account' && method === 'account/read') throw new Error('timed out');
    if (fail === 'limits' && method === 'account/rateLimits/read') throw new Error('timed out');
    return (method === 'account/read' ? responses.account : responses.limits) as Record<string, unknown>;
  };
  return {query, seen};
}

// Spec: MUS-SPEC-03-920J (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920j)
test('the read uses the route’s own environment, is shared between callers and is reused for a short time', async () => {
  const {query, seen} = counting({account: chatgpt, limits: limits({hasCredits: true, unlimited: false, balance: '3'})});
  const [first, second] = await Promise.all([readFastCoverage(route, query, () => NOW), readFastCoverage(route, query, () => NOW)]);
  assert.equal(first, second);
  assert.equal(seen.length, 2, 'one account read and one limits read for both callers');
  assert.ok(seen.every(call => call.env.CODEX_HOME === '/homes/a'), 'every read runs with the route’s Codex home');
  await fastCoverageFor(route, query, () => NOW + COVERAGE_REUSE_MS - 1);
  assert.equal(seen.length, 2, 'recent snapshot reused');
  await fastCoverageFor(route, query, () => NOW + COVERAGE_REUSE_MS + 1);
  assert.equal(seen.length, 4, 'older snapshot read again');
  // A snapshot of one account is never handed to another binding.
  const other = {...route, bindingId: 'acct-b', env: {CODEX_HOME: '/homes/b'}};
  await fastCoverageFor(other, query, () => NOW);
  assert.equal(seen.length, 6);
  assert.equal(seen.at(-1)!.env.CODEX_HOME, '/homes/b');
});

// Spec: MUS-SPEC-03-920K (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920k)
test('a read that fails is unknown, an old snapshot is kept only as stale evidence, and nothing throws', async () => {
  assert.equal(await readFastCoverage(route, counting({}, 'account').query, () => NOW), undefined);
  assert.equal(await readFastCoverage(route, counting({account: chatgpt}, 'limits').query, () => NOW), undefined);
  const good = counting({account: chatgpt, limits: limits({hasCredits: true, unlimited: false, balance: '3'})});
  await readFastCoverage(route, good.query, () => NOW);
  // The next read fails: the earlier snapshot is returned, and the decision calls it stale once it is old enough.
  const later = NOW + 10 * 60_000;
  const kept = await fastCoverageFor(route, counting({}, 'account').query, () => later);
  assert.equal(kept?.checkedAt, new Date(NOW).toISOString());
  assert.equal(decide(kept, later).status, 'stale');
  assert.equal(decide(kept, NOW + 1000).request, true);
  forgetFastCoverage('codex', 'acct-a');
  assert.equal(await fastCoverageFor(route, counting({}, 'account').query, () => later), undefined);
  // API-key accounts have no credit read: its failure is expected, and the account type is still known.
  const apiKey = await readFastCoverage(route, counting({account: {account: {type: 'apiKey'}}}, 'limits').query, () => NOW);
  assert.equal(apiKey?.accountType, 'api-key');
});

// Spec: MUS-SPEC-03-920L (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920l)
test('a live credit-exhausted notice downgrades the snapshot, a sparse update never upgrades it, and an account update drops it', async () => {
  const funded = counting({account: chatgpt, limits: limits({hasCredits: true, unlimited: false, balance: '3'})});
  await readFastCoverage(route, funded.query, () => NOW);
  noteAccountEvent('codex', 'acct-a', 'account/rateLimits/updated', {rateLimits: {primary: {usedPercent: 3}}});
  assert.equal((await fastCoverageFor(route, funded.query, () => NOW + 1000))?.credits.kind, 'balance', 'a window-only update changes nothing');
  noteAccountEvent('codex', 'acct-a', 'account/rateLimits/updated', {rateLimits: {credits: {hasCredits: false, unlimited: false, balance: '0'}}});
  const depleted = await fastCoverageFor(route, funded.query, () => NOW + 2000);
  assert.deepEqual(depleted?.credits, {kind: 'none'});
  assert.equal(decide(depleted, NOW + 2000).status, 'insufficient');
  noteAccountEvent('codex', 'acct-a', 'account/rateLimits/updated', {rateLimits: {credits: {hasCredits: true, unlimited: false, balance: '99'}}});
  assert.deepEqual((await fastCoverageFor(route, funded.query, () => NOW + 3000))?.credits, {kind: 'none'}, 'a sparse update cannot restore credits');
  noteAccountEvent('codex', 'acct-a', 'account/updated', {planType: 'plus'});
  const reads = funded.seen.length;
  await fastCoverageFor(route, funded.query, () => NOW + 4000);
  assert.equal(funded.seen.length, reads + 2, 'the account update made the next turn read the account again');
  noteAccountEvent('codex', 'acct-b', 'account/updated', {});
  noteAccountEvent('codex', 'acct-a', 'account/rateLimits/updated', {rateLimits: {spendControlReached: true}});
  assert.equal((await fastCoverageFor(route, funded.query, () => NOW + 5000))?.blocked, 'spend-control');
});
