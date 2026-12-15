import assert from 'node:assert/strict';
import {test, beforeEach} from 'node:test';
import {createProviderAdapter, type CoreClient, type ProviderInput, type ProviderResult} from '../src/runtime/provider.ts';
import type {ProviderInstance} from '../src/runtime/provider-instances.ts';
import {forgetFastCoverage} from '../src/runtime/fast-coverage.ts';
import type {FastDecision} from '../src/shared/fast-mode.ts';

// #920: the actual requests a turn makes. A fake core records each `runCodexAppServer` call and each read-only account query;
// nothing reaches a provider, so these tests cost nothing.
const FAST = {tier: 'priority', label: 'Fast', speed: '1.5x', extraUsage: true};
const route = (bindingId: string, over: Partial<ProviderInstance['info']['models'][number]> = {}): ProviderInstance => ({
  info: {id: 'codex', name: 'Codex', available: true, identityMasked: 'me', bindingId, models: [{id: 'fast-model', name: 'Fast model', fast: FAST, ...over}, {id: 'plain-model', name: 'Plain model'}]} as ProviderInstance['info'],
  command: '/bin/codex', env: {CODEX_HOME: `/homes/${bindingId}`}, sessionsRoot: '',
});
const chatgpt = {account: {type: 'chatgpt', email: null, planType: 'prolite'}, requiresOpenaiAuth: false};
const limits = (credits: unknown, over: Record<string, unknown> = {}) => ({accountId: 'id', rateLimits: {primary: {usedPercent: 100}, credits, spendControlReached: false, ...over}});
const funded = limits({hasCredits: true, unlimited: false, balance: '8'});
const empty = limits({hasCredits: false, unlimited: false, balance: '0'});

function setup(accounts: Record<string, {account?: unknown; limits?: unknown; fail?: boolean}>, current: {binding: string; model?: Partial<ProviderInstance['info']['models'][number]>}, outcome?: (turn: number) => ProviderResult) {
  const runs: Record<string, unknown>[] = [];
  const queries: Array<{method: string; home?: string}> = [];
  const events: Array<(method: string, params: Record<string, unknown>) => void> = [];
  const core: CoreClient = {
    CODEX_RUN_LIFECYCLE_VERSION: 1,
    async runCodexAppServer(args) { runs.push(args); events.push(args.onEvent as never); return outcome?.(runs.length) ?? {status: 'completed', finalMessage: 'done', dispatchState: 'dispatched', threadId: 'th', turnId: `tu${runs.length}`} as ProviderResult; },
    async callCodexConversation() { return {}; },
    async interruptActiveCodexTurn() { return false; },
    clearCodexAppServerSessions() {},
    async queryCodexAppServer(method, _params, options) {
      const home = (options.env as Record<string, string>).CODEX_HOME;
      queries.push({method, home});
      const entry = accounts[home.split('/').pop()!];
      if (!entry || entry.fail) throw new Error('read timed out');
      return (method === 'account/read' ? entry.account : entry.limits) as Record<string, unknown>;
    },
  };
  const adapter = createProviderAdapter({core, instances: () => [route(current.binding, current.model)]});
  const decisions: FastDecision[] = [];
  let n = 0;
  const run = async (over: Partial<ProviderInput> & {model?: string} = {}) => {
    const {model = 'fast-model', ...rest} = over;
    decisions.length = 0;
    const result = await adapter.run({chat: {id: `chat-${++n}`, mode: 'agent', providerId: 'codex', model} as ProviderInput['chat'], cwd: '/tmp', prompt: 'hi', reasoningEffort: 'high', onDelta() {}, onReasoning() {}, onEvent() {}, async onRequest() { return undefined; }, onFastDecision: d => decisions.push(d), ...rest});
    return {result, args: runs.at(-1)!, decisions: [...decisions]};
  };
  return {adapter, run, runs, queries, events, current};
}
beforeEach(() => forgetFastCoverage('codex'));

// Spec: MUS-SPEC-03-920M (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920m)
test('Fast on with credits on the selected account asks for the faster tier and changes nothing else', async t => {
  const fast = setup({a: {account: chatgpt, limits: funded}}, {binding: 'a'});
  t.after(() => fast.adapter.dispose());
  const on = await fast.run({fast: true});
  assert.equal(on.args.serviceTier, 'priority');
  assert.deepEqual(on.decisions.map(d => d.status), ['available']);
  assert.match(on.decisions[0]!.reason, /more of your credits/);
  assert.deepEqual(fast.queries, [{method: 'account/read', home: '/homes/a'}, {method: 'account/rateLimits/read', home: '/homes/a'}]);
  const off = await fast.run({});
  // Same model and reasoning with and without Fast: only the tier differs.
  const strip = ({serviceTier: _tier, cacheKey: _key, transportOwner: _owner, signal: _signal, onDelta: _d, onReasoningDelta: _r, onEvent: _e, onRequest: _q, onThreadReady: _t, onTurnAccepted: _a, ...rest}: Record<string, unknown>) => rest;
  assert.deepEqual(strip(on.args), strip(off.args));
  assert.equal(on.args.model, 'fast-model');
  assert.equal(on.args.reasoning, 'high');
});

// Spec: MUS-SPEC-03-920N (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920n)
test('Fast off states standard speed for a model with a faster tier and reads no account', async () => {
  const fast = setup({a: {account: chatgpt, limits: funded}}, {binding: 'a'});
  const off = await fast.run({});
  assert.ok('serviceTier' in off.args && off.args.serviceTier === null);
  assert.deepEqual(fast.queries, [], 'no account read for a turn that did not ask for Fast');
  assert.deepEqual(off.decisions.map(d => d.status), ['off']);
  fast.adapter.dispose();
});

// Spec: MUS-SPEC-03-920O (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920o)
test('a model without a faster tier and a remote run send no tier and read no account', async () => {
  const fast = setup({a: {account: chatgpt, limits: funded}}, {binding: 'a'});
  const plain = await fast.run({fast: true, model: 'plain-model'});
  assert.ok(!('serviceTier' in plain.args), 'a model without a tier never sees the field');
  assert.deepEqual(plain.decisions.map(d => d.status), ['unsupported']);
  const remote = await fast.run({fast: true, remote: {host: 'h', root: '/r', command: 'codex'} as never});
  assert.ok(!('serviceTier' in remote.args));
  assert.match(remote.decisions[0]!.reason, /remote host/);
  assert.deepEqual(fast.queries, []);
  fast.adapter.dispose();
});

// Spec: MUS-SPEC-03-920P (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920p)
test('no credits, a failed read, an API-key account or a blocked spend run at standard speed with the reason', async () => {
  const cases: Array<[string, Parameters<typeof setup>[0], string]> = [
    ['no credits', {a: {account: chatgpt, limits: empty}}, 'insufficient'],
    ['spend blocked', {a: {account: chatgpt, limits: limits({hasCredits: true, unlimited: false, balance: '5'}, {spendControlReached: true})}}, 'insufficient'],
    ['read fails', {a: {fail: true}}, 'unknown'],
    ['api key', {a: {account: {account: {type: 'apiKey'}}, limits: funded}}, 'unsupported'],
    ['credits not reported', {a: {account: chatgpt, limits: limits(null)}}, 'unknown'],
  ];
  for (const [name, accounts, status] of cases) {
    forgetFastCoverage('codex');
    const fast = setup(accounts, {binding: 'a'});
    const run = await fast.run({fast: true});
    assert.equal(run.args.serviceTier, null, name);
    assert.equal(run.decisions[0]?.status, status, name);
    assert.match(run.decisions[0]!.reason, /standard speed/, name);
    fast.adapter.dispose();
  }
});

// Spec: MUS-SPEC-03-920Q (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920q)
test('switching to another account reads that account and never reuses the first one’s credits', async () => {
  const fast = setup({a: {account: chatgpt, limits: funded}, b: {account: chatgpt, limits: empty}}, {binding: 'a'});
  assert.equal((await fast.run({fast: true})).args.serviceTier, 'priority');
  fast.current.binding = 'b';
  const switched = await fast.run({fast: true});
  assert.equal(switched.args.serviceTier, null);
  assert.equal(switched.decisions[0]!.status, 'insufficient');
  assert.deepEqual(fast.queries.filter(q => q.method === 'account/rateLimits/read').map(q => q.home), ['/homes/a', '/homes/b']);
  fast.adapter.dispose();
});

// Spec: MUS-SPEC-03-920R (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920r)
test('credits that run out mid-session stop the next turn from asking, without another read', async () => {
  const fast = setup({a: {account: chatgpt, limits: funded}}, {binding: 'a'});
  assert.equal((await fast.run({fast: true})).args.serviceTier, 'priority');
  const reads = fast.queries.length;
  // The engine reports the balance is gone while the first chat's session is still open.
  fast.events[0]!('account/rateLimits/updated', {rateLimits: {credits: {hasCredits: false, unlimited: false, balance: '0'}}});
  const next = await fast.run({fast: true});
  assert.equal(next.args.serviceTier, null);
  assert.equal(next.decisions[0]!.status, 'insufficient');
  assert.equal(fast.queries.length, reads, 'the recent snapshot was downgraded by the notice, not read again');
  fast.adapter.dispose();
});

// Spec: MUS-SPEC-03-920S (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920s)
test('a turn is dispatched once: a failed Fast turn is not resent at standard speed', async () => {
  const failed = (turn: number): ProviderResult => ({status: 'failed', finalMessage: '', dispatchState: 'dispatched', threadId: 'th', turnId: `tu${turn}`, errorMessage: 'stream closed before response.completed'});
  const fast = setup({a: {account: chatgpt, limits: funded}}, {binding: 'a'}, failed);
  const run = await fast.run({fast: true});
  assert.equal(run.result.status, 'failed');
  assert.equal(fast.runs.length, 1, 'one dispatch, no automatic second attempt at another speed');
  assert.equal(run.args.serviceTier, 'priority');
  // A pre-dispatch refusal is also sent once.
  const refused = setup({a: {account: chatgpt, limits: funded}}, {binding: 'a'}, () => ({status: 'failed', finalMessage: '', dispatchState: 'not-dispatched', errorMessage: 'The provider rejected the request.'}));
  await refused.run({fast: true});
  assert.equal(refused.runs.length, 1);
  fast.adapter.dispose(); refused.adapter.dispose();
});
