/** #1239: a turn interrupted by an update says so, and when Muster does not continue it by itself the chat stays resumable. */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AgentStore} from '../src/runtime/store.ts';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter, ProviderInput, ProviderResult} from '../src/runtime/provider.ts';
import {RESTART_NATIVE_CONTINUATION, autoResumeTiming} from '../src/runtime/auto-resume.ts';

const MODEL = 'fixture-model';
const info: ProviderAdapter['info'] = () => [{id: 'hybrow', name: 'Hybrow', available: true, identityMasked: 'fixture', models: [{id: MODEL, name: 'Fixture'}]}];
async function directory(t: TestContext) { const path = await mkdtemp(join(tmpdir(), 'muster-1239-update-')); t.after(() => rm(path, {recursive: true, force: true, maxRetries: 5, retryDelay: 200})); return path; }
async function until(check: () => boolean | Promise<boolean>, ms = 8000) { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 5)); } assert.fail('condition not reached'); }
const settle = (ms = 200) => new Promise(resolve => setTimeout(resolve, ms));
function fastTiming(t: TestContext) { const saved = autoResumeTiming.restartDelayMs; autoResumeTiming.restartDelayMs = 0; t.after(() => { autoResumeTiming.restartDelayMs = saved; }); }
/** A provider whose turns wait until released (or until Muster shuts the provider down), on a native thread. */
function holding() {
  const calls: {prompt: string; threadId?: string}[] = [];
  const gates: PromiseWithResolvers<ProviderResult>[] = [];
  const provider: ProviderAdapter = {info, stop: async () => true,
    dispose() { for (const gate of gates) gate.resolve({status: 'failed', finalMessage: '', dispatchState: 'dispatched', threadId: 'thread-u', turnId: 'turn-u', recovery: {kind: 'cancelled', retryable: false, reason: 'Stopped. The provider process for this turn was shut down.'}}); },
    run: async (input: ProviderInput) => {
      calls.push({prompt: input.prompt, ...(input.chat.providerThreadId ? {threadId: input.chat.providerThreadId} : {})});
      const gate = Promise.withResolvers<ProviderResult>(); gates.push(gate);
      input.onThreadReady?.('thread-u');
      input.onTurnAccepted?.({threadId: 'thread-u', turnId: `turn-${calls.length}`, dispatchState: 'dispatched'});
      return gate.promise;
    }};
  return {provider, calls, waiting: () => gates.length > 0, finish: () => gates.at(-1)?.resolve({status: 'completed', finalMessage: 'done', threadId: 'thread-u', turnId: `turn-${calls.length}`})};
}
const chatOf = async (service: ReturnType<typeof createAgentService>, id: string) => (await service.invoke('app.snapshot', undefined)).chats.find(chat => chat.id === id)!;
const notices = (dataDir: string, id: string) => { const store = new AgentStore(dataDir); try { return store.timeline(id).filter(item => item.kind === 'notice').map(item => item.text).join('\n'); } finally { store.close(); } };

// Spec: MUS-SPEC-18-1239C (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1239c)
test('an update that interrupts a turn says the update did it, and the turn continues once at launch as after any quit', async t => {
  fastTiming(t);
  const dataDir = await directory(t);
  const one = holding();
  const service = createAgentService({dataDir, provider: one.provider, onEvent() {}});
  const chat = await service.invoke('chat.create', {});
  await service.invoke('chat.send', {id: chat.id, text: 'migrate the orders table', requestId: 'u1'});
  await until(one.waiting);
  await service.dispose({cause: 'update'});
  const ended = notices(dataDir, chat.id);
  assert.match(ended, /Muster updated while this was working\. It continues when Muster starts again\./);
  assert.doesNotMatch(ended, /Muster quit while/, 'the update is named, not a generic quit');
  const two = holding();
  const again = createAgentService({dataDir, provider: two.provider, onEvent() {}});
  t.after(() => again.dispose());
  await until(() => two.calls.length === 1);
  assert.equal(two.calls[0]!.prompt, RESTART_NATIVE_CONTINUATION, 'the default is unchanged: one continuation on the same thread');
  assert.equal(two.calls[0]!.threadId, 'thread-u');
  assert.equal((await chatOf(again, chat.id)).resumable, undefined, 'nothing to resume by hand while it continues');
});

// Spec: MUS-SPEC-18-1239D (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1239d)
test('with automatic continuation off, a chat interrupted by an update stays resumable, chat.resumeInterrupted continues it once, and a new message clears it', async t => {
  fastTiming(t);
  const dataDir = await directory(t);
  const one = holding();
  const service = createAgentService({dataDir, provider: one.provider, onEvent() {}});
  await service.invoke('settings.set', {key: 'chats.resumeAfterRestart', value: false});
  const resumed = await service.invoke('chat.create', {}), replaced = await service.invoke('chat.create', {});
  await service.invoke('chat.send', {id: resumed.id, text: 'migrate the orders table', requestId: 'r1'});
  await until(one.waiting);
  one.finish();
  await until(async () => (await chatOf(service, resumed.id)).status === 'completed');
  // Interrupt both chats with one update.
  await service.invoke('chat.send', {id: resumed.id, text: 'now run the full suite', requestId: 'r2'});
  await until(() => one.calls.length === 2);
  await service.invoke('chat.send', {id: replaced.id, text: 'write the release notes', requestId: 'p1'});
  await until(() => one.calls.length === 3);
  await service.dispose({cause: 'update'});
  assert.match(notices(dataDir, resumed.id), /Muster updated while this was working\. Send a message to continue\./);

  const two = holding();
  const again = createAgentService({dataDir, provider: two.provider, onEvent() {}});
  t.after(() => again.dispose());
  await settle();
  assert.equal(two.calls.length, 0, 'nothing continues by itself');
  const waiting = await chatOf(again, resumed.id);
  assert.equal(waiting.status, 'interrupted');
  assert.deepEqual(waiting.resumable, {cause: 'update'});
  assert.deepEqual((await chatOf(again, replaced.id)).resumable, {cause: 'update'});

  // Resume continues the same thread once, as the automatic path would.
  await again.invoke('chat.resumeInterrupted', {id: resumed.id});
  await until(() => two.calls.length === 1);
  assert.equal(two.calls[0]!.prompt, RESTART_NATIVE_CONTINUATION);
  assert.equal(two.calls[0]!.threadId, 'thread-u');
  assert.equal((await chatOf(again, resumed.id)).resumable, undefined, 'Resume is offered once');
  await assert.rejects(again.invoke('chat.resumeInterrupted', {id: resumed.id}), /not waiting to resume/);
  two.finish();
  await until(async () => (await chatOf(again, resumed.id)).status === 'completed');

  // A new message is the person's own choice: the offer goes away and nothing else is sent.
  await again.invoke('chat.send', {id: replaced.id, text: 'skip that, summarise instead', requestId: 'p2'});
  await until(() => two.calls.length === 2);
  assert.equal(two.calls[1]!.prompt.includes('summarise instead'), true);
  assert.equal((await chatOf(again, replaced.id)).resumable, undefined);
  await assert.rejects(again.invoke('chat.resumeInterrupted', {id: replaced.id}), /not waiting to resume/);
  two.finish();
});
