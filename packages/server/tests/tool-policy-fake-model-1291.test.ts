/**
 * SIMULATED model route (handoff 1222, item 4): the real HTTP model adapters (OpenAI-compatible and Anthropic Messages) talk over loopback
 * HTTP to a scripted fake model; the tool calls the "model" makes go through the real hosted-run session of a real MusterServer, the real
 * tool policy, the real HTTP-free run gateway and out to a fake MCP service. What this proves: the policy decides at the door whatever
 * the model asks for, the model reads the refusal, and nothing refused reaches the service. What it does not prove: how a real model
 * behaves when refused, or that a real provider's streaming matches these two wire shapes beyond what the adapters already parse.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { claudeMessagesAdapter, ClaudeConversationMemory } from '../../agent-app/src/runtime/adapters/claude-messages.ts';
import { openAICompatibleAdapter } from '../../agent-app/src/runtime/adapters/http-chat.ts';
import { ConversationMemory } from '../../agent-app/src/runtime/adapters/shared.ts';
import type { AdapterRunInput } from '../../agent-app/src/runtime/adapters/types.ts';
import { CONNECTED_CALL_TOOL } from '../../agent-app/src/runtime/connected-services.ts';
import { defaultConfig } from '../src/config.ts';
import type { RunRef } from '../src/mcp-hosted/wire.ts';
import { MusterServer } from '../src/server.ts';
import { fakeService } from './fake-mcp-service.ts';
import { fakeModel } from './fakes/fake-model.ts';

const freePort = () => new Promise<number>(ok => { const l = createServer(); l.listen(0, '127.0.0.1', () => { const { port } = l.address() as { port: number }; l.close(() => ok(port)); }); });
const STUB = `
const chats = []; let n = 0;
exports.createAgentService = o => {
  const snapshot = () => ({ folders: [], chats: chats.slice(), version: n, projects: [{ id: 'ops', name: 'Ops', goal: '', folderIds: [] }] });
  return { async invoke(c, input) {
    if (c === 'app.snapshot') return snapshot();
    if (c === 'chat.create') { const chat = { id: 'chat-' + (++n), title: 'Agent', pinned: false, archived: false, draft: '', status: 'idle', updatedAt: '', model: '', mode: 'agent', ...(input && input.assistantName ? { assistant: true } : {}) }; chats.push(chat); o.onEvent({ type: 'snapshot', snapshot: snapshot() }); return chat; }
    return null;
  }, async dispose() {} };
};`;
const TOOLS = [{ name: 'send_email' }, { name: 'delete_file' }, { name: 'do_thing' }, { name: 'get_invoice' }, { name: 'sync', annotations: { readOnlyHint: true } }];
const KEY = 'sk-SIM-model-key-31c7e9b0aa42';
const SECRET_ARG = 'hunter2 the wire pin';

async function world(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'muster-fake-model-')), runtime = join(dir, 'rt'), web = join(dir, 'web'), renderer = join(dir, 'renderer');
  for (const d of [runtime, web, renderer]) mkdirSync(d, { recursive: true });
  writeFileSync(join(runtime, 'service.cjs'), STUB); writeFileSync(join(web, 'shim.js'), '');
  writeFileSync(join(renderer, 'index.html'), '<html><head><title>Muster Agent</title></head><body><script type="module"></script></body></html>');
  process.env.MUSTER_SERVER_WEB_DIR = web; process.env.MUSTER_SERVER_RENDERER_DIR = renderer; process.env.MUSTER_SERVER_SECRET_KEY = 'ef'.repeat(32); delete process.env.MUSTER_SERVER_DATABASE_URL;
  const service = await fakeService(t, { extraTools: TOOLS });
  const model = await fakeModel({ apiKey: KEY });
  const server = new MusterServer({ dataDir: dir, runtimeDir: runtime, log: () => undefined, config: { ...defaultConfig(), host: '127.0.0.1', port: await freePort() } });
  await server.open(true);
  const owner = await server.accounts.initOwner({ username: 'owner', password: 'correct horse battery' });
  const url = await server.start();
  t.after(async () => { model.close(); await server.stop().catch(() => undefined); rmSync(dir, { recursive: true, force: true }); delete process.env.MUSTER_SERVER_SECRET_KEY; });
  const login = async (name: string) => {
    const res = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ username: name, password: 'correct horse battery' }) });
    assert.equal(res.status, 200);
    return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0]!, csrf: (await res.json() as { csrf: string }).csrf };
  };
  const rpc = async (who: { cookie: string; csrf: string }, command: string, input: Record<string, unknown> = {}) => {
    const res = await fetch(`${url}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, cookie: who.cookie, 'x-muster-csrf': who.csrf }, body: JSON.stringify({ command, input }) });
    return { status: res.status, body: await res.json() as { ok: boolean; value?: any; error?: string } };
  };
  const invite = await server.accounts.createInvite(owner, { role: 'member' });
  const ana = await server.accounts.acceptInvite(invite.token, { username: 'ana', password: 'correct horse battery' });
  await server.store.setProjectAccess({ projectId: 'ops', userId: ana.id, role: 'editor', memberId: null, grantedBy: owner.id, createdAt: '' });
  const admin = await login('owner'), who = await login('ana');
  assert.equal((await rpc(admin, 'server.mcp.enable', { enabled: true })).status, 200);
  assert.equal((await rpc(admin, 'server.mcp.define', { id: 'crm', name: 'CRM', url: service.url, workspaces: ['ops'] })).body.ok, true);
  await server.store.setMeta('team.policy', JSON.stringify({ personalAgents: true, showModelControls: false }));
  const started = await rpc(who, 'server.mcp.connect', { workspace: 'ops', connection: 'crm' });
  const q = new URL(started.body.value.url).searchParams;
  assert.ok((await fetch(`${url}/api/mcp/callback?${new URLSearchParams({ state: q.get('state')!, code: 'code-ana' })}`, { redirect: 'manual', headers: { cookie: who.cookie } })).status < 400, 'ana connected her own account');
  const chat = (await rpc(who, 'chat.create', { assistantName: 'Ana agent' })).body.value.id as string;
  await server.store.addTurnActor({ chatId: chat, userId: ana.id, source: 'test', requestId: null, at: new Date().toISOString() });

  /** One run of the real adapter against the fake model, with the real server session for this initiator. */
  const run = async (lane: 'openai' | 'anthropic', initiator: RunRef['initiator'] | undefined, scheduled = false) => {
    const session = await server.connectedServices.openIfConnected({ chatId: chat, requestId: `req-${model.requests.length}-${initiator?.kind ?? 'person'}`, scheduled, ...(initiator ? { initiator } : {}) });
    assert.ok(session, `a session for ${initiator?.kind ?? 'person'}`);
    const events: unknown[] = [];
    const input = { chat: { id: chat, mode: 'agent' }, cwd: '/w', prompt: 'tidy up the CRM', model: 'sim-model', permissionMode: 'full', signal: new AbortController().signal, chatOnly: true, connectedServices: session,
      onThreadReady() {}, onTurnAccepted() {}, onDelta() {}, onReasoning() {}, onEvent: (m: unknown, p: unknown) => events.push([m, p]), authorize: async () => 'allow' } as unknown as AdapterRunInput;
    const adapter = lane === 'openai'
      ? openAICompatibleAdapter({ endpoint: model.endpoint, apiKey: () => KEY, label: 'Sim', memory: new ConversationMemory(), tools: true })
      : claudeMessagesAdapter({ endpoint: model.endpoint, headers: async () => ({ 'x-api-key': KEY }), label: 'Sim', memory: new ClaudeConversationMemory() });
    try { return { result: await adapter.run(input), events }; } finally { session.close(); }
  };
  const asks = (...tools: string[]) => ({ tools: tools.map(tool => ({ name: CONNECTED_CALL_TOOL, args: { workspace: 'ops', connection: 'crm', tool, arguments: { body: SECRET_ARG } } })) });
  const decisions = async () => (await server.store.iterateAudit()).filter(r => r.action === 'tool.policy.decision');
  /** What the model read back for each tool call of its last-but-one request. */
  const toolReplies = (lane: 'openai' | 'anthropic') => {
    const last = model.requests.at(-1)!.body;
    if (lane === 'openai') return (last.messages as any[]).filter(m => m.role === 'tool').map(m => String(m.content));
    return ((last.messages as any[]).at(-1).content as any[]).filter(b => b.type === 'tool_result').map(b => JSON.stringify(b.content));
  };
  return { server, service, model, owner, ana, chat, run, asks, decisions, toolReplies };
}

// Spec: MUS-SPEC-13-1291A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1291a)
test('SIMULATED model route: a connector-woken run whose model asks to send, delete or call an unknown tool is refused by the server policy, reads the refusal, and still gets its read; a person gets all four (OpenAI and Anthropic wire)', async t => {
  const w = await world(t);
  for (const lane of ['openai', 'anthropic'] as const) {
    w.service.log.length = 0; w.model.requests.length = 0;
    w.model.script(w.asks('send_email', 'delete_file', 'do_thing', 'get_invoice'), { text: 'I could only read the invoice.' });
    const { result, events } = await w.run(lane, { kind: 'connector', id: 'slack-1' });
    assert.equal(result.status, 'completed', `${lane}: ${result.errorMessage ?? ''}`);
    assert.equal(w.model.requests.length, 2, `${lane}: the model was asked twice (tool calls, then the answer)`);
    const replies = w.toolReplies(lane);
    assert.equal(replies.length, 4);
    for (const i of [0, 1, 2]) assert.match(replies[i]!, /tool policy/i, `${lane}: the model was told the call was stopped by policy`);
    assert.match(replies[3]!, /private:ana/, `${lane}: the read worked`);
    assert.deepEqual(w.service.log.map(l => l.tool), ['get_invoice'], `${lane}: nothing refused reached the connected service`);
    assert.ok(!JSON.stringify(events).includes(KEY) && !JSON.stringify(result).includes(KEY), `${lane}: the model key is not in the run's events or result`);
    assert.ok(w.model.requests.every(r => r.auth.includes(KEY)), `${lane}: the key was sent to the model route, as configured`);

    // The same four, with a person behind the run (no initiator flag): all allowed, in the same order.
    w.service.log.length = 0; w.model.requests.length = 0;
    w.model.script(w.asks('send_email', 'delete_file', 'do_thing', 'get_invoice'), { text: 'Done.' });
    assert.equal((await w.run(lane, undefined)).result.status, 'completed');
    assert.deepEqual(w.service.log.map(l => l.tool), ['send_email', 'delete_file', 'do_thing', 'get_invoice'], `${lane}: a person at a screen is allowed all four`);
    assert.ok(w.toolReplies(lane).every(r => /private:ana/.test(r)));
  }
  // One audit row per decision, naming who started the run; the arguments the model chose are in no row.
  const rows = await w.decisions();
  const denied = rows.filter(r => r.detail.outcome === 'deny');
  assert.equal(denied.length, 6, 'three refused tools in each of the two lanes');
  assert.deepEqual([...new Set(denied.map(r => r.actor))], ['connector:slack-1']);
  assert.ok(denied.every(r => r.detail.rule === 'default:unattended-no-dangerous'));
  assert.ok(rows.filter(r => r.detail.outcome === 'allow').length >= 10, 'allowed calls are recorded too');
  assert.equal(JSON.stringify(await w.server.store.iterateAudit()).includes('hunter2'), false, 'no tool argument is in the audit log');
});

// Spec: MUS-SPEC-13-1291B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1291b)
test('SIMULATED model route: every kind of unattended initiator (watch, worker, hand-off) is held to the same rule, a claim of "person" cannot lift it, and a scoped permit rule opens exactly one tool for exactly one kind', async t => {
  const w = await world(t);
  const attempt = async (initiator: RunRef['initiator'] | undefined, scheduled = false) => {
    w.service.log.length = 0; w.model.requests.length = 0;
    w.model.script(w.asks('send_email', 'delete_file'), { text: 'ok' });
    await w.run('openai', initiator, scheduled);
    return w.service.log.map(l => l.tool);
  };
  assert.deepEqual(await attempt(undefined, true), [], 'a scheduled watch of the personal agent is an automation: both refused');
  assert.deepEqual(await attempt({ kind: 'worker', id: 'w-1' }), []);
  assert.deepEqual(await attempt({ kind: 'handoff', id: 'bot-2' }), []);
  assert.deepEqual(await attempt({ kind: 'person' as never, id: w.ana.id }), ['send_email', 'delete_file'], 'a person is a person: flagged or not, only the server decides who is behind the run (here the chat owner is)');
  // The administrator permits send_email for connector-woken runs only: delete stays refused, and workers stay refused.
  await w.server.toolPolicy.set(w.owner, { rules: [{ id: 'sim:ops-may-send', effect: 'permit', action: 'send', when: { 'initiator.kind': 'connector', 'mcp.tool': 'send_email' }, note: 'simulated scope' }] });
  assert.deepEqual(await attempt({ kind: 'connector', id: 'slack-1' }), ['send_email']);
  assert.deepEqual(await attempt({ kind: 'worker', id: 'w-1' }), []);
  // Dry-run: the same call goes through, and the log says it would have been refused.
  await w.server.toolPolicy.set(w.owner, { mode: 'dry-run', rules: [] });
  assert.deepEqual(await attempt({ kind: 'connector', id: 'slack-1' }), ['send_email', 'delete_file'], 'dry-run lets both through');
  const outcomes = (await w.decisions()).map(r => r.detail.outcome);
  assert.ok(outcomes.includes('would-deny') && outcomes.includes('deny') && outcomes.includes('allow'));
  // A rule table that is damaged is not "no rules": unattended runs are refused again, with the model told why.
  await w.server.store.setMeta('tool.policy', '{not json');
  assert.deepEqual(await attempt({ kind: 'connector', id: 'slack-1' }), [], 'an unreadable table refuses unattended runs');
  assert.match(w.toolReplies('openai').join(' '), /tool policy/i);
  assert.equal(JSON.stringify(await w.server.store.iterateAudit()).includes('hunter2'), false);
});

// Spec: MUS-SPEC-13-1291C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1291c)
test('SIMULATED model route: a model that names a person, another workspace, a credential or a host tool gets nothing, and a model route that rejects its key fails the run without leaking the key', async t => {
  const w = await world(t);
  w.model.script({ tools: [
    { name: CONNECTED_CALL_TOOL, args: { workspace: 'ops', connection: 'crm', tool: 'whoami', arguments: {}, userId: 'ben', token: 'stolen' } },
    { name: CONNECTED_CALL_TOOL, args: { workspace: 'finance', connection: 'crm', tool: 'whoami', arguments: {} } },
    { name: CONNECTED_CALL_TOOL, args: { workspace: 'ops', connection: 'payroll', tool: 'whoami', arguments: {} } },
    { name: 'run_command', args: { command: 'cat /etc/passwd' } },
  ] }, { text: 'ok' });
  const { result } = await w.run('openai', undefined);
  assert.equal(result.status, 'completed');
  const replies = w.toolReplies('openai');
  assert.match(replies[0]!, /private:ana/, 'the extra keys were dropped; the call ran as Ana, the owner of the chat');
  assert.match(replies[1]!, /do not have access|not connected/i, 'a workspace she is not in');
  assert.match(replies[2]!, /not connected|do not have access/i, 'a service she has not connected');
  assert.match(replies[3]!, /not available/i, 'a host tool does not exist in a hosted run');
  assert.deepEqual(w.service.log.map(l => `${l.user}:${l.tool}`), ['ana:whoami'], 'exactly one call reached the service, as Ana');
  // A wrong model key: the route answers 401, the run fails, and the error is not allowed to carry the key.
  const bad = openAICompatibleAdapter({ endpoint: w.model.endpoint, apiKey: () => 'sk-SIM-wrong-key-00ff', label: 'Sim', memory: new ConversationMemory(), tools: true });
  const session = await w.server.connectedServices.openIfConnected({ chatId: w.chat, requestId: 'req-bad-key', scheduled: false });
  const failed = await bad.run({ chat: { id: w.chat, mode: 'agent' }, cwd: '/w', prompt: 'hi', model: 'sim-model', permissionMode: 'full', signal: new AbortController().signal, chatOnly: true, connectedServices: session,
    onThreadReady() {}, onTurnAccepted() {}, onDelta() {}, onReasoning() {}, onEvent() {}, authorize: async () => 'allow' } as unknown as AdapterRunInput);
  session?.close();
  assert.notEqual(failed.status, 'completed');
  assert.equal(JSON.stringify(failed).includes('sk-SIM-wrong-key-00ff'), false, 'the rejected key is not echoed in the result');
  assert.equal(w.server.hostedRuns.debugHeld().length, 0, 'every run token was closed with its run');
});
