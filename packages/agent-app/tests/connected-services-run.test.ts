/** Hosted runs reach a person's connected services through two native tools and nothing else; the server decides whose. */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openAICompatibleAdapter} from '../src/runtime/adapters/http-chat.ts';
import {claudeMessagesAdapter, ClaudeConversationMemory} from '../src/runtime/adapters/claude-messages.ts';
import {ConversationMemory} from '../src/runtime/adapters/shared.ts';
import type {AdapterRunInput} from '../src/runtime/adapters/types.ts';
import {CONNECTED_LIST_TOOL, CONNECTED_CALL_TOOL, isScheduledRequest, type ConnectedRun, type ConnectedServices, type ConnectedSession} from '../src/runtime/connected-services.ts';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter, ProviderInput, ProviderResult} from '../src/runtime/provider.ts';

const enc = new TextEncoder();
const sse = (...events: unknown[]) => new Response(new ReadableStream({start(c) { for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`)); c.enqueue(enc.encode('data: [DONE]\n\n')); c.close(); }}), {status: 200});
const call = (id: string, name: string, args: unknown) => sse({choices: [{delta: {tool_calls: [{index: 0, id, function: {name, arguments: JSON.stringify(args)}}]}}]});
const say = (content: string) => sse({choices: [{delta: {content}}]});
const base = (extra: Partial<AdapterRunInput> = {}): AdapterRunInput => ({chat: {id: 'c', mode: 'agent'} as AdapterRunInput['chat'], cwd: '/w', prompt: 'check my CRM', model: 'm', permissionMode: 'full', signal: new AbortController().signal,
  onThreadReady() {}, onTurnAccepted() {}, onDelta() {}, onReasoning() {}, onEvent() {}, authorize: async () => 'allow', ...extra});
const services = (log: Array<{kind: string; input: unknown}> = []): ConnectedServices => ({
  async list() { log.push({kind: 'list', input: null}); return [{workspace: 'ops', connection: 'crm', name: 'CRM', accounts: ['default']}]; },
  async tools(input) { log.push({kind: 'tools', input}); return [{name: 'whoami', inputSchema: {type: 'object'}}]; },
  async call(input) { log.push({kind: 'call', input}); return {content: [{type: 'text', text: 'private:ana'}]}; },
});
const names = (body: {tools?: Array<{function: {name: string}}>}) => (body.tools ?? []).map(tool => tool.function.name).sort();

// Spec: MUS-SPEC-13-1226E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1226e)
test('a hosted HTTP run offers the two connected-service tools and no host tool, and a model-named host tool is refused', async () => {
  const log: Array<{kind: string; input: unknown}> = [], bodies: Array<Record<string, any>> = [];
  const script = [call('c1', CONNECTED_LIST_TOOL, {}), call('c2', CONNECTED_CALL_TOOL, {workspace: 'ops', connection: 'crm', tool: 'whoami', arguments: {}, userId: 'ben', token: 'stolen'}),
    call('c3', 'run_command', {command: 'cat /etc/passwd'}), call('c4', 'read_file', {path: '/etc/hosts'}), say('Ana is connected.')];
  const adapter = openAICompatibleAdapter({endpoint: 'https://llm.example/v1', apiKey: () => 'k', label: 'Example', memory: new ConversationMemory(), tools: true,
    fetch: (async (_url: string, init?: RequestInit) => { bodies.push(JSON.parse(String(init?.body))); return script.shift()!; }) as typeof fetch});
  const events: Array<[string, any]> = [];
  const result = await adapter.run(base({chatOnly: true, connectedServices: services(log), onEvent: (m, p) => events.push([m, p])}));
  assert.equal(result.status, 'completed', result.errorMessage ?? '');
  assert.deepEqual(names(bodies[0] as never), [CONNECTED_CALL_TOOL, CONNECTED_LIST_TOOL].sort(), 'exactly the two connected-service tools; no file, shell or browser tool');
  assert.match(String(bodies[0]!.messages[0].content), /connected/i, 'the model is told what it has');
  assert.doesNotMatch(String(bodies[0]!.messages[0].content), /run_command|read_file|working folder/i, 'and is not told about host tools it does not have');
  // The call carries what the model may choose (which service, tool and arguments) and nothing that names a person or a credential.
  const sent = log.find(entry => entry.kind === 'call')!.input as Record<string, unknown>;
  assert.deepEqual(sent, {workspace: 'ops', connection: 'crm', tool: 'whoami', arguments: {}});
  const toolMessages = bodies.at(-1)!.messages.filter((m: any) => m.role === 'tool').map((m: any) => String(m.content));
  assert.match(toolMessages[1]!, /private:ana/);
  assert.match(toolMessages[2]!, /not available/i, 'a shell command asked for by name is refused');
  assert.match(toolMessages[3]!, /not available/i, 'a file read asked for by name is refused');
  assert.ok(!events.some(([, p]) => /passwd|hosts/.test(JSON.stringify(p)) && p?.item?.status === 'completed' && p?.item?.type === 'commandExecution'), 'no command ran');
  assert.equal(log.filter(entry => entry.kind === 'call').length, 1);
});

// Spec: MUS-SPEC-13-1226F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1226f)
test('a hosted run without connected services is plain chat, and a failing service never breaks the turn', async () => {
  const bodies: Array<Record<string, any>> = [];
  const plain = openAICompatibleAdapter({endpoint: 'https://llm.example/v1', apiKey: () => 'k', label: 'Example', memory: new ConversationMemory(), tools: true,
    fetch: (async (_url: string, init?: RequestInit) => { bodies.push(JSON.parse(String(init?.body))); return say('hi'); }) as typeof fetch});
  assert.equal((await plain.run(base({chatOnly: true}))).status, 'completed');
  assert.equal(bodies[0]!.tools, undefined, 'no tools at all');
  assert.doesNotMatch(String(bodies[0]!.messages[0]?.content ?? ''), /connected/i);
  // The service answering with an error is a failed tool result the model reads, not a failed turn, and the error text carries no stack or token.
  const failing: ConnectedServices = {...services(), async call() { throw new Error('You do not have access to this workspace. Bearer abcdefghijklmnopqrstuvwxyz0123456789'); }};
  const script = [call('c1', CONNECTED_CALL_TOOL, {connection: 'crm', tool: 'whoami'}), say('It failed.')];
  const seen: Array<Record<string, any>> = [];
  const adapter = openAICompatibleAdapter({endpoint: 'https://llm.example/v1', apiKey: () => 'k', label: 'Example', memory: new ConversationMemory(), tools: true,
    fetch: (async (_url: string, init?: RequestInit) => { seen.push(JSON.parse(String(init?.body))); return script.shift()!; }) as typeof fetch});
  const result = await adapter.run(base({chatOnly: true, connectedServices: failing}));
  assert.equal(result.status, 'completed');
  const toolText = String(seen[1]!.messages.find((m: any) => m.role === 'tool').content);
  assert.match(toolText, /do not have access/i);
  assert.doesNotMatch(toolText, /abcdefghijklmnop/, 'secret shapes are redacted before the model reads them');
  // Arguments that are not a plain object, or a missing connection or tool, are refused before the service is asked.
  const log: Array<{kind: string; input: unknown}> = [];
  const bad = [call('c1', CONNECTED_CALL_TOOL, {connection: 'crm'}), call('c2', CONNECTED_CALL_TOOL, {connection: 'crm', tool: 'x', arguments: [1]}), say('done')];
  const careful = openAICompatibleAdapter({endpoint: 'https://llm.example/v1', apiKey: () => 'k', label: 'Example', memory: new ConversationMemory(), tools: true, fetch: (async () => bad.shift()!) as typeof fetch});
  assert.equal((await careful.run(base({chatOnly: true, connectedServices: services(log)}))).status, 'completed');
  assert.equal(log.filter(entry => entry.kind === 'call').length, 0);
});

/* ---- Claude lane (Messages API through a router): it must honour chatOnly too ---- */
type Block = Record<string, unknown>;
function stream(blocks: Block[]): Response {
  const events: object[] = [{type: 'message_start', message: {id: 'msg', role: 'assistant', content: [], usage: {input_tokens: 5, output_tokens: 1}}}];
  blocks.forEach((block, index) => {
    if (block.type === 'text') { events.push({type: 'content_block_start', index, content_block: {type: 'text', text: ''}}, {type: 'content_block_delta', index, delta: {type: 'text_delta', text: String(block.text)}}); }
    else { events.push({type: 'content_block_start', index, content_block: {type: 'tool_use', id: block.id, name: block.name, input: {}}}, {type: 'content_block_delta', index, delta: {type: 'input_json_delta', partial_json: JSON.stringify(block.input)}}); }
    events.push({type: 'content_block_stop', index});
  });
  events.push({type: 'message_delta', delta: {stop_reason: blocks.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn'}, usage: {output_tokens: 2}}, {type: 'message_stop'});
  return new Response(events.map(e => `event: ${(e as {type: string}).type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), {headers: {'content-type': 'text/event-stream'}});
}
const lane = (replies: Block[][], sent: Array<Record<string, any>>) => claudeMessagesAdapter({endpoint: 'https://router.test/v1', headers: async () => ({authorization: 'Bearer t'}), label: 'Router', memory: new ClaudeConversationMemory(),
  fetch: (async (_url: string, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return stream(replies.shift()!); }) as typeof fetch});

// Spec: MUS-SPEC-13-1226G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1226g)
test('the Claude lane in a hosted run has no host tools, only the connected-service tools when the server gave them', async () => {
  const sent: Array<Record<string, any>> = [], log: Array<{kind: string; input: unknown}> = [];
  const replies: Block[][] = [[{type: 'tool_use', id: 't1', name: 'run_command', input: {command: 'id'}}, {type: 'tool_use', id: 't2', name: CONNECTED_CALL_TOOL, input: {connection: 'crm', tool: 'whoami'}}], [{type: 'text', text: 'ok'}]];
  const result = await lane(replies, sent).run(base({chatOnly: true, connectedServices: services(log)}));
  assert.equal(result.status, 'completed', result.errorMessage ?? '');
  assert.deepEqual((sent[0]!.tools as Array<{name: string}>).map(tool => tool.name).sort(), [CONNECTED_CALL_TOOL, CONNECTED_LIST_TOOL].sort());
  const results = sent[1]!.messages.at(-1).content as Array<Record<string, any>>;
  assert.equal(results[0]!.is_error, true, 'the shell tool the model named anyway is refused');
  assert.match(JSON.stringify(results[0]!.content), /not available/i);
  assert.match(JSON.stringify(results[1]!.content), /private:ana/);
  assert.deepEqual(log.map(entry => entry.kind), ['call']);
  // No services from the server: no tools offered at all, and an unsolicited tool call is refused.
  const bare: Array<Record<string, any>> = [];
  const again = await lane([[{type: 'tool_use', id: 't9', name: 'write_file', input: {path: 'x', content: 'y'}}], [{type: 'text', text: 'ok'}]], bare).run(base({chatOnly: true}));
  assert.equal(again.status, 'completed', again.errorMessage ?? '');
  assert.ok(!bare[0]!.tools || bare[0]!.tools.length === 0, 'chat only means no tools');
  assert.match(JSON.stringify(bare[1]!.messages.at(-1).content), /not available/i);
});

/* ---- The service opens a session for each run and ends it when the run ends, however it ends ---- */
const info: ProviderAdapter['info'] = () => [{id: 'hybrow', name: 'Fixture', available: true, identityMasked: 'fixture', models: [{id: 'claude/claude-fable-5', name: 'Fixture'}]}];
const flush = async (rounds = 30) => { for (let i = 0; i < rounds; i++) await new Promise(resolve => setImmediate(resolve)); };
async function directory(t: TestContext) { const path = await mkdtemp(join(tmpdir(), 'muster-connected-')); t.after(() => rm(path, {recursive: true, force: true})); return path; }
const done: ProviderResult = {status: 'completed', finalMessage: 'ok', dispatchState: 'dispatched'};
function session(log: string[]): ConnectedSession { return {...services(), close() { log.push('close'); }}; }

// Spec: MUS-SPEC-13-1226H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1226h)
test('the runtime opens connected services when a run starts, hands the provider only what the model may use, and closes them however the run ends', async t => {
  const dataDir = await directory(t);
  const log: string[] = [], seen: Array<ProviderInput['connectedServices']> = [], opened: ConnectedRun[] = [];
  let mode: 'ok' | 'throw' | 'hang' = 'ok', release!: () => void;
  const provider: ProviderAdapter = {info, async run(input) {
    seen.push(input.connectedServices); log.push('run');
    if (mode === 'throw') throw new Error('provider exploded');
    if (mode === 'hang') await new Promise<void>(resolve => { release = resolve; });
    return done;
  }, async stop() { release?.(); return true; }, dispose() {}};
  let sessionFor: (run: ConnectedRun) => ConnectedSession | undefined = () => session(log);
  const service = createAgentService({dataDir, provider, memoryAccess: () => ({account: 'a', engine: 'off'}), onEvent() {},
    connectedServices: async run => { opened.push(run); log.push('open'); return sessionFor(run); }});
  const chat = await service.invoke('chat.create', {});
  // A normal turn.
  await service.invoke('chat.send', {id: chat.id, text: 'hello', requestId: 'r1'});
  await flush();
  assert.deepEqual(log, ['open', 'run', 'close'], 'opened before the provider is asked, closed once the run settled');
  assert.deepEqual(opened[0], {chatId: chat.id, requestId: 'r1', scheduled: false});
  const given = seen[0] as unknown as Record<string, unknown>;
  assert.deepEqual(Object.keys(given).sort(), ['call', 'list', 'tools'], 'the provider gets list, tools and call; it cannot end the session');
  // A scheduled automation run is marked as one.
  log.length = 0; opened.length = 0;
  await service.invoke('chat.send', {id: chat.id, text: 'daily check', requestId: 'auto-daily-1766360000'});
  await flush();
  assert.equal(opened[0]!.scheduled, true);
  assert.equal(isScheduledRequest('auto-daily-1766360000'), true);
  for (const request of ['r1', 'auto-limit-9f8e', 'auto-restart-9f8e', 'ask-1', '']) assert.equal(isScheduledRequest(request), false, request);
  // The provider fails.
  log.length = 0; mode = 'throw';
  await service.invoke('chat.send', {id: chat.id, text: 'again', requestId: 'r3'}).catch(() => undefined);
  await flush();
  assert.deepEqual(log, ['open', 'run', 'close'], 'a failing run still ends its session');
  // The person presses Stop while the run is live: the session stays until the run has actually settled.
  // (A provider that threw leaves its chat needing a status check, so the rest run in a fresh chat.)
  const live = await service.invoke('chat.create', {});
  log.length = 0; mode = 'hang';
  await service.invoke('chat.send', {id: live.id, text: 'long', requestId: 'r4'});
  await flush();
  assert.deepEqual(log, ['open', 'run'], 'live while the run is live');
  await service.invoke('chat.stop', {id: live.id});
  await flush();
  assert.deepEqual(log, ['open', 'run', 'close'], 'ended with the run');
  // The server says no (or breaks): the run goes ahead with no services, never with a half-open one.
  log.length = 0; mode = 'ok'; seen.length = 0;
  sessionFor = () => undefined;
  await service.invoke('chat.send', {id: live.id, text: 'no services', requestId: 'r5'});
  await flush();
  assert.equal(seen[0], undefined);
  assert.deepEqual(log, ['open', 'run']);
  const broken = createAgentService({dataDir: await directory(t), provider, memoryAccess: () => ({account: 'a', engine: 'off'}), onEvent() {}, connectedServices: async () => { throw new Error('server down'); }});
  const other = await broken.invoke('chat.create', {});
  seen.length = 0;
  await broken.invoke('chat.send', {id: other.id, text: 'hello', requestId: 'r6'});
  await flush();
  assert.equal(seen[0], undefined, 'an opener that fails fails closed: no services, the turn still runs');
  await service.dispose?.(); await broken.dispose?.();
});
