/**
 * #906: Take control pauses the agent's run instead of ending it. The real agent service on a scratch data directory with a
 * scripted provider (no model is called); the agent's browser calls go through the real browser bridge wired to the runtime
 * as Muster's main process wires it (computer.lease and computer.park), with no browser behind it. The computer-use side is
 * the real ComputerTools wait and the real lease endpoint with a stand-in helper and a stand-in pause.
 */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import fs from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter, ProviderInput, ProviderResult} from '../src/runtime/provider.ts';
import {BrowserBridge} from '../src/main/agent-tools/browser-bridge.ts';
import {ComputerTools, type LeaseClient} from '../src/main/agent-tools/computer-mcp.ts';
import {createComputerDomain} from '../src/runtime/domains/computer.ts';
import type {DomainContext, TakeoverControl} from '../src/runtime/domains/types.ts';

type Service = ReturnType<typeof createAgentService>;
type Item = {id: string; kind: string; text: string; status?: string; data?: Record<string, any>};
const textOf = (result: {content: Array<{type: string; text?: string}>}) => result.content.filter(row => row.type === 'text').map(row => row.text).join('\n');
async function until<T>(check: () => Promise<T | false | undefined | null> | T | false | undefined | null, label: string, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) { const value = await check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 20)); }
  assert.fail(`timed out waiting for ${label}`);
}
async function dataDir(t: TestContext) { const dir = await mkdtemp(path.join(os.tmpdir(), 'muster-906-pause-')); t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100})); return dir; }

/** The agent: each turn runs `turn` with the chat's browser tools (the real bridge) and then answers. */
function agent(browse: () => BrowserBridge | undefined) {
  const calls: Array<{prompt: string; chatId: string; threadId?: string; browser?: string}> = [];
  const provider: ProviderAdapter = {
    info: () => [{id: 'scripted', name: 'Scripted', available: true, identityMasked: 'configured', models: [{id: 'scripted-model', name: 'Scripted model'}]}],
    stop: async () => true, dispose() {},
    async run(input: ProviderInput): Promise<ProviderResult> {
      const call: (typeof calls)[number] = {prompt: input.prompt, chatId: input.chat.id, ...(input.chat.providerThreadId ? {threadId: input.chat.providerThreadId} : {})};
      calls.push(call);
      input.onTurnAccepted?.({threadId: `thread-${input.chat.id}`, turnId: `turn-${calls.length}`, dispatchState: 'dispatched'});
      const bridge = browse();
      if (bridge) call.browser = textOf(await bridge.call(input.chat.id, 'preview_close', {}) as never);
      return {status: 'completed', finalMessage: /paused this run/.test(call.browser ?? '') ? 'Waiting for you to hand control back.' : 'Finished.', threadId: `thread-${input.chat.id}`, turnId: `turn-${calls.length}`, dispatchState: 'dispatched'};
    },
  };
  return {provider, calls};
}

/** The runtime and the browser bridge main starts for it. */
async function muster(t: TestContext, dir: string) {
  let bridge: BrowserBridge | undefined;
  const {provider, calls} = agent(() => bridge);
  const s = createAgentService({dataDir: dir, provider, onEvent() {}});
  const bridgeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muster-906-bridge-'));
  bridge = new BrowserBridge({dir: bridgeDir, browser: {hasTab: () => false} as never, execPath: '/usr/bin/env', script: '/x/browser-mcp.cjs', emit() {},
    snapshot: () => s.invoke('app.snapshot', undefined) as never, lease: chatId => s.invoke('computer.lease', {chatId}), park: chatId => s.invoke('computer.park', {chatId})});
  let closed = false;
  const close = async () => { if (closed) return; closed = true; bridge!.dispose(); await s.dispose(); fs.rmSync(bridgeDir, {recursive: true, force: true}); };
  t.after(close);
  const timeline = async (chatId: string) => (await s.invoke('chat.timeline', {id: chatId})).items as unknown as Item[];
  const pauseNotice = async (chatId: string) => (await timeline(chatId)).find(item => item.kind === 'notice' && item.data?.kind === 'computer-takeover');
  const control = (chatId: string, owner: 'agent' | 'user') => s.invoke('computer.control', {chatId, owner});
  const chatStatus = async (chatId: string) => (await s.invoke('app.snapshot', undefined)).chats.find(chat => chat.id === chatId)?.status;
  return {s, calls, close, timeline, pauseNotice, control, chatStatus};
}

/** An agent of the person's that works in `chatId` when they press Run now. */
async function routine(s: Service, chatId: string) {
  const made = await s.invoke('automations.create', {name: 'Check the page', prompt: 'Check the page in the browser', timezone: 'UTC', schedule: {kind: 'once', at: '2099-01-01T00:00'}, permissionMode: 'workspace', overlap: 'queue', catchUp: 'none', target: {kind: 'chat', chatId}, ext: {approval: false, activityGate: false}} as never);
  const runs = async () => await s.invoke('automations.runs', {id: made.id}) as unknown as Array<{id: string; status: string; reason?: string}>;
  return {id: made.id, runs};
}

// Spec: MUS-SPEC-14-906Q (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906q)
test('MUS-SPEC-14-906Q: a browser call refused by Take control pauses the run and Hand back carries on the same run', {timeout: 30_000}, async t => {
  const m = await muster(t, await dataDir(t));
  const chat = await m.s.invoke('chat.create', {});
  const agentRun = await routine(m.s, chat.id);
  await m.control(chat.id, 'user');

  const started = await m.s.invoke('automations.runNow', {id: agentRun.id});
  await until(() => m.calls.length === 1 && m.calls[0]!.browser, 'the agent to use the browser');
  assert.match(m.calls[0]!.browser!, /The user has taken control of the browser/);
  assert.match(m.calls[0]!.browser!, /paused this run/, 'the agent is told the run waits, not that it is over');
  assert.match(m.calls[0]!.browser!, /end your turn/i);

  const waiting = await until(async () => { const runs = await agentRun.runs(); return runs[0]?.status === 'awaiting' ? runs[0] : false; }, 'the run to wait for the person');
  assert.equal(waiting.id, started.id);
  assert.match(waiting.reason ?? '', /you have control/i, 'the run says why it waits');
  const notice = await m.pauseNotice(chat.id);
  assert.equal(notice?.status, 'pending', 'the pause stays open in the chat like an approval');
  const left = Date.parse(notice!.data!.expiresAt) - Date.now();
  assert.ok(left > 100 * 60_000 && left <= 121 * 60_000, `the approval window applies (${Math.round(left / 60_000)} minutes left)`);
  assert.deepEqual(await m.s.invoke('computer.lease', {chatId: chat.id}), {owner: 'user'});
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(m.calls.length, 1, 'nothing carries on while the person has control');

  await m.control(chat.id, 'agent');
  await until(() => m.calls.length === 2, 'the run to carry on after Hand back');
  assert.equal(m.calls[1]!.chatId, chat.id);
  assert.equal(m.calls[1]!.threadId, `thread-${chat.id}`, 'it carries on in the same thread');
  assert.match(m.calls[1]!.prompt, /handed control back/);
  assert.match(m.calls[1]!.prompt, /Read the page or app again first/);
  assert.equal(m.calls[1]!.browser, 'No preview is open.', 'the browser works again');
  const finished = await until(async () => { const runs = await agentRun.runs(); return runs[0]?.status === 'completed' ? runs : false; }, 'the run to finish');
  assert.equal(finished.length, 1, 'still one run');
  assert.equal(finished[0]!.id, started.id, 'the same run finished');
  assert.equal((await m.pauseNotice(chat.id))?.status, 'completed');
  assert.equal(m.calls.length, 2);
});

// Spec: MUS-SPEC-14-906R (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906r)
test('MUS-SPEC-14-906R: a restart during a takeover keeps the person in control and the run paused until Hand back', {timeout: 30_000}, async t => {
  const dir = await dataDir(t);
  const first = await muster(t, dir);
  const chat = await first.s.invoke('chat.create', {});
  await first.control(chat.id, 'user');
  await first.s.invoke('chat.send', {id: chat.id, text: 'Check the page in the browser', requestId: '90690690-6906-4906-8906-906906906906'});
  await until(async () => first.calls[0]?.browser && await first.chatStatus(chat.id) === 'completed', 'the paused turn to end');
  assert.match(first.calls[0]!.browser!, /paused this run/);
  const before = await first.pauseNotice(chat.id);
  assert.equal(before?.status, 'pending');
  await first.close();

  const second = await muster(t, dir);
  assert.deepEqual(await second.s.invoke('computer.lease', {chatId: chat.id}), {owner: 'user'}, 'the person still has control after the restart');
  const after = await second.pauseNotice(chat.id);
  assert.equal(after?.id, before!.id);
  assert.equal(after?.status, 'pending', 'the run is still paused');
  assert.equal(after?.data?.expiresAt, before!.data!.expiresAt, 'with the same deadline');
  assert.deepEqual(await second.s.invoke('attention.sweep', {}), {expired: 0});
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(second.calls.length, 0, 'the restart does not carry the run on by itself');

  await second.control(chat.id, 'agent');
  await until(() => second.calls.length === 1, 'the run to carry on after Hand back');
  assert.match(second.calls[0]!.prompt, /handed control back/);
  assert.equal(second.calls[0]!.browser, 'No preview is open.');
  assert.equal((await second.pauseNotice(chat.id))?.status, 'completed');
});

// Spec: MUS-SPEC-14-906S (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906s)
test('MUS-SPEC-14-906S: a takeover that outlasts the wait ends the run with the reason and leaves the person in control', {timeout: 30_000}, async t => {
  const m = await muster(t, await dataDir(t));
  const chat = await m.s.invoke('chat.create', {});
  const agentRun = await routine(m.s, chat.id);
  await m.control(chat.id, 'user');
  await m.s.invoke('automations.runNow', {id: agentRun.id});
  await until(async () => (await agentRun.runs())[0]?.status === 'awaiting', 'the run to wait for the person');

  assert.deepEqual(await m.s.invoke('attention.sweep', {}), {expired: 0}, 'nothing is due yet');
  const realNow = Date.now; Date.now = () => realNow() + 3 * 60 * 60_000;
  try { assert.deepEqual(await m.s.invoke('attention.sweep', {}), {expired: 1}); } finally { Date.now = realNow; }

  const ended = await until(async () => { const runs = await agentRun.runs(); return runs[0]?.status === 'interrupted' ? runs[0] : false; }, 'the run to end');
  assert.match(ended.reason ?? '', /kept control of the agent's computer or browser for \d+ minutes without handing it back/);
  assert.match(ended.reason ?? '', /Nothing more was done/);
  const notice = await m.pauseNotice(chat.id);
  assert.equal(notice?.status, 'expired');
  assert.equal(notice?.text, ended.reason, 'the chat says the same reason');
  assert.deepEqual(await m.s.invoke('computer.lease', {chatId: chat.id}), {owner: 'user'}, 'the person keeps control');

  await m.control(chat.id, 'agent');
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(m.calls.length, 1, 'a Hand back after the run ended starts nothing');
});

// Spec: MUS-SPEC-14-906T (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906t)
test('MUS-SPEC-14-906T: computer use that waited out a Take control pauses the run, and a pause for the person\'s own input does not', {timeout: 30_000}, async t => {
  const dir = await dataDir(t), paused: string[] = [];
  const takeover: TakeoverControl = {pause: async chatId => { paused.push(chatId); return {chatId, itemId: 'item-1', expiresAt: '2099-01-01T00:00:00.000Z'}; }, resume: () => false, paused: () => null};
  const context = {dataDir: dir, emit() {}, hooks: {addRunOptionsContributor: () => () => undefined, takeover: () => takeover}} as unknown as DomainContext;
  const domain = createComputerDomain(context);
  t.after(() => domain.dispose?.());
  const {url, token} = JSON.parse(fs.readFileSync(await domain.leaseEndpoint.ensure(), 'utf8')) as {url: string; token: string};
  const post = async (route: string, body: Record<string, unknown>) => (await fetch(url + route, {method: 'POST', headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'}, body: JSON.stringify(body)})).json();

  assert.deepEqual(await post('park', {chatId: 'chat-906t'}), {paused: false}, 'nothing pauses while the agent has control');
  await domain.handlers['computer.control']!({chatId: 'chat-906t', owner: 'user', reason: 'input'});
  assert.deepEqual(await post('park', {chatId: 'chat-906t'}), {paused: false}, 'a pause for the person\'s own input ends by itself, so the run is not paused');
  await domain.handlers['computer.control']!({chatId: 'chat-906t', owner: 'user'});
  assert.deepEqual(await post('park', {chatId: 'chat-906t'}), {paused: true, expiresAt: '2099-01-01T00:00:00.000Z'});
  assert.deepEqual(paused, ['chat-906t']);

  // The muster_computer server's own wait for Hand back, with the lease client it uses.
  let parks = 0, pauses = true;
  const lease: LeaseClient = {lease: async () => ({owner: 'user'}), control: async () => ({owner: 'user'}), park: async () => { parks++; return {paused: pauses}; }};
  const helper = Object.assign(async () => { throw new Error('nothing reaches the app while the person has control'); }, {generation: () => 0});
  const tools = new ComputerTools(helper, {lease, waitMs: 150, pollMs: 20});
  const held = await tools.call('click', {app: 'Fixture', element: 3});
  assert.ok(held.isError);
  assert.match(textOf(held), /still has control of Fixture\. Nothing was done\. Muster paused this run/);
  assert.match(textOf(held), /end your turn/i);
  assert.equal(parks, 1);
  pauses = false;
  const unpaused = await tools.call('click', {app: 'Fixture', element: 3});
  assert.match(textOf(unpaused), /still has control of Fixture\. Nothing was done\. Read the app again with get_app_state once they hand it back\./, 'without a pause the answer is the one from before');
});
