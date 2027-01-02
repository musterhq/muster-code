/**
 * Preview round 2: the Usage screen's aggregation (router turns attributed to the model that served them) and Resume
 * after an interrupt (the same provider session continues the same turn; no user message is stored).
 * Everything runs against a scripted provider; no real model is ever called.
 */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter, ProviderInput, ProviderResult} from '../src/runtime/provider.ts';
import {NATIVE_CONTINUATION, STOPPED_CONTINUATION} from '../src/runtime/auto-resume.ts';
import {servedModelOf} from '../src/runtime/model-usage.ts';
import {chatUsageBreakdown, enumerateDays, summarizeUsageGroups, type UsageGroup} from '../src/shared/usage-summary.ts';

async function directory(t: TestContext) { const path = await mkdtemp(join(tmpdir(), 'muster-usage-resume-')); t.after(() => rm(path, {recursive: true, force: true, maxRetries: 5, retryDelay: 200})); return path; }
async function until(check: () => boolean | Promise<boolean>, ms = 8000) { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 10)); } assert.fail('condition not reached'); }
type Service = ReturnType<typeof createAgentService>;
const chatOf = async (service: Service, id: string) => (await service.invoke('app.snapshot', undefined)).chats.find(chat => chat.id === id)!;
const items = async (service: Service, id: string) => (await service.invoke('chat.timeline', {id})).items;

const group = (over: Partial<UsageGroup>): UsageGroup => ({day: '2027-01-02', chatId: 'c1', providerId: 'codex', model: 'gpt-6', turns: 1, turnWeight: 1, requests: 1, input: 1000, cached: 0, cacheWrite: 0, output: 100, reasoning: 0, cost: 0.01, pricedTurns: 1, unpricedTokens: 0, served: false, ...over});

test('usage aggregation: totals, shares, the daily series and top chats; a router turn counts once but bills each served model', () => {
  const groups: UsageGroup[] = [
    group({day: '2027-01-01', chatId: 'a', providerId: 'codex', model: 'gpt-6', turns: 2, turnWeight: 2, input: 4000, cached: 1000, output: 800, reasoning: 200, cost: 0.2}),
    // One router turn served by two models: each model row counts the turn, the totals count it once.
    group({day: '2027-01-02', chatId: 'r', providerId: 'omniroute', model: 'claude-sonnet-5', turns: 1, turnWeight: 0.5, requests: 3, input: 3500, cached: 2000, cacheWrite: 500, output: 600, cost: 0.03, served: true}),
    group({day: '2027-01-02', chatId: 'r', providerId: 'omniroute', model: 'gpt-6-mini', turns: 1, turnWeight: 0.5, requests: 2, input: 1000, output: 200, cost: 0, pricedTurns: 0, unpricedTokens: 1200, served: true}),
    group({day: '2026-12-01', chatId: 'old', input: 99_999}),
  ];
  const summary = summarizeUsageGroups(groups, {days: 7, untilDay: '2027-01-02', titles: new Map([['a', 'Fix parse_price'], ['r', 'Router chat']])});
  assert.deepEqual(enumerateDays('2027-01-02', 3), ['2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(summary.daily.length, 7);
  assert.equal(summary.sinceDay, '2026-12-27');
  assert.equal(summary.figures.tokens, 4800 + 4100 + 1200, 'the group outside the window is left out');
  assert.equal(summary.figures.turns, 3, 'a turn served by two models is one turn');
  assert.equal(summary.figures.cached, 3000);
  assert.equal(summary.figures.cacheWrite, 500);
  assert.equal(summary.figures.reasoning, 200);
  assert.equal(summary.figures.unpricedTokens, 1200);
  assert.ok(Math.abs(summary.figures.costUsd! - 0.23) < 1e-9);
  assert.equal(summary.chats, 2);
  assert.deepEqual(summary.providers.map(row => row.providerId), ['omniroute', 'codex'], 'providers rank by processed tokens');
  assert.equal(summary.providers[0]!.figures.turns, 1);
  assert.deepEqual(summary.models.map(row => `${row.model}:${row.figures.turns}:${row.served}`), ['gpt-6:2:false', 'claude-sonnet-5:1:true', 'gpt-6-mini:1:true']);
  assert.equal(summary.models.some(row => row.model === 'planner'), false);
  assert.equal(summary.models.find(row => row.model === 'gpt-6-mini')!.figures.costUsd, null, 'an unpriced model shows no cost, never $0');
  const day = summary.daily.find(entry => entry.day === '2027-01-02')!;
  assert.equal(day.byProvider.omniroute!.tokens, 5300);
  assert.equal(summary.daily.find(entry => entry.day === '2026-12-31')!.figures.tokens, 0);
  assert.deepEqual(summary.topChats.map(chat => `${chat.title}:${chat.models.join('+')}`), ['Router chat:claude-sonnet-5+gpt-6-mini', 'Fix parse_price:gpt-6']);

  const running = [{providerId: 'omniroute', model: 'claude-sonnet-5', figures: {input: 10, cached: 0, cacheWrite: 0, output: 5, reasoning: 0, tokens: 15, costUsd: null, unpricedTokens: 15, turns: 1, requests: 1}, served: true}];
  const chat = chatUsageBreakdown('r', groups, running);
  assert.deepEqual(chat.rows.map(row => `${row.model}:${row.figures.turns}:${row.figures.tokens}`), ['claude-sonnet-5:2:4115', 'gpt-6-mini:1:1200']);
  assert.equal(chat.figures.turns, 2, 'the finished turn plus the running one');
  assert.equal(chat.running, true);
});

test('the served model is read from a usage report or a reroute, never invented', () => {
  assert.equal(servedModelOf('thread/tokenUsage/updated', {tokenUsage: {last: {inputTokens: 1}, model: 'claude-sonnet-5'}}), 'claude-sonnet-5');
  assert.equal(servedModelOf('thread/tokenUsage/updated', {tokenUsage: {last: {inputTokens: 1, model: 'gpt-6'}}}), 'gpt-6');
  assert.equal(servedModelOf('model/rerouted', {fromModel: 'gpt-6', toModel: 'gpt-6-mini'}), 'gpt-6-mini');
  assert.equal(servedModelOf('thread/tokenUsage/updated', {tokenUsage: {last: {inputTokens: 1}}}), undefined);
  assert.equal(servedModelOf('item/started', {model: 'x'}), undefined);
});

test('a router chat records each request against the model that served it, and the Usage reads show one line per real model', async t => {
  const dataDir = await directory(t);
  const provider: ProviderAdapter = {
    info: () => [{id: 'omniroute', name: 'OmniRoute', available: true, identityMasked: 'fixture', models: [{id: 'planner', name: 'Planner'}, {id: 'gpt-6', name: 'GPT-6'}]}],
    stop: async () => true, dispose() {},
    async run(input: ProviderInput): Promise<ProviderResult> {
      if (input.chat.model === 'planner') {
        // The router's "planner" combo: the first request went to Claude, the next two to a GPT model.
        input.onEvent('thread/tokenUsage/updated', {tokenUsage: {last: {inputTokens: 3000, cachedInputTokens: 2000, outputTokens: 400}, model: 'claude-sonnet-5'}});
        input.onEvent('thread/tokenUsage/updated', {tokenUsage: {last: {inputTokens: 1200, cachedInputTokens: 0, outputTokens: 150}, model: 'gpt-6-mini'}});
        input.onEvent('thread/tokenUsage/updated', {tokenUsage: {last: {inputTokens: 1300, cachedInputTokens: 1000, outputTokens: 50}, model: 'gpt-6-mini'}});
      } else {
        input.onEvent('thread/tokenUsage/updated', {tokenUsage: {last: {inputTokens: 800, cachedInputTokens: 0, outputTokens: 120}}});
      }
      return {status: 'completed', finalMessage: 'done', threadId: `thread-${input.chat.id}`};
    },
  };
  const service = createAgentService({dataDir, provider, onEvent() {}});
  t.after(() => service.dispose());
  const router = await service.invoke('chat.create', {}), plain = await service.invoke('chat.create', {});
  await service.invoke('chat.selectProvider', {id: router.id, providerId: 'omniroute', model: 'planner'});
  await service.invoke('chat.selectProvider', {id: plain.id, providerId: 'omniroute', model: 'gpt-6'});
  await service.invoke('chat.send', {id: router.id, text: 'plan the migration', requestId: 'router-1'});
  await service.invoke('chat.send', {id: plain.id, text: 'rename the column', requestId: 'plain-1'});
  await until(async () => (await service.invoke('models.usage.summary', {days: 7})).figures.turns >= 2);

  const breakdown = await service.invoke('models.usage.chatModels', {chatId: router.id});
  assert.deepEqual(breakdown.rows.map(row => `${row.model}:${row.figures.turns}:${row.figures.input}:${row.figures.output}:${row.served}`), ['claude-sonnet-5:1:3000:400:true', 'gpt-6-mini:1:2500:200:true']);
  assert.equal(breakdown.rows.some(row => row.model === 'planner'), false, 'the alias never appears as a model');
  assert.equal(breakdown.figures.turns, 1);
  assert.equal(breakdown.figures.cached, 3000);
  assert.equal(breakdown.rows.find(row => row.model === 'gpt-6-mini')!.figures.requests, 2);

  const summary = await service.invoke('models.usage.summary', {days: 7});
  assert.equal(summary.figures.turns, 2);
  assert.equal(summary.figures.tokens, 3400 + 2700 + 920);
  assert.deepEqual(summary.models.map(row => row.model).sort(), ['claude-sonnet-5', 'gpt-6', 'gpt-6-mini']);
  assert.equal(summary.topChats[0]!.chatId, router.id);
  assert.deepEqual(summary.topChats[0]!.models, ['claude-sonnet-5', 'gpt-6-mini']);
  // The per-chat billing report (the older table) follows the served model too.
  const report = await service.invoke('models.usage.chat', {chatId: router.id});
  assert.deepEqual(report.rows.map(row => row.model).sort(), ['claude-sonnet-5', 'gpt-6-mini']);
});

/** A provider whose turns wait until stopped or released, on one native thread. */
function holding() {
  const calls: {prompt: string; threadId?: string}[] = [];
  let gate: PromiseWithResolvers<ProviderResult> | undefined;
  const provider: ProviderAdapter = {
    info: () => [{id: 'hybrow', name: 'Hybrow', available: true, identityMasked: 'fixture', models: [{id: 'fixture-model', name: 'Fixture'}]}],
    stop: async () => { gate?.resolve({status: 'failed', finalMessage: '', dispatchState: 'dispatched', threadId: 'thread-r', recovery: {kind: 'cancelled', retryable: false, reason: 'Stopped.'}}); return true; },
    dispose() { gate?.resolve({status: 'failed', finalMessage: '', dispatchState: 'dispatched', threadId: 'thread-r', recovery: {kind: 'cancelled', retryable: false, reason: 'Stopped.'}}); },
    run: async (input: ProviderInput) => {
      calls.push({prompt: input.prompt, ...(input.chat.providerThreadId ? {threadId: input.chat.providerThreadId} : {})});
      gate = Promise.withResolvers<ProviderResult>();
      input.onThreadReady?.('thread-r');
      input.onTurnAccepted?.({threadId: 'thread-r', turnId: `turn-${calls.length}`, dispatchState: 'dispatched'});
      input.onDelta(calls.length === 1 ? 'Migrating the first table' : ', then the second table.');
      return gate.promise;
    }};
  return {provider, calls, finish: () => gate?.resolve({status: 'completed', finalMessage: 'done', threadId: 'thread-r', turnId: `turn-${calls.length}`})};
}

test('Resume after a Stop continues the same provider session and the same turn, and stores no user message', async t => {
  const dataDir = await directory(t);
  const fake = holding();
  const service = createAgentService({dataDir, provider: fake.provider, onEvent() {}});
  t.after(() => service.dispose());
  const chat = await service.invoke('chat.create', {});
  await service.invoke('chat.send', {id: chat.id, text: 'migrate the orders table', requestId: 'first'});
  await until(() => fake.calls.length === 1);
  await service.invoke('chat.stop', {id: chat.id});
  await until(async () => (await chatOf(service, chat.id)).status === 'interrupted');
  const before = await items(service, chat.id);
  const usersBefore = before.filter(item => item.kind === 'user');
  assert.equal(usersBefore.length, 1);
  assert.equal((await chatOf(service, chat.id)).resumable, undefined, 'a Stop is not the quit/update offer: no badge state is added to the chat');

  await service.invoke('chat.resume', {id: chat.id});
  await until(() => fake.calls.length === 2);
  assert.equal(fake.calls[1]!.threadId, 'thread-r', 'the same provider session continues');
  assert.equal(fake.calls[1]!.prompt, NATIVE_CONTINUATION, 'a hidden continuation, not a message the person typed');
  const during = await items(service, chat.id);
  const users = during.filter(item => item.kind === 'user');
  assert.equal(users.length, 1, 'no user message is stored');
  assert.equal(users[0]!.text, 'migrate the orders table');
  assert.equal(users[0]!.data?.resumes, 1);
  assert.equal(during.some(item => item.kind === 'user' && item.text === NATIVE_CONTINUATION), false);
  assert.equal((await chatOf(service, chat.id)).title.includes('Continue'), false, 'the continuation never names the chat');
  // The continued work lands after the stopped turn's own message, as the same turn's work.
  const lastUser = during.findLastIndex(item => item.kind === 'user');
  assert.ok(during.slice(lastUser + 1).some(item => item.kind === 'assistant'));
  fake.finish();
  await until(async () => (await chatOf(service, chat.id)).status === 'completed');
  await assert.rejects(service.invoke('chat.resume', {id: chat.id}), /no interrupted turn/);
  assert.equal((await items(service, chat.id)).filter(item => item.kind === 'user').length, 1);
});

test('Resume on a route without a native session tells the model it was stopped; it refuses while the chat works', async t => {
  const dataDir = await directory(t);
  const calls: string[] = [];
  let gate: PromiseWithResolvers<ProviderResult> | undefined;
  const provider: ProviderAdapter = {
    info: () => [{id: 'hybrow', name: 'Hybrow', available: true, identityMasked: 'fixture', models: [{id: 'fixture-model', name: 'Fixture'}]}],
    stop: async () => { gate?.resolve({status: 'failed', finalMessage: '', dispatchState: 'dispatched', recovery: {kind: 'cancelled', retryable: false, reason: 'Stopped.'}}); return true; },
    dispose() { gate?.resolve({status: 'completed', finalMessage: ''}); },
    run: async (input: ProviderInput) => { calls.push(input.prompt); gate = Promise.withResolvers<ProviderResult>(); return gate.promise; },
  };
  const service = createAgentService({dataDir, provider, onEvent() {}});
  t.after(() => service.dispose());
  const chat = await service.invoke('chat.create', {});
  await service.invoke('chat.send', {id: chat.id, text: 'write the report', requestId: 'w1'});
  await until(() => calls.length === 1);
  await assert.rejects(service.invoke('chat.resume', {id: chat.id}), /already working/);
  await service.invoke('chat.stop', {id: chat.id});
  await until(async () => (await chatOf(service, chat.id)).status === 'interrupted');
  await service.invoke('chat.resume', {id: chat.id});
  await until(() => calls.length === 2);
  assert.equal(calls[1], STOPPED_CONTINUATION);
  assert.equal((await items(service, chat.id)).filter(item => item.kind === 'user').length, 1);
});

// The router's Messages lane: each streamed reply names the model that served it in `message_start.message.model`.
function routerReply(model: string, usage: {fresh: number; read: number; output: number}, tool?: string): Response {
  const events: object[] = [{type: 'message_start', message: {id: 'msg', model, role: 'assistant', content: [], usage: {input_tokens: usage.fresh, cache_read_input_tokens: usage.read, cache_creation_input_tokens: 0, output_tokens: 1}}}];
  if (tool) events.push({type: 'content_block_start', index: 0, content_block: {type: 'tool_use', id: tool, name: 'list_directory', input: {}}}, {type: 'content_block_delta', index: 0, delta: {type: 'input_json_delta', partial_json: '{}'}});
  else events.push({type: 'content_block_start', index: 0, content_block: {type: 'text', text: ''}}, {type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text: 'Done.'}});
  events.push({type: 'content_block_stop', index: 0}, {type: 'message_delta', delta: {stop_reason: tool ? 'tool_use' : 'end_turn'}, usage: {output_tokens: usage.output}}, {type: 'message_stop'});
  return new Response(events.map(e => `event: ${(e as {type: string}).type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), {headers: {'content-type': 'text/event-stream'}});
}

test('the router Messages lane names the served model per request, and the ledger splits the turn by it', async t => {
  const {claudeMessagesAdapter, ClaudeConversationMemory} = await import('../src/runtime/adapters/claude-messages.ts');
  const {attachTurnLedger, TurnLedger} = await import('../src/runtime/turn-ledger.ts');
  const {DatabaseSync} = await import('node:sqlite');
  const {writeFile} = await import('node:fs/promises');
  const cwd = await directory(t);
  await writeFile(join(cwd, 'notes.txt'), 'hello');
  const answers = [() => routerReply('claude-opus-5', {fresh: 1000, read: 0, output: 40}, 'toolu_1'), () => routerReply('claude-haiku-5', {fresh: 200, read: 900, output: 15})];
  let requests = 0;
  const adapter = claudeMessagesAdapter({endpoint: 'https://router.test/v1', headers: async () => ({authorization: 'Bearer test-token'}), label: 'Router', fetch: (async () => answers[requests++]!()) as typeof fetch, memory: new ClaudeConversationMemory()});
  const events: Array<[string, Record<string, unknown>]> = [];
  const result = await adapter.run({chat: {id: 'chat', mode: 'agent'} as never, cwd, prompt: 'look around', model: 'planner', permissionMode: 'read-only', signal: new AbortController().signal,
    onThreadReady() {}, onTurnAccepted() {}, onDelta() {}, onReasoning() {}, onEvent: (method: string, params: unknown) => events.push([method, params as Record<string, unknown>])});
  assert.equal(result.status, 'completed');
  assert.deepEqual(events.filter(([method]) => method === 'thread/tokenUsage/updated').map(([method, params]) => servedModelOf(method, params)), ['claude-opus-5', 'claude-haiku-5']);

  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const hooks = {start: [] as ((run: unknown) => void)[], event: [] as ((event: unknown) => void)[], settle: [] as ((run: unknown) => Promise<void> | void)[]};
  const ctx = {dataDir: cwd, db: () => db, emit() {}, hooks: {onRunStarted: (fn: (run: unknown) => void) => { hooks.start.push(fn); return () => {}; }, onProviderEvent: (fn: (event: unknown) => void) => { hooks.event.push(fn); return () => {}; }, onRunSettled: (fn: (run: unknown) => void) => { hooks.settle.push(fn); return () => {}; }}} as never;
  const ledger = new TurnLedger(db); t.after(attachTurnLedger(ctx, () => ledger));
  const chat = {id: 'chat', providerId: 'omniroute', model: 'planner', title: 'Router chat'};
  for (const fn of hooks.start) fn({runId: 'run-1', chat, cwd: undefined});
  for (const [method, params] of events) for (const fn of hooks.event) fn({chat, method, params});
  for (const fn of hooks.settle) await fn({runId: 'run-1', chat, status: 'completed'});
  const entry = ledger.list()[0]!;
  assert.equal(entry.model, 'planner', 'the alias the chat picked stays on the entry');
  assert.deepEqual(entry.servedModels?.map(row => `${row.model}:${row.tokens.input}:${row.tokens.output}:${row.requests}`), ['claude-opus-5:1000:40:1', 'claude-haiku-5:1100:15:1']);
  assert.deepEqual(entry.tokens, {input: 2100, cached: 900, output: 55, reasoning: 0}, 'the turn total is unchanged');
  const {readUsageGroups} = await import('../src/runtime/usage-groups.ts');
  const {groups} = readUsageGroups(db, {chatId: 'chat'});
  assert.deepEqual(groups.map(row => `${row.model}:${row.turns}:${row.turnWeight}:${row.served}`).sort(), ['claude-haiku-5:1:0.5:true', 'claude-opus-5:1:0.5:true']);
});

test('a served model is priced as the catalog model it is a snapshot of, never as a sibling', async () => {
  const {servedCatalogModel} = await import('../src/shared/model-catalog.ts');
  const models = [{id: 'claude-sonnet-5-5'}, {id: 'gpt-6'}, {id: 'openai/gpt-6-codex'}];
  assert.equal(servedCatalogModel(models, 'claude-sonnet-5-5-20261001')?.id, 'claude-sonnet-5-5');
  assert.equal(servedCatalogModel(models, 'openai/gpt-6')?.id, 'gpt-6', 'a router vendor prefix');
  assert.equal(servedCatalogModel(models, 'gpt-6-codex')?.id, 'openai/gpt-6-codex');
  assert.equal(servedCatalogModel(models, 'gpt-6-mini'), undefined, 'a sibling model is not priced as its family');
  assert.equal(servedCatalogModel(models, 'gpt-6-latest')?.id, 'gpt-6');
});
