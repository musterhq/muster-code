/**
 * #1226: a gateway must not quietly answer with another host or model. Requests to OpenRouter turn its fallbacks off, an
 * unavailable model fails with an error that names it, and a reply from a different model leaves a notice in the chat.
 */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openAICompatibleAdapter} from '../src/runtime/adapters/http-chat.ts';
import {ConversationMemory} from '../src/runtime/adapters/shared.ts';
import type {AdapterRunInput} from '../src/runtime/adapters/types.ts';
import {createAgentService} from '../src/runtime/service.ts';
import {createProviderAdapter, type ProviderAdapter, type ProviderInput} from '../src/runtime/provider.ts';

const OPENROUTER = 'https://openrouter.ai/api/v1';
const sse = (events: unknown[]) => new Response(new ReadableStream({start(c) { for (const e of events) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`)); c.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); c.close(); }}), {status: 200, headers: {'content-type': 'text/event-stream'}});
const reply = (text: string, model?: string) => sse([{...(model ? {model} : {}), choices: [{delta: {content: text}}]}, {...(model ? {model} : {}), choices: [{delta: {}, finish_reason: 'stop'}]}]);
function capture(extra: Partial<AdapterRunInput> = {}) {
  const events: Array<[string, Record<string, unknown>]> = [];
  const input: AdapterRunInput = {chat: {id: 'chat', mode: 'agent'} as AdapterRunInput['chat'], cwd: '/work', prompt: 'hello', model: 'openai/gpt-5', permissionMode: 'workspace', signal: new AbortController().signal,
    onThreadReady() {}, onTurnAccepted() {}, onDelta() {}, onReasoning() {}, onEvent: (m, p) => events.push([m, p]), ...extra};
  return {input, events};
}
const directory = async (t: TestContext) => { const dir = await mkdtemp(join(tmpdir(), 'muster-1226-')); t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}).catch(() => {})); return dir; };

// Spec: MUS-SPEC-03-1226A (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1226a)
test('an OpenRouter request asks the gateway not to switch hosts, and other endpoints get no provider field', async () => {
  const bodies: Array<{url: string; body: Record<string, unknown>}> = [];
  const fetcher = async (url: string | URL | Request, init?: RequestInit) => { const body = JSON.parse(String(init?.body)); bodies.push({url: String(url), body}); return body.stream === false ? Response.json({choices: [{message: {content: 'Run the tests'}}]}) : reply('Hi'); };
  const router = openAICompatibleAdapter({endpoint: OPENROUTER, apiKey: () => 'k', label: 'OpenRouter', tools: false, memory: new ConversationMemory(), fetch: fetcher});
  let suggested = '';
  const viaRouter = await router.run(capture({onSuggestion: text => { suggested = text; }}).input);
  assert.equal(viaRouter.status, 'completed');
  for (let i = 0; i < 50 && !suggested; i++) await new Promise(r => setTimeout(r, 10));
  const host = (url: string) => new URL(url).hostname;
  const routed = bodies.filter(b => host(b.url) === 'openrouter.ai');
  assert.equal(routed.length, 2, 'the turn and its follow-up suggestion');
  for (const {body} of routed) assert.deepEqual(body.provider, {allow_fallbacks: false}, 'every OpenRouter request turns host fallback off');
  const other = openAICompatibleAdapter({endpoint: 'https://llm.example/v1', apiKey: () => 'k', label: 'Example', tools: false, memory: new ConversationMemory(), fetch: fetcher});
  await other.run(capture().input);
  const plain = bodies.find(b => host(b.url) === 'llm.example');
  assert.ok(plain && !('provider' in plain.body), 'other servers may reject the field, so it is only sent to OpenRouter');
});

// Spec: MUS-SPEC-03-1226B (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1226b)
test('when the chosen model is unavailable the error names it and says nothing else answered', async () => {
  const adapter = openAICompatibleAdapter({endpoint: OPENROUTER, apiKey: () => 'k', label: 'OpenRouter', tools: false, memory: new ConversationMemory(),
    fetch: async () => Response.json({error: {message: 'No endpoints found for openai/gpt-5.', code: 404}}, {status: 404})});
  const result = await adapter.run(capture().input);
  assert.equal(result.status, 'failed');
  assert.equal(result.dispatchState, 'not-dispatched');
  assert.match(result.errorMessage ?? '', /^openai\/gpt-5 isn’t available on OpenRouter right now, and Muster didn’t switch to another model\./);
  assert.match(result.errorMessage ?? '', /OpenRouter returned HTTP 404: No endpoints found for openai\/gpt-5\./, 'the gateway’s own reason is kept');
  assert.match(result.errorMessage ?? '', /Pick another model, or try again later\.$/);
  // Through the provider: a model that is not there is never resent automatically, so the person sees this error at once.
  let requests = 0;
  const route = {info: {id: 'env-openrouter', name: 'OpenRouter', available: true, bindingId: 'b1', identityMasked: 'x', models: [{id: 'openai/gpt-5', name: 'GPT-5'}]}, command: '', env: {}, sessionsRoot: '',
    adapter: openAICompatibleAdapter({endpoint: OPENROUTER, apiKey: () => 'k', label: 'OpenRouter', tools: false, memory: new ConversationMemory(), fetch: async () => { requests++; return Response.json({error: {message: 'No endpoints found for openai/gpt-5.'}}, {status: 404}); }})};
  const provider = createProviderAdapter({instances: () => [route]});
  try {
    const failed = await provider.run({chat: {id: 'c', mode: 'agent', providerId: 'env-openrouter', model: 'openai/gpt-5'} as ProviderInput['chat'], cwd: '/work', prompt: 'p', onDelta() {}, onReasoning() {}, onEvent() {}, onTurnAccepted() {}, async onRequest() { return undefined; }});
    assert.equal(failed.recovery?.retryable, false, 'not retried five times before the person hears why');
    assert.match(failed.recovery?.reason ?? '', /openai\/gpt-5 isn’t available on OpenRouter/);
    assert.equal(requests, 1);
  } finally { provider.dispose(); }
});

// Spec: MUS-SPEC-03-1226C (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1226c)
test('a reply from a different model leaves a notice naming both models', async t => {
  // The adapter: a reply from another model is reported once a turn; a dated version of the same model is not a switch.
  let answering = 'anthropic/claude-sonnet-4';
  const adapter = openAICompatibleAdapter({endpoint: OPENROUTER, apiKey: () => 'k', label: 'OpenRouter', tools: false, memory: new ConversationMemory(), fetch: async () => reply('Hi', answering)});
  const switched = capture();
  assert.equal((await adapter.run(switched.input)).status, 'completed', 'the reply itself still arrives');
  const reported = switched.events.filter(([m]) => m === 'muster/modelSubstituted');
  assert.equal(reported.length, 1, 'reported once, not per chunk');
  assert.deepEqual({requested: reported[0]![1].requested, answered: reported[0]![1].answered, label: reported[0]![1].label}, {requested: 'openai/gpt-5', answered: 'anthropic/claude-sonnet-4', label: 'OpenRouter'});
  answering = 'openai/gpt-5-2025-08-07';
  const dated = capture();
  await adapter.run(dated.input);
  assert.equal(dated.events.filter(([m]) => m === 'muster/modelSubstituted').length, 0, 'a dated version of the chosen model is the same model');
  const auto = capture({model: 'openrouter/auto'});
  await adapter.run(auto.input);
  assert.equal(auto.events.filter(([m]) => m === 'muster/modelSubstituted').length, 0, 'the router picking a model is what openrouter/auto asks for');

  // The chat: the person sees one notice naming the gateway, the model that answered and the chosen model.
  const dataDir = await directory(t);
  const provider: ProviderAdapter = {
    info: () => [{id: 'env-openrouter', name: 'OpenRouter', available: true, identityMasked: 'fixture', models: [{id: 'openai/gpt-5', name: 'GPT-5'}]}],
    run: async input => { input.onEvent('muster/modelSubstituted', {requested: 'openai/gpt-5', answered: 'anthropic/claude-sonnet-4', label: 'OpenRouter'}); return {status: 'completed', finalMessage: 'Hi', threadId: 'thread-1', turnId: 'turn-1'}; },
    stop: async () => true, dispose() {},
  };
  const service = createAgentService({dataDir, provider, onEvent() {}}); t.after(() => service.dispose());
  const chat = await service.invoke('chat.create', {});
  await service.invoke('chat.send', {id: chat.id, text: 'hello', requestId: 'a'});
  let notices: Array<{text: string}> = [];
  for (let i = 0; i < 500 && !notices.length; i++) { await new Promise(r => setImmediate(r)); notices = (await service.invoke('chat.timeline', {id: chat.id})).items.filter(item => item.kind === 'notice' && item.data?.kind === 'model-substituted'); }
  assert.equal(notices.length, 1);
  assert.equal(notices[0]!.text, 'OpenRouter answered with anthropic/claude-sonnet-4 instead of openai/gpt-5.');
});
