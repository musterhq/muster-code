/**
 * The packaged smoke's agent terminal check (scripts/smoke-packaged.mjs) must only pass when an agent in the chat really
 * read that chat's terminal with the chat token Muster issued it. A refusal, an empty read or output without the run's
 * marker fails, and the same token presented for another chat must be refused. Runs the real TerminalToolHost, the
 * product's terminalRunOptions and the offline smoke ACP agent against synthetic terminal text in a temp dir.
 */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {TerminalToolHost} from '../src/runtime/terminal-agent-tools.ts';
import {terminalRunOptions} from '../src/runtime/domains/terminal.ts';
import {mcpServersFromOverrides} from '../src/runtime/adapters/shared.ts';
import {acpMcpServers} from '../src/runtime/adapters/grok-cli.ts';
import {CHAT_BINDING_REFUSED} from '../src/runtime/governance/chat-binding.ts';
import * as check from '../scripts/smoke-terminal-check.mjs';

const AGENT = join(import.meta.dirname, '..', 'scripts', 'smoke-acp-agent.cjs');
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** One ACP turn of the smoke agent with the MCP servers Muster would hand it; returns its answer and checks teardown. */
async function agentTurn(servers: ReturnType<typeof acpMcpServers>, prompt: string): Promise<string> {
  const child = spawn(process.execPath, [AGENT], {stdio: ['pipe', 'pipe', 'inherit']});
  let out = '', said = '';
  const waiting = new Map<number, (m: {result?: Record<string, unknown>}) => void>();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d: string) => {
    out += d;
    let i; while ((i = out.indexOf('\n')) >= 0) {
      const m = JSON.parse(out.slice(0, i)); out = out.slice(i + 1);
      if (m.method === 'session/update' && m.params.update.sessionUpdate === 'agent_message_chunk') said += m.params.update.content.text;
      else waiting.get(m.id)?.(m);
    }
  });
  let id = 0;
  const rpc = (method: string, params: unknown) => new Promise<{result?: Record<string, unknown>}>(resolve => { const n = ++id; waiting.set(n, resolve); child.stdin.write(JSON.stringify({jsonrpc: '2.0', id: n, method, params}) + '\n'); });
  const exited = new Promise(resolve => child.on('exit', resolve));
  try {
    await rpc('initialize', {protocolVersion: 1, clientCapabilities: {}});
    const session = await rpc('session/new', {cwd: tmpdir(), mcpServers: servers});
    const done = await rpc('session/prompt', {sessionId: session.result!.sessionId, prompt: [{type: 'text', text: prompt}]});
    assert.equal(done.result!.stopReason, 'end_turn');
  } finally {
    child.stdin.end();
    await Promise.race([exited, delay(5000)]);
    if (child.exitCode === null) child.kill();
  }
  assert.notEqual(child.exitCode, null, 'the smoke agent exits when Muster closes its stdin');
  const report = said.includes(check.REPORT_PREFIX) ? check.parseAgentReport(said) : undefined;
  for (const pid of report?.pids ?? []) {
    for (let i = 0; i < 50 && alive(pid); i++) await delay(20);
    assert.equal(alive(pid), false, `the terminal tool server ${pid} the agent started is gone after the turn`);
  }
  return said;
}

test('the smoke judges a terminal read: a refusal, an error, an empty read or a missing marker never passes', () => {
  const marker = check.uniqueMarker();
  assert.match(marker, /^MUSTER_SMOKE_[0-9A-F]{16}$/);
  assert.notEqual(marker, check.uniqueMarker());
  const typed = check.splitEcho(marker);
  assert.equal(typed.includes(marker), false, 'the typed command never holds the marker whole');
  assert.equal(typed.replace('""', '').trim(), `echo ${marker}`);
  assert.equal(check.CHAT_BINDING_REFUSED, CHAT_BINDING_REFUSED, 'the smoke recognises the product’s own refusal text');

  assert.equal(check.assertTerminalReadResult({isError: false, text: `$ echo x\n${marker}\n`}, marker), `$ echo x\n${marker}\n`);
  for (const [result, reason] of [
    [{isError: true, text: CHAT_BINDING_REFUSED}, /refused the chat token/],
    [{isError: false, text: `${CHAT_BINDING_REFUSED} ${marker}`}, /refused the chat token/],
    [{isError: false, text: 'The user has not allowed this chat to read their terminal. Ask them.'}, /not allowed/],
    [{isError: true, text: `Muster’s terminal is not reachable ${marker}`}, /could not reach/],
    [{isError: true, text: `output ${marker}`}, /returned an error/],
    [{isError: false, text: '[terminal has no output yet]'}, /no terminal output/],
    [{isError: false, text: ''}, /no terminal output/],
    [{isError: false, text: 'some other output'}, /did not return the terminal marker/],
    [undefined, /no terminal output/],
  ] as const) assert.throws(() => check.assertTerminalReadResult(result, marker), reason);
  assert.throws(() => check.assertTerminalReadResult({isError: false, text: 'x'}, ''), /no terminal marker/);

  assert.equal(check.assertCrossChatRefused({isError: true, text: CHAT_BINDING_REFUSED}, marker), CHAT_BINDING_REFUSED);
  for (const result of [{isError: false, text: marker}, {isError: false, text: CHAT_BINDING_REFUSED}, {isError: true, text: 'CALL_FAILED boom'}, {isError: true, text: `${CHAT_BINDING_REFUSED}\n${marker}`}, undefined])
    assert.throws(() => check.assertCrossChatRefused(result, marker), /was not refused/);

  assert.throws(() => check.parseAgentReport('echo:hi'), /did not report a terminal read/);
  assert.throws(() => check.parseAgentReport(`${check.REPORT_PREFIX}{"positive":{"isError":false,"text":"x"}}`), /no cross result/);
});

// Spec: MUS-SPEC-10-1247A (docs/spec/clauses/10-terminal-and-processes.md#mus-spec-10-1247a)
test('an agent reads its own chat’s terminal with the token Muster issued, and the same token is refused for another chat', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'muster-smoke-read-'));
  const marker = check.uniqueMarker();
  const host = new TerminalToolHost({dir, execPath: process.execPath, allowed: async chatId => chatId === 'chat-smoke' || chatId === 'chat-other', tails: chatId => [{title: 'sh', status: 'running', text: `$ ${check.splitEcho(marker).trim()}\n${chatId === 'chat-smoke' ? marker : 'other chat output'}\n`, truncated: false}]});
  t.after(async () => { host.dispose(); await fs.rm(dir, {recursive: true, force: true}); });
  const launcher = await host.start();
  const servers = (chatId: string, issue: (id: string) => string) => acpMcpServers(mcpServersFromOverrides(terminalRunOptions({id: chatId}, true, launcher, issue)!.configOverrides));

  const report = check.parseAgentReport(await agentTurn(servers('chat-smoke', id => host.chatToken(id)), `${check.READ_PROMPT} chat-other`));
  assert.match(check.assertTerminalReadResult(report.positive, marker), new RegExp(marker));
  assert.equal(check.assertCrossChatRefused(report.cross, marker), CHAT_BINDING_REFUSED);
  assert.equal(report.pids?.length, 2);

  // The original false pass: the chat's run carries a token that is not this chat's. The smoke must now fail on it.
  const forged = check.parseAgentReport(await agentTurn(servers('chat-smoke', () => host.chatToken('chat-other')), `${check.READ_PROMPT} chat-other`));
  assert.equal(forged.positive.text, CHAT_BINDING_REFUSED);
  assert.throws(() => check.assertTerminalReadResult(forged.positive, marker), /refused the chat token/);
  assert.throws(() => check.assertCrossChatRefused(forged.cross, marker), /was not refused/, 'chat-other’s own token works for chat-other, so it is no refusal proof');

  assert.equal(terminalRunOptions({id: 'chat-smoke'}, false, launcher, id => host.chatToken(id)), null, 'no terminal server when the user has not allowed it');
});

test('the packaged smoke only prints SMOKE OK after the agent read was judged by these checks', async () => {
  const smoke = await fs.readFile(join(import.meta.dirname, '..', 'scripts', 'smoke-packaged.mjs'), 'utf8');
  const read = smoke.indexOf('await readTerminalAsAgent(invoke, folder.id, chat.id, marker)');
  assert.ok(read > 0, 'the smoke runs the agent read');
  assert.ok(read < smoke.indexOf("console.log('SMOKE OK')"));
  assert.match(smoke, /assertTerminalReadResult\(report\.positive, marker\)/);
  assert.match(smoke, /assertCrossChatRefused\(report\.cross, marker\)/);
  assert.match(smoke, /fail\(`agent terminal read: /);
  assert.match(smoke, /if \(!process\.exitCode\) console\.log\('SMOKE OK'\)/);
  assert.doesNotMatch(smoke, /MUSTER_CHAT_TOKEN|chatToken\(/, 'the smoke never mints or handles a chat token itself');
});
