#!/usr/bin/env node
// Launches a packaged Muster Agent (Windows or Linux build in release-dist/*-unpacked) against a throwaway profile
// and checks, through the renderer's own bridge, that it really works: the window boots, providers list, a folder
// and chat are created, a terminal runs a command and prints its output, an agent in that chat reads the terminal back
// through read_thread_terminal with the chat token Muster issued it (and the same token is refused for another chat),
// and the agent tool launchers (what Codex and Claude Code run as MCP servers) start and list their tools. The agent is
// scripts/smoke-acp-agent.cjs, an offline ACP agent added as a custom agent: no provider, no model, no network.
// Used by CI on each platform.
//   node scripts/smoke-packaged.mjs [path-to-executable]
import {spawn, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {READ_PROMPT, assertCrossChatRefused, assertTerminalReadResult, parseAgentReport, splitEcho, uniqueMarker} from './smoke-terminal-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SMOKE_PORT || 9477);
const fail = (message) => { console.error(`SMOKE FAIL: ${message}`); process.exitCode = 1; };

function executable() {
  if (process.argv[2]) return process.argv[2];
  const out = path.join(root, 'release-dist');
  const dir = readdirSync(out).find(name => /-unpacked$/.test(name));
  if (!dir) throw new Error('No *-unpacked build in release-dist/. Run npm run package:linux or package:win first.');
  const name = process.platform === 'win32' ? 'muster-agent.exe' : 'muster-agent';
  return path.join(out, dir, name);
}

const exe = executable();
if (!existsSync(exe)) throw new Error(`Packaged executable not found: ${exe}`);
const profile = mkdtempSync(path.join(os.tmpdir(), 'muster-smoke-'));
const workspace = path.join(profile, 'workspace'); mkdirSync(workspace);
const args = [`--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(profile, 'user-data')}`, ...(process.platform === 'linux' && process.env.SMOKE_NO_SANDBOX === '1' ? ['--no-sandbox'] : [])];
// Linux launches WITHOUT --no-sandbox by default: the packaged launcher must start the app the way a user's double-click does
// (falling back itself only where user namespaces are restricted). SMOKE_NO_SANDBOX=1 restores the old flag.
console.log(`launching ${exe}${process.env.SMOKE_NO_SANDBOX === '1' ? ' (--no-sandbox)' : ''}`);
// Own process group on Unix: an AppImage's launcher spawns the real app, and the whole tree must die with the smoke test.
// The runner's V8 heap flag is for the build process. Packaged Electron rejects NODE_OPTIONS.
const {NODE_OPTIONS: _buildOptions, ...runtimeEnv} = process.env;
const child = spawn(exe, args, {detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], env: {...runtimeEnv, HOME: process.platform === 'win32' ? process.env.HOME : profile}});
let appOutput = '';
const relay = d => { appOutput += d; process.stdout.write(`[app] ${d}`); };
child.stdout.on('data', relay);
child.stderr.on('data', relay);

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function page(rendererOnly=false) {
  for (let i = 0; i < 90; i++) {
    if (child.exitCode !== null) throw new Error(`The app exited (code ${child.exitCode}) before opening a window.`);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const target = list.find(t => t.type === 'page' && (!rendererOnly || t.url.includes('/renderer/index.html')));
      if (target) return target.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(1000);
  }
  throw new Error('The app never opened a window with a debugging endpoint.');
}

/** Finds the launcher Muster wrote for an agent tool (a #!/bin/sh script, or a .cmd on Windows). */
function findLauncher(dir, stem) {
  const wanted = process.platform === 'win32' ? [`${stem}.cmd`, stem] : [stem];
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && wanted.includes(entry.name)) return full;
    if (entry.isDirectory()) { const found = findLauncher(full, stem); if (found) return found; }
  }
}

/** Starts a launcher the way an agent does (as an MCP stdio server) and speaks JSON-RPC to it. */
async function speakMcp(launcher, chatId, call) {
  // Windows: Claude Code runs a .cmd through cmd.exe; Codex (Rust) creates it directly. cmd.exe /c is the strict case.
  const [file, argv] = process.platform === 'win32' ? [process.env.ComSpec || 'cmd.exe', ['/d', '/c', launcher]] : [launcher, []];
  const server = spawn(file, argv, {env: {...process.env, MUSTER_CHAT_ID: chatId}, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
  let buffer = '', stderr = '';
  const waiting = new Map();
  server.stderr.on('data', d => { stderr += d; });
  server.stdout.on('data', d => {
    buffer += d;
    let i; while ((i = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1); if (!line) continue; const m = JSON.parse(line); waiting.get(m.id)?.(m); waiting.delete(m.id); }
  });
  const exited = new Promise((_, reject) => { server.on('error', reject); server.on('exit', code => reject(new Error(`launcher exited (${code}) before answering. ${stderr.slice(-300)}`))); });
  exited.catch(() => {});
  let id = 0;
  const rpc = (method, params) => Promise.race([
    new Promise(resolve => { const n = ++id; waiting.set(n, resolve); server.stdin.write(JSON.stringify({jsonrpc: '2.0', id: n, method, params}) + '\n'); }),
    exited,
    sleep(20000).then(() => { throw new Error(`launcher did not answer ${method} in 20s. ${stderr.slice(-300)}`); }),
  ]);
  try {
    const init = await rpc('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'smoke', version: '0'}});
    const tools = (await rpc('tools/list', {})).result.tools;
    return {server: init.result.serverInfo.name, tools: tools.map(t => t.name), call: call ? await rpc('tools/call', {name: call(tools), arguments: {}}) : undefined};
  } finally { server.kill(); }
}

/** Runs one turn of the smoke ACP agent in a chat allowed to read its terminal, with a disposable second chat as the
 *  "another chat" the same token must not work for. Never sees or prints the token: Muster hands it to the agent. */
async function readTerminalAsAgent(invoke, folderId, chatId, marker) {
  let agent, other;
  try {
    other = await invoke('chat.create', {folderId});
    await invoke('terminalAccess.set', {chatId, allowed: true});
    agent = await invoke('providers.acp.save', {name: 'Muster smoke agent', command: path.join(root, 'scripts', 'smoke-acp-agent.cjs'), args: []});
    const checked = await invoke('providers.acp.check', {id: agent.id});
    const model = checked.models?.[0]?.id;
    if (!checked.available || !model) throw new Error(`the smoke ACP agent did not start: ${checked.error ?? 'no models'}`);
    await invoke('chat.selectProvider', {id: chatId, providerId: agent.id, model});
    await invoke('chat.setPermissionMode', {id: chatId, permissionMode: 'workspace'});
    await invoke('chat.send', {id: chatId, text: `${READ_PROMPT} ${other.id}`, requestId: `smoke-${Date.now()}`});
    let said = '';
    for (let i = 0; i < 120 && !said; i++) {
      await sleep(500);
      const items = await invoke('chat.select', {id: chatId});
      const status = (await invoke('app.snapshot', {})).chats.find(c => c.id === chatId)?.status;
      const answer = items.filter(item => item.kind === 'assistant').map(item => item.text).join('\n');
      if (status !== 'running' && status !== 'stopping' && answer) said = answer;
    }
    const report = parseAgentReport(said);
    assertTerminalReadResult(report.positive, marker);
    console.log('agent terminal tool: read this chat’s terminal with its own chat token');
    assertCrossChatRefused(report.cross, marker);
    console.log('agent terminal tool: the same token is refused for another chat');
  } catch (error) {
    fail(`agent terminal read: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    try { await invoke('chat.stop', {id: chatId}); } catch { /* not running */ }
    if (agent?.id) try { await invoke('providers.remove', {id: agent.id}); } catch { /* the profile is thrown away */ }
    if (other?.id) try { await invoke('chat.delete', {id: other.id, force: true}); } catch { /* the profile is thrown away */ }
  }
}

let ws, seq = 0;
const pending = new Map();
async function evaluate(expression) {
  const id = ++seq;
  const reply = new Promise(resolve => pending.set(id, resolve));
  ws.send(JSON.stringify({id, method: 'Runtime.evaluate', params: {expression, awaitPromise: true, returnByValue: true}}));
  const message = await reply;
  if (message.result?.exceptionDetails) throw new Error(message.result.exceptionDetails.exception?.description ?? 'evaluation failed');
  return message.result?.result?.value;
}

try {
  async function attach(rendererOnly=false) {
    ws = new WebSocket(await page(rendererOnly));
    ws.onmessage = event => { const m = JSON.parse(event.data); pending.get(m.id)?.(m); pending.delete(m.id); };
    await new Promise((resolve,reject) => { ws.onopen = resolve; ws.onerror=reject; });
  }
  await attach();
  console.log("First window attached");
  // Real first launch. Exercise the choice, then reconnect to the new personal renderer.
  for(let i=0;i<60;i++){
    const clicked=await evaluate(`(()=>{
      const button=[...document.querySelectorAll('button')].find(el=>el.textContent.includes('Continue as an individual'));
      if(!button)return false;
      if(document.readyState!=='complete'||!button.getBoundingClientRect().width)return false;
      setTimeout(()=>button.click(),200);return true;
    })()`).catch(()=>false);
    if(clicked){console.log("Opening personal workspace");ws.close();await attach(true);console.log("Personal window attached");break;}
    if(i===59)throw new Error('Missing individual first-run option');
    await sleep(500);
  }
  for (let i = 0; i < 60 && !(await evaluate('!!window.muster').catch(() => false)); i++) await sleep(1000);
  const invoke = (command, input) => evaluate(`window.muster.invoke(${JSON.stringify(command)}, ${JSON.stringify(input)})`);
  const snapshot = await invoke('app.snapshot', {});
  console.log(`booted: ${snapshot.folders.length} folders, ${snapshot.chats.length} chats`);
  const providers = await invoke('providers.list', undefined);
  console.log(`providers listed: ${providers.length} (${providers.map(p => `${p.name}${p.available ? '' : ' (not set up)'}`).join(', ') || 'none on this runner'})`);
  const folder = await invoke('folder.add', {path: workspace});
  const chat = await invoke('chat.create', {folderId: folder.id});
  const terminal = await invoke('terminal.create', {chatId: chat.id, cols: 100, rows: 30});
  console.log(`terminal ${terminal.id} running ${terminal.shell}`);
  await sleep(1500);
  // A fresh marker each run, typed split so only the command's output (not the echoed input) holds it whole.
  const marker = uniqueMarker();
  await invoke('terminal.input', {id: terminal.id, data: splitEcho(marker)});
  let output = '';
  for (let i = 0; i < 30 && !output.includes(marker); i++) { await sleep(500); output = (await invoke('terminal.snapshot', {id: terminal.id})).data; }
  if (!output.includes(marker)) fail(`the terminal did not print the command output. Got: ${JSON.stringify(output.slice(-400))}`);
  else console.log(`terminal ran a command: ${marker}`);
  // The agent reads that terminal through the product's own path: the user allows it for this chat, Muster issues the
  // chat-scoped token in the run options of a turn, and the agent calls read_thread_terminal with it. A refusal fails.
  await readTerminalAsAgent(invoke, folder.id, chat.id, marker);
  // The app's own answer to a slow close is "Try closing it again" (the first ConPTY teardown on a freshly installed
  // copy can outlast its 3 s wait while Defender scans the new files); do what a user would, at most twice more.
  for (let attempt = 1; ; attempt++) {
    try { await invoke('terminal.kill', {id: terminal.id}); if (attempt > 1) console.log(`terminal closed on attempt ${attempt}`); break; }
    catch (error) { if (attempt >= 3 || !/did not stop/.test(String(error))) throw error; console.log(`terminal close attempt ${attempt}: ${String(error).slice(-80)}`); }
  }
  // Agent tools: the launchers must start and list their tools, on every platform. The terminal launcher's tool call is
  // proven above with a real chat token; started here without one it can only be refused, so only its tools are listed.
  const userData = path.join(profile, 'user-data');
  for (const [stem, label] of [['muster-terminal-mcp', 'terminal'], ['muster-browser-mcp', 'browser']]) {
    let launcher; for (let i = 0; i < 30 && !(launcher = findLauncher(userData, stem)); i++) await sleep(500);
    if (!launcher) { fail(`the ${label} agent tool launcher was never written under ${userData}`); continue; }
    try {
      const r = await speakMcp(launcher, chat.id, undefined);
      if (!r.tools.length) fail(`the ${label} agent tool launcher listed no tools`);
      else if (r.call && !(r.call.result?.content?.[0]?.text)) fail(`the ${label} agent tool call returned no content: ${JSON.stringify(r.call)}`);
      else if (r.call && /not reachable/.test(r.call.result.content[0].text)) fail(`the ${label} agent tool could not reach Muster: ${r.call.result.content[0].text}`);
      else console.log(`agent ${label} tool (${path.basename(launcher)}): ${r.server}, tools [${r.tools.join(', ')}]${r.call ? `, call answered: ${JSON.stringify(r.call.result.content[0].text.slice(0, 80))}` : ''}`);
    } catch (error) { fail(`the ${label} agent tool launcher failed: ${error instanceof Error ? error.message : String(error)}`); }
  }
  // #911: git's credential helper for GitHub is the bundled git-shell.cjs run as Electron-as-Node. An explicit token needs no
  // network and no sign-in, so this proves the packaged helper starts, answers for github.com and says nothing for any other host.
  if (process.platform !== 'win32') {
    const helper = path.join(userData, 'agent-data', 'git', 'bin', 'git-credential-muster');
    for (let i = 0; i < 30 && !existsSync(helper); i++) await sleep(500);
    if (!existsSync(helper)) fail(`the git credential helper was never written under ${userData}`);
    else {
      const ask = host => spawnSync(helper, ['get'], {input: `protocol=https\nhost=${host}\npath=smoke/app.git\n\n`, env: {PATH: process.env.PATH, HOME: os.homedir(), GH_TOKEN: 'smoke-token'}, encoding: 'utf8', timeout: 30_000});
      const own = ask('github.com'), other = ask('example.test');
      if (own.status !== 0 || !/^username=x-access-token$/m.test(own.stdout) || !/^password=smoke-token$/m.test(own.stdout)) fail(`the git credential helper did not answer for github.com: ${JSON.stringify({status: own.status, stdout: own.stdout, stderr: own.stderr.slice(-200)})}`);
      else if (other.stdout !== '') fail('the git credential helper answered for a host that is not github.com');
      else console.log('git credential helper: answers for github.com only');
    }
  }
  const updates = await invoke('updates.status', undefined);
  console.log(`updates: ${updates.phase} (current ${updates.current}, installs via ${updates.method ?? 'unknown'})`);
  if (process.env.SMOKE_EXPECT_UPDATES === '1' && updates.phase === 'disabled') fail('updates are disabled: the packaged build has no update source.');
  // How this install updates itself (nsis, appimage, deb, manual): proves the app recognised the way it was installed.
  if (process.env.SMOKE_EXPECT_UPDATE_METHOD) {
    if (updates.method !== process.env.SMOKE_EXPECT_UPDATE_METHOD) fail(`update method is ${updates.method}, expected ${process.env.SMOKE_EXPECT_UPDATE_METHOD}.`);
    else console.log(`update method: ${updates.method}`);
  }
  // The installed deb must keep the sandbox ON (its AppArmor profile grants user namespaces): no launcher fallback notice.
  if (process.env.SMOKE_EXPECT_SANDBOX === '1' && /starting with --no-sandbox/.test(appOutput)) fail('the launcher fell back to --no-sandbox; the installed package should keep the sandbox on.');
  if (!process.exitCode) console.log('SMOKE OK');
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  try { ws?.close(); } catch { /* closed */ }
  try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill(); } catch { child.kill(); }
  child.stdout.destroy(); child.stderr.destroy();
  await sleep(1500);
  try { rmSync(profile, {recursive: true, force: true}); } catch { /* Windows may still hold files */ }
  process.exit(process.exitCode ?? 0);
}
