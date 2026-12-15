import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentService} from '../src/runtime/service.ts';
import {NativeUnavailableError} from '../src/runtime/codex-native.ts';
import type {ProviderAdapter, ProviderInput, ProviderResult} from '../src/runtime/provider.ts';
import {fastReport, type FastDecision} from '../src/shared/fast-mode.ts';

// #920: how the app decides whether a message asks for Fast: the Settings default, the chat's own choice, queued messages, the
// reason shown when it is not used, and the account the status is read from. The provider is a fake: nothing is sent to a model.
const FAST = {tier: 'priority', label: 'Fast', speed: '1.5x', extraUsage: true};
const providers = (): ReturnType<ProviderAdapter['info']> => [
  {id: 'codex-a', name: 'Codex A', available: true, identityMasked: 'a', bindingId: 'acct-a', models: [{id: 'fast-model', name: 'Fast model', fast: FAST}, {id: 'plain-model', name: 'Plain model'}]},
  {id: 'codex-b', name: 'Codex B', available: true, identityMasked: 'b', bindingId: 'acct-b', models: [{id: 'fast-model', name: 'Fast model', fast: FAST}]},
];
async function directory(t: TestContext) { const path = await mkdtemp(join(tmpdir(), 'muster-fast-')); t.after(() => rm(path, {recursive: true, force: true})); return path; }
async function until(check: () => boolean | Promise<boolean>, label = 'condition') { for (let i = 0; i < 1500; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 2)); } assert.fail(`${label} not reached`); }

interface Seen { prompt: string; fast: boolean; providerId?: string; model: string }
/** A provider whose chats hold a live app-server thread after their first run, that records what each turn asked for. */
function fakeProvider(options: {decide?: (input: ProviderInput) => FastDecision | undefined; status?: (input: {providerId: string; model: string}) => ReturnType<typeof fastReport> | undefined} = {}) {
  const seen: Seen[] = [], statusReads: Array<{providerId: string; model: string}> = [], native: string[] = [];
  const threads = new Map<string, string>();
  let gate: PromiseWithResolvers<ProviderResult> | undefined, gated = false;
  const provider: ProviderAdapter = {
    info: providers, stop: async () => true, dispose() {},
    async run(input) {
      seen.push({prompt: input.prompt, fast: input.fast === true, ...(input.chat.providerId ? {providerId: input.chat.providerId} : {}), model: input.chat.model});
      threads.set(input.chat.id, 'thread-1'); input.onThreadReady?.('thread-1');
      const decision = options.decide?.(input); if (decision) input.onFastDecision?.(decision);
      if (gated) { gate = Promise.withResolvers(); return gate.promise; }
      return {status: 'completed', finalMessage: 'done', threadId: 'thread-1', turnId: `turn-${seen.length}`};
    },
    async fastStatus(input) { statusReads.push({providerId: input.providerId, model: input.model}); return options.status?.(input); },
    nativeThread: chatId => threads.has(chatId) ? {threadId: 'thread-1', providerId: 'codex-a', bindingId: 'acct-a'} : undefined,
    async nativeCall(chatId, method) { if (!threads.has(chatId)) throw new NativeUnavailableError(); native.push(method); return method === 'thread/queue/add' ? {queuedSubmission: {id: `sub-${native.length}`}} : method === 'thread/queue/list' ? {data: [], nextCursor: null} : {}; },
  };
  return {provider, seen, statusReads, native, gate(on: boolean) { gated = on; }, get open() { return Boolean(gate); }, release() { const current = gate; gate = undefined; current?.resolve({status: 'completed', finalMessage: 'done', threadId: 'thread-1', turnId: 'turn-x'}); }};
}
const start = async (t: TestContext, fake: ReturnType<typeof fakeProvider>) => {
  const service = createAgentService({dataDir: await directory(t), provider: fake.provider, onEvent() {}});
  t.after(() => { fake.gate(false); fake.release(); return service.dispose(); });
  const chat = await service.invoke('chat.create', {});
  await service.invoke('chat.selectProvider', {id: chat.id, providerId: 'codex-a', model: 'fast-model'});
  return {service, id: chat.id};
};
let sequence = 0;
const send = async (service: Awaited<ReturnType<typeof start>>['service'], id: string, text: string, extra: {fast?: boolean} = {}) => {
  await service.invoke('chat.send', {id, text, requestId: `r-${++sequence}`, ...extra});
  await until(async () => (await service.invoke('app.snapshot', undefined)).chats.find(chat => chat.id === id)?.status === 'completed', `${text} settled`);
};
const notices = async (service: Awaited<ReturnType<typeof start>>['service'], id: string) =>
  (await service.invoke('chat.timeline', {id})).items.filter(item => item.kind === 'notice' && item.data?.kind === 'fast-standard');

// Spec: MUS-SPEC-03-920T (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920t)
test('Fast is off until chosen; the Settings default applies until the chat makes its own choice', async t => {
  const fake = fakeProvider(), {service, id} = await start(t, fake);
  assert.equal((await service.invoke('settings.get', {})).values['chats.fastByDefault'], false, 'off by default');
  await send(service, id, 'one');
  await service.invoke('settings.set', {key: 'chats.fastByDefault', value: true});
  await send(service, id, 'two');
  await send(service, id, 'three', {fast: false});
  await send(service, id, 'four');
  await service.invoke('settings.set', {key: 'chats.fastByDefault', value: false});
  await send(service, id, 'five');
  await service.invoke('chat.setFast', {id, fast: true});
  await send(service, id, 'six');
  assert.deepEqual(fake.seen.map(turn => [turn.prompt, turn.fast]), [['one', false], ['two', true], ['three', false], ['four', false], ['five', false], ['six', true]],
    'the default decides only while the chat has no choice; a choice made with a message stays for the next ones');
  const other = await service.invoke('chat.create', {});
  await service.invoke('chat.selectProvider', {id: other.id, providerId: 'codex-a', model: 'fast-model'});
  await send(service, other.id, 'a new chat');
  assert.equal(fake.seen.at(-1)!.fast, false, 'a choice belongs to its chat');
  await assert.rejects(() => service.invoke('chat.setFast', {id, fast: 'yes' as never}), /Invalid Fast choice/);
  await assert.rejects(() => service.invoke('chat.send', {id, text: 'x', requestId: 'bad', fast: 1 as never}), /Invalid Fast choice/);
});

// Spec: MUS-SPEC-03-920U (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920u)
test('a queued message follows the choice in force when it is sent, so turning Fast off stops it for the next one', async t => {
  const fake = fakeProvider(), {service, id} = await start(t, fake);
  await send(service, id, 'warm up');
  fake.gate(true);
  await service.invoke('chat.send', {id, text: 'long task', requestId: 'long', fast: true});
  await until(() => fake.open, 'running');
  await service.invoke('chat.queue.add', {id, text: 'queued while Fast was on', requestId: 'qa'});
  await service.invoke('chat.setFast', {id, fast: false});
  fake.gate(false); fake.release();
  await until(() => fake.seen.length === 3, 'queued message sent');
  assert.deepEqual(fake.seen.slice(1).map(turn => [turn.prompt, turn.fast]), [['long task', true], ['queued while Fast was on', false]], 'the long task asked for Fast; the queued one was sent after it was turned off');
});

// Spec: MUS-SPEC-03-920V (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920v)
test('a message that asked for Fast and ran at standard speed says why once per reason; a used or declined Fast adds no note', async t => {
  let decision: FastDecision | undefined;
  const fake = fakeProvider({decide: () => decision}), {service, id} = await start(t, fake);
  await service.invoke('chat.setFast', {id, fast: true});
  const noCredits: FastDecision = {request: false, status: 'insufficient', reason: 'The account has no credits for Fast. This message uses standard speed.'};
  decision = noCredits; await send(service, id, 'one');
  decision = {...noCredits}; await send(service, id, 'two');
  assert.deepEqual((await notices(service, id)).map(item => item.text), [noCredits.reason], 'the same reason is said once');
  decision = {request: true, status: 'available', reason: 'Fast (1.5x speed) can use more of your credits than standard speed.'}; await send(service, id, 'three');
  decision = noCredits; await send(service, id, 'four');
  assert.equal((await notices(service, id)).length, 2, 'said again after a message that did use Fast');
  decision = {request: false, status: 'off', reason: 'Fast is off. Messages use standard speed.'}; await send(service, id, 'five');
  assert.equal((await notices(service, id)).length, 2, 'Fast off is a choice, not a fallback');
  const status = await service.invoke('chat.fastStatus', {id});
  assert.equal(status.last?.status, 'off', 'the composer can show the newest outcome');
});

// Spec: MUS-SPEC-03-920W (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920w)
test('the Fast status is read for the chat’s current account and model, and says so when it cannot be read', async t => {
  const route = (providerId: string) => ({providerId, bindingId: providerId === 'codex-a' ? 'acct-a' : 'acct-b'});
  const credits = (kind: 'balance' | 'none') => (input: {providerId: string; model: string}) => fastReport({
    model: input.model === 'plain-model' ? undefined : FAST, route: route(input.providerId), now: Date.parse('2026-12-14T10:00:30Z'),
    coverage: {...route(input.providerId), accountType: 'chatgpt', credits: kind === 'balance' ? {kind: 'balance', balance: '8'} : {kind: 'none'}, checkedAt: '2026-12-14T10:00:00Z'}});
  const fake = fakeProvider({status: input => input.providerId === 'codex-a' ? credits('balance')(input) : credits('none')(input)}), {service, id} = await start(t, fake);
  const first = await service.invoke('chat.fastStatus', {id});
  assert.equal(first.supported, true); assert.equal(first.enabled, false); assert.equal(first.decision?.status, 'available'); assert.deepEqual(first.credits, {kind: 'balance', balance: '8'});
  await service.invoke('chat.selectProvider', {id, providerId: 'codex-b', model: 'fast-model'});
  const second = await service.invoke('chat.fastStatus', {id});
  assert.equal(second.decision?.status, 'insufficient', 'the other account has no credits');
  assert.deepEqual(fake.statusReads, [{providerId: 'codex-a', model: 'fast-model'}, {providerId: 'codex-b', model: 'fast-model'}], 'each read names the chat’s own account');
  await service.invoke('chat.selectProvider', {id, providerId: 'codex-a', model: 'plain-model'});
  const plain = await service.invoke('chat.fastStatus', {id});
  assert.equal(plain.supported, false, 'a model without a faster tier shows no Fast control'); assert.equal(plain.tier, undefined);
  const unread = fakeProvider({status: () => undefined}), again = await start(t, unread);
  const missing = await again.service.invoke('chat.fastStatus', {id: again.id});
  assert.equal(missing.supported, false, 'a provider that cannot say is not assumed to cover it');
});

// Spec: MUS-SPEC-03-920X (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920x)
test('once Fast has been asked for, the chat’s queue is sent by Muster, not by the app-server that would keep the tier', async t => {
  const fake = fakeProvider(), {service, id} = await start(t, fake);
  const adds = () => fake.native.filter(method => method === 'thread/queue/add').length;
  await send(service, id, 'warm up');
  fake.gate(true);
  await service.invoke('chat.send', {id, text: 'long task', requestId: 'long'});
  await until(() => fake.open, 'running');
  await service.invoke('chat.queue.add', {id, text: 'plain follow-up', requestId: 'qa'});
  await until(() => adds() === 1, 'a chat that never used Fast mirrors its queue natively');
  await service.invoke('chat.setFast', {id, fast: true});
  await until(() => fake.native.includes('thread/queue/delete'), 'the row is taken back from the app-server');
  await service.invoke('chat.queue.add', {id, text: 'fast follow-up', requestId: 'qb'});
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(adds(), 1, 'the second row is not mirrored');
  fake.gate(false); fake.release();
  await until(() => fake.seen.length === 4, 'queue sent by Muster');
  assert.deepEqual(fake.seen.slice(2).map(turn => [turn.prompt, turn.fast]), [['plain follow-up', true], ['fast follow-up', true]], 'each turn is sent by Muster with the choice in force');
  assert.equal(fake.native.includes('thread/queue/start'), false, 'the app-server was not asked to start a row');
  // Turning Fast off does not hand the queue back: the app-server still holds the last tier, so it would run the row at it.
  await service.invoke('chat.setFast', {id, fast: false});
  fake.gate(true);
  await service.invoke('chat.send', {id, text: 'second long task', requestId: 'long-2'});
  await until(() => fake.open, 'running again');
  await service.invoke('chat.queue.add', {id, text: 'after turning it off', requestId: 'qc'});
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(adds(), 1, 'not mirrored after Fast was turned off');
  fake.gate(false); fake.release();
  await until(() => fake.seen.length === 6, 'last row sent');
  assert.deepEqual(fake.seen.slice(4).map(turn => [turn.prompt, turn.fast]), [['second long task', false], ['after turning it off', false]]);
});
