// #1362: a Claude Code turn must not wait ~30 s for an MCP server that never answers, a later turn of the same chat must
// stream into the Claude Code process that is already running, and a sub-agent must run on the chat's router model.
//
// These tests drive the real Claude Code adapter with real processes: a stand-in `claude` (below) that starts MCP servers
// and waits for them the way Claude Code 2.1.358 was measured to (every server until it answers, or until
// CLAUDE_CODE_MCP_STARTUP_WAIT_MS, or until MCP_TIMEOUT fails it; 30 s by default), a stdio MCP server that never answers
// `initialize`, a working one, and a fake router on 127.0.0.1. No network, no real model.
// Set MUSTER_TEST_CLAUDE_BIN=/path/to/claude to run the same tests against the real Claude Code CLI (still only the fake router).
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
import {mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {claudeCodeAdapter, forgetClaudeMcpTimeouts} from '../src/runtime/adapters/claude-code.ts';
import {createClaudeLane} from '../src/runtime/claude-lane.ts';
import type {AdapterRunInput, AdapterRunResult} from '../src/runtime/adapters/types.ts';

const REAL = process.env.MUSTER_TEST_CLAUDE_BIN;

/** Reads stdin forever and never answers, like a server stuck starting. */
const HANG_SERVER = `process.stdin.resume(); setInterval(() => {}, 1 << 30);`;
/** Answers initialize and tools/list at once, like Muster's own servers (they answer in under 200 ms). */
const OK_SERVER = `
let buf = ''; process.stdin.setEncoding('utf8');
process.stdin.on('data', c => { buf += c; let i; while ((i = buf.indexOf('\\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line);
  const reply = r => process.stdout.write(JSON.stringify({jsonrpc: '2.0', id: m.id, result: r}) + '\\n');
  if (m.method === 'initialize') reply({protocolVersion: m.params.protocolVersion, capabilities: {tools: {}}, serverInfo: {name: 'ok', version: '1'}});
  else if (m.method === 'tools/list') reply({tools: [{name: 'ping', description: 'ping', inputSchema: {type: 'object', properties: {}}}]});
  else if (m.id !== undefined) reply({});
}});`;

/** The stand-in Claude Code. It logs each start, starts every MCP server (the user's config and --mcp-config), waits as
 *  measured, then answers each stream-json user message through the router and keeps reading stdin until it closes. */
function fakeClaude(log: string): string {
  return `
const fs = require('node:fs'), path = require('node:path'), {spawn} = require('node:child_process');
const argv = process.argv.slice(2), at = flag => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
const started = Date.now(), session = at('--resume') || at('--session-id');
const envOf = k => process.env[k] ?? null;
const entry = {pid: process.pid, argv, env: Object.fromEntries(['CLAUDE_CODE_MCP_STARTUP_WAIT_MS', 'MCP_TIMEOUT', 'ANTHROPIC_DEFAULT_FABLE_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE'].map(k => [k, envOf(k)])), turns: []};
const save = () => { const all = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)}, 'utf8')) : []; const i = all.findIndex(e => e.pid === process.pid); if (i >= 0) all[i] = entry; else all.push(entry); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(all)); };
save();
const read = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers || {}; } catch { return {}; } };
const servers = [...Object.entries(read(path.join(process.env.CLAUDE_CONFIG_DIR || '', '.claude.json'))).map(([n, s]) => [n, s, 'user']),
  ...Object.entries(at('--mcp-config') ? read(at('--mcp-config')) : {}).map(([n, s]) => [n, s, 'dynamic'])];
const status = Object.fromEntries(servers.map(([name]) => [name, 'pending']));
const timeout = Number(process.env.MCP_TIMEOUT || 30000), wait = Math.min(process.env.CLAUDE_CODE_MCP_STARTUP_WAIT_MS !== undefined ? Number(process.env.CLAUDE_CODE_MCP_STARTUP_WAIT_MS) : Infinity, timeout);
const ready = Promise.all(servers.map(([name, spec]) => new Promise(resolve => {
  const child = spawn(spec.command, spec.args || [], {stdio: ['pipe', 'pipe', 'ignore'], env: {...process.env, ...(spec.env || {})}});
  child.on('error', () => { status[name] = 'failed'; resolve(); });
  child.stdout.on('data', () => { if (status[name] === 'pending') status[name] = 'connected'; resolve(); });
  child.stdin.write(JSON.stringify({jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'fake', version: '1'}}}) + '\\n');
  setTimeout(() => { if (status[name] === 'pending') status[name] = 'failed'; resolve(); }, timeout).unref();
})));
const startup = Promise.race([ready, new Promise(resolve => setTimeout(resolve, wait).unref())]);
const out = event => process.stdout.write(JSON.stringify({...event, session_id: session}) + '\\n');
const model = at('--model');
async function ask(model, prompt) {
  const res = await fetch(process.env.ANTHROPIC_BASE_URL + '/v1/messages', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({model, max_tokens: 64, messages: [{role: 'user', content: prompt}]})});
  const body = await res.json(); if (!res.ok) throw new Error(res.status + ' ' + JSON.stringify(body)); return body;
}
async function turn(prompt) {
  await startup;
  out({type: 'system', subtype: 'init', model, mcp_servers: Object.entries(status).map(([name, s]) => ({name, status: s, source: servers.find(e => e[0] === name)[2]}))});
  entry.turns.push({prompt, initAt: Date.now() - started, mcp: {...status}}); save();
  let reply = await ask(model, prompt);
  const use = reply.content.find(block => block.type === 'tool_use');
  if (use) {
    out({type: 'assistant', message: {id: 'm1', role: 'assistant', content: [use]}, parent_tool_use_id: null});
    // A sub-agent's model: the one it names, resolved like Claude Code's family names, unless forced.
    const named = use.input.model, force = process.env.CLAUDE_CODE_SUBAGENT_MODEL_FORCE && process.env.CLAUDE_CODE_SUBAGENT_MODEL;
    const sub = force || (named ? process.env['ANTHROPIC_DEFAULT_' + named.toUpperCase() + '_MODEL'] || 'claude-' + named + '-5-2' : process.env.CLAUDE_CODE_SUBAGENT_MODEL || model);
    let result, error = false;
    try { result = (await ask(sub, use.input.prompt)).content[0].text; } catch (e) { result = String(e.message); error = true; }
    out({type: 'user', message: {role: 'user', content: [{type: 'tool_result', tool_use_id: use.id, content: result, ...(error ? {is_error: true} : {})}]}, parent_tool_use_id: null});
    reply = await ask(model, prompt + ' [tool_result]');
  }
  const text = reply.content.find(block => block.type === 'text').text;
  out({type: 'stream_event', event: {type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text}}, parent_tool_use_id: null});
  out({type: 'assistant', message: {id: 'm2', role: 'assistant', content: [{type: 'text', text}], usage: {input_tokens: 1, output_tokens: 1}}, parent_tool_use_id: null});
  out({type: 'result', subtype: 'success', is_error: false, result: text, usage: {input_tokens: 1, output_tokens: 1}});
}
let buffer = '', queue = Promise.resolve();
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { buffer += chunk; let i; while ((i = buffer.indexOf('\\n')) >= 0) { const line = buffer.slice(0, i); buffer = buffer.slice(i + 1); if (!line.trim()) continue;
  const message = JSON.parse(line); if (message.type !== 'user') continue;
  const prompt = message.message.content.filter(part => part.type === 'text').map(part => part.text).join('\\n');
  queue = queue.then(() => turn(prompt)).catch(error => { process.stderr.write(String(error)); process.exit(1); });
}});
process.stdin.on('end', () => queue.then(() => process.exit(0)));
`;
}

interface Router {url: string; models: string[]; close(): Promise<void>}
/** A router that knows one model: any other model is a 400 ("not enabled"). A prompt with SPAWN_AGENT gets an Agent call that names `fable`. */
async function fakeRouter(known: string): Promise<Router> {
  const models: string[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = ''; req.on('data', chunk => { body += chunk; }); req.on('end', () => {
      if (!req.url?.includes('/messages')) { res.writeHead(404).end('{}'); return; }
      let json: {model?: string; stream?: boolean; messages?: Array<{role: string; content: unknown}>; tools?: Array<{name: string}>} = {};
      try { json = JSON.parse(body); } catch { /* empty */ }
      if (req.url.includes('count_tokens')) { res.writeHead(200, {'content-type': 'application/json'}).end('{"input_tokens":1}'); return; }
      const model = json.model ?? ''; models.push(model);
      if (model !== known) { res.writeHead(400, {'content-type': 'application/json'}).end(JSON.stringify({type: 'error', error: {type: 'invalid_request_error', message: `${model} not enabled`}})); return; }
      const last = (json.messages ?? []).filter(message => message.role === 'user').at(-1)?.content;
      const text = typeof last === 'string' ? last : Array.isArray(last) ? last.map(part => (part as {type?: string; text?: string}).type === 'text' ? (part as {text: string}).text : '[tool_result]').join(' ') : '';
      const tools = (json.tools ?? []).map(tool => tool.name), agentTool = tools.includes('Agent') ? 'Agent' : tools.includes('Task') ? 'Task' : REAL ? undefined : 'Agent';
      const spawnAgent = text.includes('SPAWN_AGENT') && !text.includes('[tool_result]') && agentTool;
      const content = spawnAgent ? [{type: 'tool_use', id: 'toolu_1', name: agentTool, input: {description: 'child', prompt: 'say hi', subagent_type: 'general-purpose', model: 'fable'}}] : [{type: 'text', text: 'hello from the router'}];
      const stop = spawnAgent ? 'tool_use' : 'end_turn';
      if (!json.stream) { res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify({id: 'msg', type: 'message', role: 'assistant', model, content, stop_reason: stop, usage: {input_tokens: 1, output_tokens: 1}})); return; }
      res.writeHead(200, {'content-type': 'text/event-stream'});
      const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      send('message_start', {type: 'message_start', message: {id: `msg_${models.length}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage: {input_tokens: 1, output_tokens: 1}}});
      const block = content[0] as {type: string; id?: string; name?: string; input?: unknown};
      send('content_block_start', {type: 'content_block_start', index: 0, content_block: block.type === 'tool_use' ? {type: 'tool_use', id: block.id, name: block.name, input: {}} : {type: 'text', text: ''}});
      send('content_block_delta', {type: 'content_block_delta', index: 0, delta: block.type === 'tool_use' ? {type: 'input_json_delta', partial_json: JSON.stringify(block.input)} : {type: 'text_delta', text: 'hello from the router'}});
      send('content_block_stop', {type: 'content_block_stop', index: 0});
      send('message_delta', {type: 'message_delta', delta: {stop_reason: stop}, usage: {output_tokens: 1}});
      send('message_stop', {type: 'message_stop'});
      res.end();
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as {port: number};
  return {url: `http://127.0.0.1:${address.port}`, models, close: () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); })};
}

interface Launch {pid: number; argv: string[]; env: Record<string, string | null>; turns: Array<{prompt: string; initAt: number; mcp: Record<string, string>}>}
interface Turn {result: AdapterRunResult; firstTextMs: number; text: string; events: Array<{method: string; params: Record<string, any>}>}

async function setup(t: TestContext, options: {deadServer?: boolean; keepWarm?: boolean; model?: string} = {}) {
  forgetClaudeMcpTimeouts();
  const dir = await mkdtemp(join(tmpdir(), 'muster-mcp-1362-'));
  const configDir = join(dir, 'claude-config'), log = join(dir, 'launches.json'), binary = REAL ?? join(dir, 'claude.cjs');
  await writeFile(join(dir, 'hang.cjs'), HANG_SERVER); await writeFile(join(dir, 'ok.cjs'), OK_SERVER);
  if (!REAL) await writeFile(binary, fakeClaude(log));
  await (await import('node:fs/promises')).mkdir(configDir);
  // The user's own Claude Code config: a server that never answers (the founder's dead server, as a stdio script).
  await writeFile(join(configDir, '.claude.json'), JSON.stringify({hasCompletedOnboarding: true, ...(options.deadServer === false ? {} : {mcpServers: {dead: {type: 'stdio', command: process.execPath, args: [join(dir, 'hang.cjs')]}}})}));
  const model = options.model ?? 'advisor';
  const router = await fakeRouter(model);
  const lane = createClaudeLane({endpoint: `${router.url}/v1`, headers: async () => ({authorization: 'Bearer test-token'}), label: 'Router'});
  const laneEnv = await lane.claudeCodeEnv(model);
  const base: NodeJS.ProcessEnv = {...process.env, CLAUDE_CONFIG_DIR: configDir, DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'};
  for (const name of ['CLAUDE_CODE_MCP_STARTUP_WAIT_MS', 'MCP_TIMEOUT', 'MCP_CONNECTION_NONBLOCKING', 'MCP_CONNECT_TIMEOUT_MS']) delete base[name];
  const adapter = claudeCodeAdapter({binary, env: base, killGraceMs: 500, ...(options.keepWarm ? {keepWarm: true} : {})});
  const running = new Set<AbortController>();
  t.after(async () => {
    for (const controller of running) controller.abort();
    // Ends every Claude Code process the adapter still keeps (a warm one, too).
    for (const launch of existsSync(log) ? JSON.parse(await readFile(log, 'utf8')) as Launch[] : []) { try { process.kill(-launch.pid, 'SIGKILL'); } catch { try { process.kill(launch.pid, 'SIGKILL'); } catch { /* gone */ } } }
    await router.close(); forgetClaudeMcpTimeouts();
    await rm(dir, {recursive: true, force: true});
  });
  async function turn(prompt: string, extra: Partial<AdapterRunInput> = {}, controller = new AbortController()): Promise<Turn> {
    running.add(controller);
    const started = Date.now(); let firstTextMs = -1, text = '';
    const events: Turn['events'] = [];
    const result = await adapter.run({chat: {id: 'chat-1362', mode: 'agent'} as AdapterRunInput['chat'], cwd: dir, prompt, model, permissionMode: 'full', signal: controller.signal,
      mcpServers: {muster_ok: {command: process.execPath, args: [join(dir, 'ok.cjs')]}}, env: laneEnv,
      onThreadReady() {}, onTurnAccepted() {}, onReasoning() {},
      onDelta(chunk) { if (firstTextMs < 0) firstTextMs = Date.now() - started; text += chunk; },
      onEvent: (method, params) => events.push({method, params}), ...extra});
    running.delete(controller);
    return {result, firstTextMs, text, events};
  }
  return {turn, router, launches: async () => existsSync(log) ? JSON.parse(await readFile(log, 'utf8')) as Launch[] : [], dir};
}
const flag = (argv: string[], name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

// Spec: MUS-SPEC-20-1362A (docs/spec/clauses/20-performance.md#mus-spec-20-1362a)
test('#1362 a Claude Code turn shows first text within 8 s although a user MCP server never answers, and Muster\'s own server is loaded', {timeout: 60_000}, async t => {
  const h = await setup(t);
  const first = await h.turn('hello');
  assert.equal(first.result.status, 'completed', first.result.errorMessage);
  assert.equal(first.text, 'hello from the router');
  t.diagnostic(`first text after ${first.firstTextMs} ms`);
  assert.ok(first.firstTextMs >= 0 && first.firstTextMs < 8000, `first text after ${first.firstTextMs} ms (the acceptance is under 8 s)`);
  if (!REAL) {
    const [launch] = await h.launches();
    assert.equal(launch!.turns[0]!.mcp.muster_ok, 'connected', 'Muster\'s own server was connected before the first request');
    assert.equal(launch!.turns[0]!.mcp.dead, 'pending', 'the dead server did not hold the turn; it keeps starting in the background');
  }
});

// Spec: MUS-SPEC-20-1362B (docs/spec/clauses/20-performance.md#mus-spec-20-1362b)
test('#1362 a later Claude Code start in the same app session does not wait again for a server that timed out', {timeout: 90_000}, async t => {
  const h = await setup(t);
  const first = await h.turn('hello');
  assert.equal(first.result.status, 'completed', first.result.errorMessage);
  // A new process for the same chat (the resume path: no process kept warm here).
  const second = await h.turn('again', {resumeThreadId: first.result.threadId!});
  assert.equal(second.result.status, 'completed', second.result.errorMessage);
  t.diagnostic(`first turn ${first.firstTextMs} ms, later start ${second.firstTextMs} ms to first text`);
  assert.ok(second.firstTextMs >= 0 && second.firstTextMs < 4000, `a later turn's first text after ${second.firstTextMs} ms (the acceptance is under 4 s)`);
  if (!REAL) {
    const launches = await h.launches();
    assert.equal(launches.length, 2);
    assert.equal(flag(launches[1]!.argv, '--resume'), first.result.threadId, 'the second start resumes the session');
    assert.equal(launches[1]!.turns[0]!.mcp.muster_ok, 'connected', 'Muster\'s own server still loads before the first request');
  }
});
