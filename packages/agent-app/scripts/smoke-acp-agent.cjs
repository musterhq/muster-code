#!/usr/bin/env node
// A minimal, offline Agent Client Protocol agent for scripts/smoke-packaged.mjs and its unit test (MUS-SPEC-10-1247A).
// It does what a real agent does with the MCP servers Muster hands it in session/new: on the prompt
// `READ_TERMINAL <otherChatId>` it starts the muster_terminal server exactly as given (command, args, env including the
// chat id and token Muster issued for THIS chat) and calls read_thread_terminal. It then starts the same server with the
// same token but another chat's id, which Muster must refuse. It answers with one line:
//   MUSTER_SMOKE_REPORT {"positive":{isError,text},"cross":{isError,text},"pids":[...]}
// The token is passed through to the server only; it is never printed. No network, no provider, no model.
const {spawn} = require('node:child_process');
const readline = require('node:readline');

const REPORT = 'MUSTER_SMOKE_REPORT ';
const send = (m) => process.stdout.write(JSON.stringify({jsonrpc: '2.0', ...m}) + '\n');
const update = (sessionId, u) => send({method: 'session/update', params: {sessionId, update: u}});
const servers = new Map();
const children = new Set();
let sessions = 0;
const models = {configOptions: [{id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'fast', options: [{value: 'fast', name: 'Fast'}]}]};

/** Starts one MCP stdio server and makes initialize, tools/list and one tools/call; the child is always killed. */
async function callTool(server, env, tool) {
  const child = spawn(server.command, server.args || [], {env: {...process.env, ...env}, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
  children.add(child);
  let buffer = '', stderr = '', id = 0, timer;
  const waiting = new Map();
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-300); });
  child.stdout.on('data', d => {
    buffer += d;
    let i; while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1);
      if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      waiting.get(m.id)?.(m); waiting.delete(m.id);
    }
  });
  const ended = new Promise((_, reject) => { child.on('error', reject); child.on('exit', code => reject(new Error(`the terminal tool server exited (${code}) before answering. ${stderr}`))); });
  ended.catch(() => {});
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`the terminal tool server did not answer in 20s. ${stderr}`)), 20_000); });
  timeout.catch(() => {});
  const rpc = (method, params) => Promise.race([new Promise(resolve => { const n = ++id; waiting.set(n, resolve); child.stdin.write(JSON.stringify({jsonrpc: '2.0', id: n, method, params}) + '\n'); }), ended, timeout]);
  try {
    await rpc('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'muster-smoke-acp', version: '0'}});
    const tools = (await rpc('tools/list', {})).result?.tools || [];
    if (!tools.some(t => t.name === tool)) return {pid: child.pid, isError: true, text: `NO_TOOL ${tool}`};
    const reply = await rpc('tools/call', {name: tool, arguments: {}});
    if (reply.error) return {pid: child.pid, isError: true, text: `RPC_ERROR ${reply.error.message}`};
    return {pid: child.pid, isError: reply.result?.isError === true, text: (reply.result?.content || []).map(c => c.text || '').join('\n')};
  } catch (error) {
    return {pid: child.pid, isError: true, text: `CALL_FAILED ${error instanceof Error ? error.message : String(error)}`};
  } finally {
    clearTimeout(timer);
    child.stdin.end(); child.kill();
    children.delete(child);
  }
}

async function readTerminal(sessionId, otherChatId) {
  const server = (servers.get(sessionId) || []).find(s => s.name === 'muster_terminal');
  if (!server) return 'NO_TERMINAL_SERVER';
  const env = Object.fromEntries((server.env || []).map(e => [e.name, e.value]));
  const positive = await callTool(server, env, 'read_thread_terminal');
  const cross = await callTool(server, {...env, MUSTER_CHAT_ID: otherChatId}, 'read_thread_terminal');
  return REPORT + JSON.stringify({positive: {isError: positive.isError, text: positive.text}, cross: {isError: cross.isError, text: cross.text}, pids: [positive.pid, cross.pid].filter(Boolean)});
}

readline.createInterface({input: process.stdin}).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  const reply = (result) => send({id: m.id, result});
  switch (m.method) {
    case 'initialize': return reply({protocolVersion: 1, agentInfo: {name: 'muster-smoke-acp', title: 'Muster smoke ACP', version: '0.1.0'}, authMethods: [], agentCapabilities: {loadSession: false, promptCapabilities: {image: false}, sessionCapabilities: {}}});
    case 'session/new': { const sessionId = `smoke-${process.pid}-${++sessions}`; servers.set(sessionId, m.params?.mcpServers || []); return reply({sessionId, ...models}); }
    case 'session/load': case 'session/resume': servers.set(m.params.sessionId, m.params?.mcpServers || []); return reply({...models});
    case 'session/set_config_option': return reply({configOptions: models.configOptions});
    case 'session/set_model': case 'session/set_mode': return reply({});
    case 'session/cancel': return;
    case 'session/prompt': {
      const sessionId = m.params.sessionId, last = m.params.prompt.map(b => b.text || '').join('\n').split('\n').pop().trim();
      const say = (text) => update(sessionId, {sessionUpdate: 'agent_message_chunk', content: {type: 'text', text}});
      const match = /^READ_TERMINAL (\S+)$/.exec(last);
      const answer = match ? readTerminal(sessionId, match[1]) : Promise.resolve(`echo:${last}`);
      return void answer.then(text => { say(text); reply({stopReason: 'end_turn'}); });
    }
    default: if (m.id !== undefined) send({id: m.id, error: {code: -32601, message: `unknown ${m.method}`}});
  }
}).on('close', () => { for (const child of children) child.kill(); process.exit(0); });
