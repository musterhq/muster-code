import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fastDecision, fastTierFromCatalog, serviceTierForTurn, FAST_COVERAGE_MAX_AGE_MS, type FastCoverage, type FastTier} from '../src/shared/fast-mode.ts';

const NOW = Date.parse('2026-12-14T10:00:00.000Z');
const route = {providerId: 'codex', bindingId: 'acct-a'};
const fast: FastTier = {tier: 'priority', label: 'Fast', speed: '1.5x', extraUsage: true};
const coverage = (over: Partial<FastCoverage> = {}): FastCoverage => ({providerId: 'codex', bindingId: 'acct-a', accountType: 'chatgpt', credits: {kind: 'balance', balance: '12'}, checkedAt: new Date(NOW - 1000).toISOString(), ...over});
const decide = (over: Partial<Parameters<typeof fastDecision>[0]> = {}) => fastDecision({enabled: true, model: fast, route, coverage: coverage(), now: NOW, ...over});

// Spec: MUS-SPEC-03-920A (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920a)
test('Fast asks for the faster tier only when it is on, supported and the account confirms credits', () => {
  assert.deepEqual([decide().request, decide().status], [true, 'available']);
  assert.equal(serviceTierForTurn(fast, decide()), 'priority');
  assert.deepEqual([decide({enabled: false}).request, decide({enabled: false}).status], [false, 'off']);
  assert.deepEqual([decide({model: undefined}).request, decide({model: undefined}).status], [false, 'unsupported']);
  assert.deepEqual([decide({coverage: undefined}).request, decide({coverage: undefined}).status], [false, 'unknown']);
  assert.deepEqual([decide({coverage: coverage({credits: {kind: 'unknown'}})}).request, decide({coverage: coverage({credits: {kind: 'unknown'}})}).status], [false, 'unknown']);
  assert.equal(decide({coverage: coverage({accountType: 'api-key'})}).status, 'unsupported');
  assert.equal(decide({coverage: coverage({accountType: 'other'})}).request, false);
  assert.equal(decide({coverage: coverage({credits: {kind: 'none'}})}).status, 'insufficient');
  assert.equal(decide({coverage: coverage({credits: {kind: 'none'}})}).request, false);
  assert.equal(decide({coverage: coverage({credits: {kind: 'unlimited'}})}).request, true);
  // The backend says spend is blocked, whatever the balance says.
  for (const blocked of ['spend-control', 'credits-depleted'] as const) assert.equal(decide({coverage: coverage({blocked})}).status, 'insufficient');
  assert.equal(decide({coverage: coverage({blocked: 'spend-control'})}).request, false);
});

// Spec: MUS-SPEC-03-920B (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920b)
test('a snapshot that is old, from the future or for another account never covers a turn', () => {
  const at = (offset: number) => coverage({checkedAt: new Date(NOW - offset).toISOString()});
  assert.equal(decide({coverage: at(FAST_COVERAGE_MAX_AGE_MS)}).request, true);
  assert.equal(decide({coverage: at(FAST_COVERAGE_MAX_AGE_MS + 1)}).status, 'stale');
  assert.equal(decide({coverage: at(-5_000)}).status, 'stale');
  assert.equal(decide({coverage: coverage({checkedAt: 'not a date'})}).status, 'stale');
  assert.equal(decide({coverage: at(10_000), maxAgeMs: 5_000}).status, 'stale');
  assert.equal(decide({coverage: coverage({bindingId: 'acct-b'})}).status, 'account-changed');
  assert.equal(decide({coverage: coverage({providerId: 'other-route'})}).status, 'account-changed');
  assert.equal(decide({coverage: coverage({bindingId: 'acct-b'})}).request, false);
});

// Spec: MUS-SPEC-03-920C (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920c)
test('a model with a faster tier states standard speed explicitly, a model without one sends nothing', () => {
  assert.equal(serviceTierForTurn(fast, decide({enabled: false})), null);
  assert.equal(serviceTierForTurn(fast, decide({coverage: coverage({credits: {kind: 'none'}})})), null);
  assert.equal(serviceTierForTurn(fast, decide({coverage: undefined})), null);
  assert.equal(serviceTierForTurn(undefined, decide({model: undefined})), undefined);
  assert.equal(serviceTierForTurn(undefined, decide({enabled: false, model: undefined})), undefined);
});

// Spec: MUS-SPEC-03-920D (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920d)
test('the composer wording names the fallback and the higher spend, and never repeats a raw provider error', () => {
  assert.match(decide().reason, /more of your credits/i);
  assert.doesNotMatch(decide({model: {...fast, extraUsage: false}}).reason, /more of your credits/i);
  for (const status of [decide({coverage: undefined}), decide({coverage: coverage({credits: {kind: 'none'}})}), decide({coverage: coverage({bindingId: 'x'})}), decide({coverage: coverage({checkedAt: new Date(NOW - 3_600_000).toISOString()})}), decide({model: undefined})]) {
    assert.match(status.reason, /standard speed/i);
  }
});

// Spec: MUS-SPEC-03-920E (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920e)
test('the catalog gives the Fast tier of a model and ignores other tiers and malformed entries', () => {
  assert.deepEqual(fastTierFromCatalog({service_tiers: [{id: 'priority', name: 'Fast', description: '1.5x speed, increased usage'}]}), {tier: 'priority', label: 'Fast', speed: '1.5x', extraUsage: true});
  assert.deepEqual(fastTierFromCatalog({serviceTiers: [{id: 'priority', name: 'Fast', description: '2x speed'}]}), {tier: 'priority', label: 'Fast', speed: '2x', extraUsage: false});
  assert.equal(fastTierFromCatalog({service_tiers: [{id: 'flex', name: 'Flex', description: 'slower'}]}), undefined);
  assert.equal(fastTierFromCatalog({service_tiers: []}), undefined);
  assert.equal(fastTierFromCatalog({service_tiers: 'priority'}), undefined);
  assert.equal(fastTierFromCatalog({additional_speed_tiers: ['fast']}), undefined);
  assert.equal(fastTierFromCatalog({}), undefined);
  assert.deepEqual(fastTierFromCatalog({service_tiers: [null, 7, {id: 'priority'}]}), {tier: 'priority', label: 'Fast', extraUsage: false});
});
