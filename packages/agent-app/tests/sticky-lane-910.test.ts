// #910: a chat keeps the way it runs. On a router gateway a chat's lane (Claude Code, the router's Messages API or the Codex
// client) is chosen when its provider conversation starts and kept for its later turns on that model: a failed or expired
// router probe, or a combo whose routed model changed, never moves it. Only a model the user picks, or a lane the chat can no
// longer use, starts a fresh conversation, and every such notice records why (as data; the text is unchanged).
// These tests drive the real service, domains, provider adapter, router lane and Claude Code adapter with a fake `claude`,
// a fake router (fetch) and a fake Codex client; nothing touches the network.
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm, writeFile, chmod, readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createAgentService} from '../src/runtime/service.ts';
import {createProviderAdapter, type CoreClient, type ProviderResult} from '../src/runtime/provider.ts';
import {createClaudeLane, PROBE_TTL_MS} from '../src/runtime/claude-lane.ts';
import {claudeCodeAdapter} from '../src/runtime/adapters/claude-code.ts';
import {registerChatTokenIssuer} from '../src/runtime/governance/chat-binding.ts';
import {BACKGROUND_MCP} from '../src/runtime/background-agent-tools.ts';
import type {ProviderInstance} from '../src/runtime/provider-instances.ts';
import type {Chat, TimelineItem} from '../src/shared/protocol.ts';
import type {AgentService} from '../src/main/service-loader.ts';

const CODE = 'claude-code-cli', MESSAGES = 'anthropic-messages-tools';
/** The text a lane change has always shown; #910 records why in the notice's data and shows nothing new. */
const LANE_TEXT = 'This message runs a different way than the earlier ones (models that need it run over the router’s Messages API), so a fresh conversation started with a summary of the earlier messages. The displayed chat history is retained.';
const EXPIRED = 'unexpected status 409 Conflict: claude/claude-opus-5-5: model — Claude replay state expired or is unavailable. Start a new conversation. (HTTP 409)';
const refused = (): ProviderResult => ({status: 'failed', finalMessage: '', errorMessage: EXPIRED, dispatchState: 'dispatched'});

/** One start of the fake Claude Code: its arguments and the prompt it got. */
interface Launch {argv: string[]; prompt: string}

/** A stand-in for the `claude` CLI: records each start and answers like Claude Code. A goal's first turn reports the goal
 *  done (`update_goal(status="complete")`), so Muster's own goal loop stops after it. */
function fakeClaude(log: string): string {
  return `
const fs = require('node:fs');
const argv = process.argv.slice(2);
const at = flag => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
const session = at('--resume') || at('--session-id');
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  const line = buffer.split('\\n').find(entry => entry.trim());
  if (!line || !buffer.includes('\\n')) return;
  process.stdin.removeAllListeners('data');
  const message = JSON.parse(line).message;
  const prompt = typeof message.content === 'string' ? message.content : message.content.filter(part => part.type === 'text').map(part => part.text).join('\\n');
  const previous = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)}, 'utf8')) : [];
  previous.push({argv, prompt});
  fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(previous));
  const n = previous.length, out = event => process.stdout.write(JSON.stringify(event) + '\\n');
  const text = 'claude code answer ' + n + (prompt.includes('Start working toward the goal') ? '\\nupdate_goal(status="complete")' : '');
  out({type: 'system', subtype: 'init', session_id: session, model: at('--model'), tools: ['Bash'], cwd: process.cwd()});
  out({type: 'assistant', message: {id: 'msg_' + n, type: 'message', role: 'assistant', model: at('--model'), content: [{type: 'text', text}], usage: {input_tokens: 5, output_tokens: 3}}, parent_tool_use_id: null, session_id: session});
  out({type: 'result', subtype: 'success', is_error: false, result: text, session_id: session, usage: {input_tokens: 5, output_tokens: 3}});
  process.exit(0);
});
`;
}

function sse(events: object[]): Response {
  return new Response(events.map(e => `event: ${(e as {type: string}).type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), {headers: {'content-type': 'text/event-stream'}});
}
const probeReply = (model: string) => sse([{type: 'message_start', message: {id: 'p', role: 'assistant', model, content: [], usage: {input_tokens: 1, output_tokens: 1}}}, {type: 'message_stop'}]);
/** A Messages API answer: signed thinking, then one text block. */
const reply = (text: string) => sse([
  {type: 'message_start', message: {id: 'm', role: 'assistant', model: 'claude-opus-5-5', content: [], usage: {input_tokens: 10, output_tokens: 1}}},
  {type: 'content_block_start', index: 0, content_block: {type: 'thinking', thinking: ''}},
  {type: 'content_block_delta', index: 0, delta: {type: 'thinking_delta', thinking: 'ok'}},
  {type: 'content_block_delta', index: 0, delta: {type: 'signature_delta', signature: 'sig-1'}},
  {type: 'content_block_stop', index: 0},
  {type: 'content_block_start', index: 1, content_block: {type: 'text', text: ''}},
  {type: 'content_block_delta', index: 1, delta: {type: 'text_delta', text}},
  {type: 'content_block_stop', index: 1},
  {type: 'message_delta', delta: {stop_reason: 'end_turn'}, usage: {output_tokens: 3}},
  {type: 'message_stop'},
]);

/** Answers one Codex run (n counts every run of the test); undefined gives the default completed answer. */
type CodexScript = (input: Record<string, unknown>, n: number) => ProviderResult | undefined;
interface Harness {
  service: AgentService; codex: Array<Record<string, unknown>>; probes: string[]; messages: unknown[];
  clock: {now: number}; installed: {value: boolean}; backend: Record<string, string>;
  /** How many of the next probes fail (the router cannot be reached); Infinity fails every one. */
  failing: {probes: number};
  script: {codex?: CodexScript};
  launches(): Promise<Launch[]>; chat(model: string, access?: 'read-only' | 'workspace' | 'full'): Promise<Chat>;
  send(chatId: string, text: string): Promise<void>; settled(chatId: string, users: number): Promise<void>;
  items(chatId: string): Promise<TimelineItem[]>; snapshot(chatId: string): Promise<Chat>; resets(chatId: string): Promise<TimelineItem[]>;
}

const LAUNCHER_ENV = ['MUSTER_BROWSER_MCP_LAUNCHER', 'MUSTER_BACKGROUND_MCP_LAUNCHER', 'MUSTER_COMPUTER_MCP_LAUNCHER', 'MUSTER_DEVICE_MCP_LAUNCHER'] as const;

async function harness(t: TestContext): Promise<Harness> {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-sticky-lane-'));
  const launcher = join(dataDir, 'launcher.sh');
  await writeFile(launcher, '#!/bin/sh\nexit 0\n'); await chmod(launcher, 0o700);
  // Every launcher is set or cleared here, so one in the caller's environment does not change the route a turn takes (#866).
  const saved = Object.fromEntries(LAUNCHER_ENV.map(name => [name, process.env[name]]));
  for (const name of LAUNCHER_ENV) delete process.env[name];
  process.env.MUSTER_BROWSER_MCP_LAUNCHER = launcher; process.env.MUSTER_BACKGROUND_MCP_LAUNCHER = launcher;
  const unissue = registerChatTokenIssuer(BACKGROUND_MCP, id => `token-for-${id}`);
  const log = join(dataDir, 'claude-launches.json'), binary = join(dataDir, 'claude.cjs');
  await writeFile(binary, fakeClaude(log));
  // The router: a probe reports the backend behind a model id; a Messages turn gets an answer.
  const backend: Record<string, string> = {executor: 'gpt-5.6-terra', 'intelligent-planner': 'claude-opus-5-5'};
  const probes: string[] = [], messages: unknown[] = [], failing = {probes: 0};
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {model: string; max_tokens: number};
    if (body.max_tokens === 16) {
      probes.push(body.model);
      if (failing.probes > 0) { failing.probes--; throw new TypeError('fetch failed'); }
      const model = backend[body.model];
      return model ? probeReply(model) : new Response('{}', {status: 404});
    }
    messages.push(body);
    return reply(`messages answer ${messages.length}`);
  }) as typeof fetch;
  const codex: Array<Record<string, unknown>> = [], script: Harness['script'] = {};
  const core: CoreClient = {
    CODEX_RUN_LIFECYCLE_VERSION: 1,
    async runCodexAppServer(input) {
      codex.push(input);
      const n = codex.length, threadId = (input.threadId as string | undefined) ?? `codex-thread-${n}`, turnId = `codex-turn-${n}`;
      const scripted = script.codex?.(input, n);
      if (scripted) return {threadId, turnId, ...scripted};
      return {status: 'completed', finalMessage: `codex answer ${n}`, threadId, turnId, dispatchState: 'dispatched'};
    },
    async callCodexConversation() { return {}; }, async interruptActiveCodexTurn() { return true; }, clearCodexAppServerSessions() {},
  };
  const installed = {value: true}, clock = {now: 1_000_000};
  const code = claudeCodeAdapter({binary, env: {...process.env}});
  const lane = createClaudeLane({endpoint: 'https://router.test/v1', headers: async () => ({authorization: 'Bearer test-token'}), label: 'Router', fetch: fetchImpl, now: () => clock.now, claudeCode: () => installed.value ? code : undefined});
  const route: ProviderInstance = {
    info: {id: 'gw', name: 'Gateway', driver: 'codex-app-server', available: true, bindingId: 'gw-binding', identityMasked: 'hidden', codex: {modelProvider: 'gw', kind: 'gateway'},
      models: ['cc/claude-opus-5-5', 'intelligent-planner', 'executor', 'gpt-5.6-terra'].map(id => ({id, name: id}))},
    command: '/unused', env: {}, sessionsRoot: join(dataDir, 'sessions'), claudeLane: lane,
  };
  // A second Codex route, to switch providers.
  const other: ProviderInstance = {
    info: {id: 'other', name: 'Other', driver: 'codex-app-server', available: true, bindingId: 'other-binding', identityMasked: 'hidden', models: [{id: 'other-model', name: 'other-model'}]},
    command: '/unused', env: {}, sessionsRoot: join(dataDir, 'other-sessions'),
  };
  const provider = createProviderAdapter({core, instances: () => [route, other]});
  const service = createAgentService({dataDir, provider, onEvent() {}});
  t.after(async () => {
    unissue();
    await service.dispose(); provider.dispose();
    for (const name of LAUNCHER_ENV) { const value = saved[name]; if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  });
  const items = async (chatId: string) => (await service.invoke('chat.timeline', {id: chatId})).items;
  const snapshot = async (chatId: string) => (await service.invoke('app.snapshot', undefined)).chats.find(entry => entry.id === chatId)!;
  const settled = async (chatId: string, users: number) => {
    for (let i = 0; i < 1500; i++) {
      const chat = await snapshot(chatId);
      if ((await items(chatId)).filter(item => item.kind === 'user').length >= users && chat.status !== 'running' && chat.status !== 'stopping') return;
      await delay(10);
    }
    assert.fail('the turn did not settle');
  };
  return {
    service, codex, probes, messages, clock, installed, backend, failing, script, items, snapshot, settled,
    async launches() { return existsSync(log) ? JSON.parse(await readFile(log, 'utf8')) as Launch[] : []; },
    async resets(chatId) { return (await items(chatId)).filter(item => item.kind === 'notice' && item.data?.kind === 'thread-reset'); },
    async chat(model, access = 'workspace') {
      const created = await service.invoke('chat.create', {});
      await service.invoke('chat.selectProvider', {id: created.id, providerId: 'gw', model});
      await service.invoke('chat.setPermissionMode', {id: created.id, permissionMode: access, acknowledgeFullAccess: true});
      return snapshot(created.id);
    },
    async send(chatId, text) {
      const before = (await items(chatId)).filter(item => item.kind === 'user').length;
      await service.invoke('chat.send', {id: chatId, text, requestId: randomUUID()});
      await settled(chatId, before + 1);
    },
  };
}

const flag = (argv: string[], name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

// Spec: MUS-SPEC-03-910A (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910a)
test('a Claude-lane chat whose probe fails on turn 3 continues the same thread on turn 3, and no reset notice is written', async t => {
  const h = await harness(t);
  const chat = await h.chat('intelligent-planner');
  await h.send(chat.id, 'first question');
  await h.send(chat.id, 'second question');
  // The router's answer about the combo has expired, and the router cannot be reached now.
  h.clock.now += PROBE_TTL_MS + 1; h.failing.probes = Infinity;
  await h.send(chat.id, 'third question');
  const launches = await h.launches();
  assert.equal(launches.length, 3, 'Claude Code ran all three turns');
  const session = flag(launches[0]!.argv, '--session-id');
  assert.ok(session);
  assert.equal(flag(launches[1]!.argv, '--resume'), session);
  assert.equal(flag(launches[2]!.argv, '--resume'), session, 'turn 3 continues the same Claude Code session');
  assert.doesNotMatch(launches[2]!.prompt, /first question/, 'with no summary of the earlier turns');
  assert.equal(h.codex.length, 0, 'the Codex client never ran');
  assert.deepEqual(h.probes, ['intelligent-planner'], 'the chat asked the router once, when it started');
  assert.deepEqual(await h.resets(chat.id), [], 'no reset notice');
  const after = await h.snapshot(chat.id);
  assert.equal(after.status, 'completed', after.error ?? 'the turn did not complete');
  assert.equal(after.providerThreadId, session);
  assert.equal(after.providerThreadDriver, CODE);
});

// Spec: MUS-SPEC-03-910B (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910b)
test('a combo whose routed model changes keeps each chat on the lane it started on; a new chat follows the router', async t => {
  const h = await harness(t);
  const planner = await h.chat('intelligent-planner'), executor = await h.chat('executor');
  await h.send(planner.id, 'plan one');
  await h.send(executor.id, 'run one');
  // The router now sends each combo to the other family, and its earlier answers have expired.
  h.backend['intelligent-planner'] = 'gpt-5.6-terra'; h.backend.executor = 'claude-opus-5-5';
  h.clock.now += PROBE_TTL_MS + 1;
  await h.send(planner.id, 'plan two');
  await h.send(executor.id, 'run two');
  const launches = await h.launches();
  assert.equal(launches.length, 2, 'only the planner chat ran on Claude Code');
  assert.equal(flag(launches[1]!.argv, '--resume'), flag(launches[0]!.argv, '--session-id'), 'the planner chat continues its Claude Code session');
  assert.equal(h.codex.length, 2, 'the executor chat ran both turns on the Codex client');
  assert.equal(h.codex[1]!.threadId, 'codex-thread-1', 'and continued its Codex thread');
  assert.deepEqual(await h.resets(planner.id), []);
  assert.deepEqual(await h.resets(executor.id), []);
  const fresh = await h.chat('intelligent-planner');
  await h.send(fresh.id, 'plan anew');
  assert.equal(h.codex.length, 3, 'a new planner chat runs where the combo goes now');
  assert.equal((await h.launches()).length, 2);
});

// Spec: MUS-SPEC-03-910C (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910c)
test('a Messages API chat stays there when the probe fails and when Claude Code is installed later', async t => {
  const h = await harness(t);
  h.installed.value = false;
  const chat = await h.chat('intelligent-planner', 'full');
  await h.send(chat.id, 'first question');
  h.clock.now += PROBE_TTL_MS + 1; h.failing.probes = Infinity;
  await h.send(chat.id, 'second question');
  h.installed.value = true;
  await h.send(chat.id, 'third question');
  assert.equal(h.messages.length, 3, 'all three turns ran over the Messages API');
  assert.equal((await h.launches()).length, 0, 'Claude Code never started');
  assert.equal(h.codex.length, 0, 'the Codex client never ran');
  assert.deepEqual(await h.resets(chat.id), []);
  const after = await h.snapshot(chat.id);
  assert.equal(after.status, 'completed', after.error ?? 'the turn did not complete');
  assert.equal(after.providerThreadDriver, MESSAGES);
});

// Spec: MUS-SPEC-03-910D (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910d)
test('a new chat asks the router again when its first probe fails, then runs on the lane the answer picks', async t => {
  const h = await harness(t);
  h.failing.probes = 1;
  const chat = await h.chat('intelligent-planner');
  await h.send(chat.id, 'plan the work');
  assert.deepEqual(h.probes, ['intelligent-planner', 'intelligent-planner'], 'one failed probe and one retry');
  assert.equal((await h.launches()).length, 1, 'the turn ran on Claude Code');
  assert.equal(h.codex.length, 0, 'not on the Codex client');
  assert.equal((await h.snapshot(chat.id)).providerThreadDriver, CODE);
});

// Spec: MUS-SPEC-03-910E (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910e)
test('a new chat whose probe and retry both fail uses the lane its model last ran on; a model with none uses the Codex client', async t => {
  const h = await harness(t);
  const first = await h.chat('intelligent-planner');
  await h.send(first.id, 'plan one');
  assert.equal((await h.launches()).length, 1);
  h.clock.now += PROBE_TTL_MS + 1; h.failing.probes = Infinity;
  const second = await h.chat('intelligent-planner');
  await h.send(second.id, 'plan two');
  const launches = await h.launches();
  assert.equal(launches.length, 2, 'the new planner chat ran on Claude Code, where the planner last ran');
  assert.ok(flag(launches[1]!.argv, '--session-id'), 'in a session of its own');
  assert.equal(h.codex.length, 0);
  assert.equal(h.probes.filter(model => model === 'intelligent-planner').length, 3, 'the first chat asked once; the second asked and retried');
  const unknown = await h.chat('executor');
  await h.send(unknown.id, 'run one');
  assert.equal(h.codex.length, 1, 'a model that never ran here goes to the Codex client, as before');
  assert.equal(h.probes.filter(model => model === 'executor').length, 2, 'after one retry');
  assert.equal((await h.launches()).length, 2);
});

// Spec: MUS-SPEC-03-910F (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910f)
test('picking another model moves the chat only when that model runs another way, and the notice records the user’s change', async t => {
  const h = await harness(t);
  const chat = await h.chat('cc/claude-opus-5-5');
  await h.send(chat.id, 'first question');
  await h.service.invoke('chat.selectProvider', {id: chat.id, providerId: 'gw', model: 'intelligent-planner'});
  await h.send(chat.id, 'second question');
  const launches = await h.launches();
  assert.equal(launches.length, 2);
  assert.equal(flag(launches[1]!.argv, '--resume'), flag(launches[0]!.argv, '--session-id'), 'another Claude model continues the Claude Code session');
  assert.equal(flag(launches[1]!.argv, '--model'), 'intelligent-planner');
  assert.deepEqual(await h.resets(chat.id), []);
  await h.service.invoke('chat.selectProvider', {id: chat.id, providerId: 'gw', model: 'gpt-5.6-terra'});
  await h.send(chat.id, 'third question');
  assert.equal(h.codex.length, 1, 'a GPT model runs on the Codex client');
  assert.equal(h.codex[0]!.threadId, undefined, 'in a fresh thread');
  assert.match(String(h.codex[0]!.prompt), /first question/, 'seeded with a summary of the earlier messages');
  const resets = await h.resets(chat.id);
  assert.deepEqual(resets.map(item => item.data?.reason), ['user-model-change']);
  assert.equal(resets[0]!.text, LANE_TEXT, 'the notice text is unchanged');
  // Another provider: the existing notice records the user's change too.
  await h.service.invoke('chat.selectProvider', {id: chat.id, providerId: 'other', model: 'other-model'});
  const switched = (await h.items(chat.id)).filter(item => item.kind === 'notice').at(-1)!;
  assert.equal(switched.text, 'Provider selection changed. The next message starts a fresh provider conversation with a summary of the earlier messages; the displayed history is retained.');
  assert.equal(switched.data?.kind, 'thread-reset');
  assert.equal(switched.data?.reason, 'user-model-change');
});

// Spec: MUS-SPEC-03-910G (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910g)
test('a Claude Code chat whose Claude Code is gone moves to the Codex client, and the notice records the missing engine', async t => {
  const h = await harness(t);
  const chat = await h.chat('cc/claude-opus-5-5');
  await h.send(chat.id, 'first question');
  h.installed.value = false;
  await h.send(chat.id, 'second question');
  assert.equal(h.codex.length, 1, 'the second turn ran on the Codex client');
  assert.equal(h.codex[0]!.threadId, undefined, 'in a fresh thread');
  assert.match(String(h.codex[0]!.prompt), /claude code answer 1/, 'seeded with a summary of the earlier messages');
  const resets = await h.resets(chat.id);
  assert.deepEqual(resets.map(item => item.data?.reason), ['engine-missing']);
  assert.equal(resets[0]!.text, LANE_TEXT, 'the notice text is unchanged');
  assert.equal((await h.snapshot(chat.id)).providerThreadDriver, undefined);
});

// Spec: MUS-SPEC-03-910H (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910h)
test('replay refusals and a lost Codex thread record why the conversation started over', async t => {
  const h = await harness(t);
  const chat = await h.chat('gpt-5.6-terra');
  await h.send(chat.id, 'first question');
  // Turn 2: the router refuses the thread (run 2) and a copy of it continues (run 3).
  h.script.codex = (_input, n) => n === 2 ? refused() : undefined;
  await h.send(chat.id, 'second question');
  assert.equal(h.codex[2]!.forkFromThreadId, 'codex-thread-1');
  // Turn 3: the thread and its copy are refused (runs 4 and 5); a fresh thread with a summary continues (run 6).
  h.script.codex = (_input, n) => n === 4 || n === 5 ? refused() : undefined;
  await h.send(chat.id, 'third question');
  assert.equal(h.codex[5]!.threadId, undefined);
  // Turn 4: the Codex client cannot find the saved thread and starts another, as its core does (naming no reason).
  let seed: string | undefined;
  h.script.codex = (input, n) => {
    if (n !== 7) return undefined;
    seed = (input.onThreadReset as (previousThreadId: string) => string | undefined)(String(input.threadId));
    return {status: 'completed', finalMessage: `codex answer ${n}`, threadId: 'codex-thread-fresh', dispatchState: 'dispatched', threadReset: true};
  };
  await h.send(chat.id, 'fourth question');
  assert.match(seed ?? '', /first question/, 'the fresh thread gets a summary');
  assert.equal((await h.snapshot(chat.id)).providerThreadId, 'codex-thread-fresh');
  assert.deepEqual((await h.resets(chat.id)).map(item => item.data?.reason), ['replay-forked', 'replay-forked', 'replay-expired', 'missing-thread']);
});

// Spec: MUS-SPEC-03-910I (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910i)
test('a goal set on a Claude Code chat runs in that chat’s Claude Code session', async t => {
  const h = await harness(t);
  const chat = await h.chat('cc/claude-opus-5-5');
  await h.send(chat.id, 'first question');
  await h.service.invoke('goals.set', {chatId: chat.id, text: 'Write the release notes.'});
  await h.settled(chat.id, 2);
  const launches = await h.launches();
  assert.equal(launches.length, 2, 'the goal turn ran on Claude Code');
  assert.match(launches[1]!.prompt, /Start working toward the goal/);
  assert.equal(flag(launches[1]!.argv, '--resume'), flag(launches[0]!.argv, '--session-id'), 'in the same session');
  assert.equal(h.codex.length, 0, 'the Codex client never ran');
  assert.deepEqual(await h.resets(chat.id), []);
  assert.equal((await h.service.invoke('goals.get', {chatId: chat.id}))?.status, 'complete', 'Muster’s goal loop saw the goal done');
});

// Spec: MUS-SPEC-03-910J (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-910j)
test('a connector request on a Claude Code chat moves it to the Codex client, records why, and the chat stays there', async t => {
  const h = await harness(t);
  const chat = await h.chat('cc/claude-opus-5-5');
  await h.send(chat.id, 'first question');
  await h.send(chat.id, 'use the github connector to list my open issues');
  assert.equal(h.codex.length, 1, 'connectors run only on the Codex client');
  assert.equal(h.codex[0]!.threadId, undefined, 'in a fresh thread');
  assert.match(String(h.codex[0]!.prompt), /first question/, 'seeded with a summary of the earlier messages');
  const resets = await h.resets(chat.id);
  assert.deepEqual(resets.map(item => item.data?.reason), ['connectors']);
  assert.equal(resets[0]!.text, LANE_TEXT, 'the notice text is unchanged');
  await h.send(chat.id, 'and the closed ones');
  assert.equal(h.codex.length, 2, 'the next turn stays on the Codex client');
  assert.equal(h.codex[1]!.threadId, 'codex-thread-1', 'and continues its thread');
  assert.equal((await h.launches()).length, 1);
  assert.equal((await h.resets(chat.id)).length, 1);
});
