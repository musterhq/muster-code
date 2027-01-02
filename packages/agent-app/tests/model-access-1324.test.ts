/** #1324: a 403 "model not allowed" is its own error kind (model access), is never retried, and never asks to sign in. */
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import {authFailureStatus, classifyProviderFailure, modelAccessDenied, providerErrorParts} from '../src/runtime/provider-run-lifecycle.ts';
import {withAdmissionRetry} from '../src/runtime/admission-retry.ts';
import {createProviderAdapter, type CoreClient, type ProviderInput, type ProviderResult} from '../src/runtime/provider.ts';
import {anthropicAdapter, openAICompatibleAdapter} from '../src/runtime/adapters/http-chat.ts';
import {MODEL_ACCESS_MESSAGE} from '../src/shared/model-access.ts';

const provider = {id: 'router', name: 'Router'};
const failed = (errorMessage: string, statusCode?: number) => classifyProviderFailure({status: 'failed', dispatchState: 'not-dispatched', errorMessage, ...(statusCode ? {failure: {statusCode}} : {})},
  {activity: false, terminal: true, cancelled: false, provider, model: 'gpt-5.6-terra'});

/** The shapes each lane reports a refused model in. */
const REFUSED = {
  // OpenAI-compatible routers and HTTP lanes: `responseError` turns the body into "<label> returned HTTP 403: <message>".
  router: ['Router returned HTTP 403: model not allowed', 403],
  litellmStyle: ['Router returned HTTP 403: key not allowed to access model. This key can only access models=[gpt-4o-mini]', 403],
  openai: ['Router returned HTTP 403: Project `proj_abc` does not have access to model `gpt-5.6-terra`', 403],
  // Anthropic Messages (the Claude lane): a 403 permission_error names "the specified resource".
  anthropic: ['Router returned HTTP 403: Your API key does not have permission to use the specified resource.', 403],
  // The app-server coding client, in its final turn error text, without a status code.
  appServerText: ['unexpected status 403 Forbidden: {"error":{"message":"model_not_allowed","type":"permission_error"}}', undefined],
  // A CLI lane printing the provider's answer.
  cli: ['API Error: 403 {"type":"error","error":{"type":"forbidden","message":"You are not allowed to use the model claude-fable-5"}}', undefined],
} as const;

// Spec: MUS-SPEC-03-1324A (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1324a)
test('a 403 model-not-allowed is model access in every lane’s shape; 401, expired tokens, 429 and 5xx keep their paths', () => {
  for (const [lane, [message, status]] of Object.entries(REFUSED)) {
    assert.equal(modelAccessDenied(status, message), true, lane);
    const recovery = failed(message, status);
    assert.equal(recovery?.kind, 'failed', lane); assert.equal(recovery?.retryable, false, lane);
    assert.deepEqual(recovery?.modelAccess, {providerId: 'router', model: 'gpt-5.6-terra'}, lane);
    assert.equal(recovery?.auth, undefined, `${lane}: never a sign-in problem`);
    assert.ok(recovery?.reason.startsWith(MODEL_ACCESS_MESSAGE), lane);
  }
  // An app-server `error` notification: the status sits in codexErrorInfo and the provider's words in additionalDetails.
  const appServerEvent = providerErrorParts({message: 'Reconnecting... 1/5', codexErrorInfo: {responseStreamConnectionFailed: {httpStatusCode: 403}}, additionalDetails: 'unexpected status 403 Forbidden: model not allowed'});
  assert.equal(appServerEvent.statusCode, 403); assert.equal(modelAccessDenied(appServerEvent.statusCode, appServerEvent.text), true);

  // Real sign-in failures keep today's path.
  for (const [message, status] of [
    ['Router returned HTTP 401: Authentication required', 401],
    ['unexpected status 401 Unauthorized: {"error":"bad token"}', undefined],
    ['Router returned HTTP 401: Your access token has expired for model gpt-5.6-terra', 401],
    ['Router returned HTTP 403: This token was revoked', 403],
    ['unexpected status 403 Forbidden', undefined],
  ] as const) {
    assert.equal(modelAccessDenied(status, message), false, message);
    const recovery = failed(message, status);
    assert.equal(recovery?.modelAccess, undefined, message);
    assert.ok(recovery?.auth, `${message}: still the sign-in path`);
    assert.equal(recovery?.auth?.status, authFailureStatus(status, message));
  }
  // 429, 5xx and a missing model are not model access: their own (retried or #1226) paths are unchanged.
  for (const [message, status] of [['Rate limited by Router (429): model not allowed to burst', 429], ['Router returned HTTP 503: model not allowed right now', 503], ['Router returned HTTP 500', 500], ['The model `x` does not exist or you do not have access to it.', 404]] as const) {
    assert.equal(modelAccessDenied(status, message), false, message);
    assert.equal(failed(message, status)?.modelAccess, undefined, message);
  }
  assert.equal(failed('Router returned HTTP 429: too many requests', 429)?.kind, 'admission-rejected');
  assert.equal(failed('Router returned HTTP 503: busy', 503)?.retryable, true);
});

const input = (extra: Partial<ProviderInput['chat']> = {}): ProviderInput => ({chat: {id: 'c', mode: 'ask', providerId: 'router', model: 'gpt-5.6-terra', ...extra} as ProviderInput['chat'], cwd: tmpdir(), prompt: 'hi', onDelta() {}, onReasoning() {}, onEvent() {}, async onRequest() { return undefined; }});

// Spec: MUS-SPEC-03-1324B (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1324b)
test('an HTTP route that answers 403 model-not-allowed gets exactly one request and the model-access recovery', async () => {
  for (const [make, body] of [
    [openAICompatibleAdapter, {error: {message: 'model not allowed', type: 'permission_error'}}],
    [anthropicAdapter, {type: 'error', error: {type: 'permission_error', message: 'Your API key does not have permission to use the specified resource.'}}],
  ] as const) {
    let requests = 0;
    const fetch = async () => { requests++; return new Response(JSON.stringify(body), {status: 403, headers: {'content-type': 'application/json'}}); };
    const adapter = make({endpoint: 'https://router.invalid/v1', label: 'Router', apiKey: () => 'sk-test-0000000000', tools: false, fetch} as never);
    const routes = createProviderAdapter({instances: () => [{info: {id: 'router', name: 'Router', available: true, identityMasked: 'x', models: [{id: 'gpt-5.6-terra', name: 'Terra'}]}, command: '', env: {}, sessionsRoot: '', adapter}] as never});
    let waits = 0;
    const retried = await withAdmissionRetry(() => routes.run(input()), {signal: new AbortController().signal, onWait: () => { waits++; }});
    assert.equal(requests, 1, `${make.name}: one request, no retry`); assert.equal(waits, 0); assert.equal(retried.retries, 0);
    const result = retried.result;
    assert.equal(result.status, 'failed');
    assert.equal(result.recovery?.retryable, false);
    assert.deepEqual(result.recovery?.modelAccess, {providerId: 'router', model: 'gpt-5.6-terra'});
    assert.equal(result.recovery?.auth, undefined);
    assert.doesNotMatch(JSON.stringify(result), /sk-test/);
    routes.dispose();
  }
});

function appServerCore() {
  let args!: Record<string, unknown>, finish!: (result: ProviderResult) => void, runs = 0, closed = 0;
  const core: CoreClient = {
    CODEX_RUN_LIFECYCLE_VERSION: 1,
    runCodexAppServer(options) { runs++; args = options; return new Promise(resolve => { finish = resolve; }); },
    async callCodexConversation() { return {}; },
    async interruptActiveCodexTurn() { return false; },
    clearCodexAppServerSessions() { closed++; },
  };
  return {core, runs: () => runs, closed: () => closed, emit: (method: string, params: Record<string, unknown>) => (args.onEvent as ProviderInput['onEvent'])(method, params), finish: () => finish?.({status: 'completed', finalMessage: 'late'})};
}

// Spec: MUS-SPEC-03-1324C (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1324c)
test('an app-server route whose provider answers 403 model-not-allowed stops at the first error: no reconnect, one request, model access', async () => {
  const fake = appServerCore();
  const routes = createProviderAdapter({core: fake.core, available: () => true, command: '/unused'});
  const events: string[] = [];
  const run = routes.run({...input(), chat: {id: 'c', mode: 'ask', providerId: 'fixture'} as ProviderInput['chat'], onEvent(method) { events.push(method); }});
  try {
    while (!fake.runs()) await new Promise(resolve => setImmediate(resolve));
    fake.emit('error', {willRetry: true, error: {message: 'Reconnecting... 1/2', codexErrorInfo: {responseStreamConnectionFailed: {httpStatusCode: 403}}, additionalDetails: 'unexpected status 403 Forbidden: {"error":{"message":"model not allowed"}}'}});
    const result = await Promise.race([run, new Promise<never>((_, reject) => { setTimeout(() => reject(new Error('the turn kept retrying')), 500).unref(); })]);
    assert.equal(fake.runs(), 1, 'one request to the provider');
    assert.ok(fake.closed() > 0, 'the provider process is stopped before it retries');
    assert.deepEqual(events, [], 'no “Reconnecting…” reaches the chat');
    assert.equal(result.status, 'failed');
    assert.equal(result.recovery?.retryable, false);
    assert.ok(result.recovery?.modelAccess);
    assert.equal(result.recovery?.auth, undefined);
    assert.equal(result.errorMessage, result.recovery?.reason);
    assert.ok(result.recovery?.reason.startsWith(MODEL_ACCESS_MESSAGE));
    // Anything the abandoned process still says is dropped.
    fake.emit('error', {willRetry: true, error: {message: 'Reconnecting... 2/2'}});
    assert.deepEqual(events, []);
  } finally { fake.finish(); routes.dispose(); }
});
