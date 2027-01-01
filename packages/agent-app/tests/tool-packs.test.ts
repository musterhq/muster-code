import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {handleMcpMessage} from '../src/main/agent-tools/browser-mcp.ts';
import {BROWSER_TOOL_SPECS, textResult} from '../src/main/agent-tools/browser-tools.ts';
import {ComputerTools, handleComputerMessage} from '../src/main/agent-tools/computer-mcp.ts';
import {computerRunOptions} from '../src/runtime/domains/computer.ts';
import {adapterBrowser, createProviderAdapter, type CoreClient, type ProviderInput, type ProviderResult} from '../src/runtime/provider.ts';
import {BROWSER_NOTE, LAZY_BROWSER_NOTE, LAZY_COMPUTER_NOTE, MUSTER_COMPUTER_NOTE} from '../src/shared/computer-use.ts';
import {unwrapPackItem} from '../src/shared/tool-packs.ts';
import {OFFICE_TOOL_SPECS, OfficeToolHost, officeMcpServerSource, type OfficeToolResult} from '../src/runtime/office-agent-tools.ts';
import {requestsOfficeFiles} from '../src/shared/office-tools.ts';

type Reply = {id: number; result: {content?: {type: string; text?: string}[]; isError?: boolean; tools?: {name: string}[]}};
const ask = async (handle: (write: (line: string) => void) => Promise<void>): Promise<Reply> => { let out = ''; await handle(line => { out = line; }); return JSON.parse(out) as Reply; };
const textOf = (reply: Reply) => reply.result.content?.map(part => part.text ?? '').join('\n') ?? '';

// Spec: MUS-SPEC-04-1247C (docs/spec/clauses/04-context-window-and-compaction.md#mus-spec-04-1247c)
test('#1247 an on-demand browser or computer-use tool runs in the same turn through its proxy, with the same rules', async () => {
  // The in-app browser server, as Codex starts it for a chat that has not used the browser yet.
  const ran: {tool: string; args: unknown}[] = [];
  const browser = (message: Record<string, unknown>) => ask(write => handleMcpMessage({jsonrpc: '2.0', id: 1, ...message}, {call: async (tool, args) => { ran.push({tool, args}); return textResult(`ran ${tool}`); }, write, lazy: true}));
  assert.deepEqual((await browser({method: 'tools/list'})).result.tools!.map(tool => tool.name), ['browser_tool'], 'one small tool instead of 21');
  const index = await browser({method: 'tools/call', params: {name: 'browser_tool', arguments: {}}});
  for (const spec of BROWSER_TOOL_SPECS) assert.ok(textOf(index).includes(`${spec.name}: ${spec.description}`), `${spec.name} and its parameters are one call away`);
  assert.deepEqual(ran, [], 'asking for the parameters runs nothing');
  const navigate = await browser({method: 'tools/call', params: {name: 'browser_tool', arguments: {tool: 'browser_navigate', arguments: {url: 'https://example.com'}}}});
  assert.equal(textOf(navigate), 'ran browser_navigate');
  assert.deepEqual(ran, [{tool: 'browser_navigate', args: {url: 'https://example.com'}}], 'the real tool ran with the real arguments');
  await browser({method: 'tools/call', params: {name: 'browser_tool', arguments: {tool: 'render_html', arguments: '{"html":"<p>hi</p>","title":"Hi","height":120}'}}});
  assert.deepEqual(ran.at(-1), {tool: 'render_html', args: {html: '<p>hi</p>', title: 'Hi', height: 120}}, 'arguments sent as a JSON string mean the same call');
  const missing = await browser({method: 'tools/call', params: {name: 'browser_tool', arguments: {tool: 'browser_type'}}});
  assert.equal(missing.result.isError, true); assert.match(textOf(missing), /browser_type needs text; nothing ran/); assert.match(textOf(missing), /"secret"/, 'with the tool\'s parameters');
  const unknown = await browser({method: 'tools/call', params: {name: 'browser_tool', arguments: {tool: 'browser_teleport'}}});
  assert.equal(unknown.result.isError, true); assert.match(textOf(unknown), /Tools: browser_navigate, /);
  assert.equal(ran.length, 2, 'a wrong call runs nothing');

  // Muster's computer use in a read-only chat: the index lists only what it may run, and clicking still says why not.
  const computer = new ComputerTools(async () => { throw new Error('the helper must not be reached'); }, {readOnly: true});
  const call = (message: Record<string, unknown>) => ask(write => handleComputerMessage({jsonrpc: '2.0', id: 1, ...message}, computer, write, true));
  assert.deepEqual((await call({method: 'tools/list'})).result.tools!.map(tool => tool.name), ['computer_tool']);
  const list = textOf(await call({method: 'tools/call', params: {name: 'computer_tool', arguments: {}}}));
  assert.match(list, /get_app_state: /); assert.doesNotMatch(list, /^click: /m, 'read-only chats are not offered the actions');
  const click = await call({method: 'tools/call', params: {name: 'computer_tool', arguments: {tool: 'click', arguments: {app: 'Mail', element: 3}}}});
  assert.equal(click.result.isError, true); assert.match(textOf(click), /read-only/, 'the same refusal as calling click directly');

  // Without the flag both servers list every tool, as before.
  assert.equal((await ask(write => handleMcpMessage({jsonrpc: '2.0', id: 1, method: 'tools/list'}, {call: async () => textResult(''), write}))).result.tools!.length, BROWSER_TOOL_SPECS.length);
  assert.equal((await ask(write => handleComputerMessage({jsonrpc: '2.0', id: 1, method: 'tools/list'}, new ComputerTools(async () => ({})), write))).result.tools!.length, 12);
});

// Spec: MUS-SPEC-04-1247D (docs/spec/clauses/04-context-window-and-compaction.md#mus-spec-04-1247d)
test('#1247 the transcript and approvals see the real tool, and routes that do not need packs keep every tool', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'muster-1247-')); t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  const browser = join(dir, 'browser-mcp'), computer = join(dir, 'computer-mcp');
  await writeFile(browser, '#!/bin/sh\n', {mode: 0o755}); await writeFile(computer, '#!/bin/sh\n', {mode: 0o755});
  const chat = {id: 'c1', mode: 'agent', permissionMode: 'workspace'} as const;
  const lazy = computerRunOptions(chat, browser, computer, undefined, undefined, {browser: true, computer: true})!;
  assert.equal(lazy.configOverrides?.['mcp_servers.muster_browser.env.MUSTER_LAZY_TOOLS'], '1');
  assert.ok(lazy.developerInstructions.includes(LAZY_BROWSER_NOTE) && lazy.developerInstructions.includes(LAZY_COMPUTER_NOTE));

  // Codex: a proxy call reaches Muster as the tool it ran, and the approval prompt names that tool.
  const runs: Record<string, unknown>[] = [], events: Record<string, unknown>[] = [], requests: Record<string, unknown>[] = [];
  const core: CoreClient = {CODEX_RUN_LIFECYCLE_VERSION: 1, async runCodexAppServer(args) {
    runs.push(args);
    const run = args as unknown as {onEvent(method: string, params: Record<string, unknown>): void; onRequest(method: string, params: Record<string, unknown>): Promise<unknown>};
    run.onEvent('item/completed', {threadId: 'thread', item: {id: 'i1', type: 'mcpToolCall', server: 'muster_browser', tool: 'browser_tool', status: 'completed', arguments: {tool: 'browser_click', arguments: {ref: 'e12'}}}});
    await run.onRequest('mcpServer/elicitation/request', {serverName: 'muster_computer', message: 'Allow the muster_computer MCP server to run tool "computer_tool"?', _meta: {tool_params: {tool: 'click', arguments: {app: 'Mail', element: 3}}}});
    return {status: 'completed', finalMessage: 'ok', threadId: 'thread', turnId: `turn-${runs.length}`, dispatchState: 'dispatched'} as ProviderResult;
  }, async callCodexConversation() { return {}; }, async interruptActiveCodexTurn() { return false; }, clearCodexAppServerSessions() {}};
  const models = [{id: 'plain', name: 'Plain', toolSearch: false}, {id: 'search', name: 'Search', toolSearch: true}];
  const adapter = createProviderAdapter({core, instances: () => [{info: {id: 'codex', name: 'Codex', driver: 'codex-app-server', available: true, identityMasked: 'x', models}, command: '/unused', env: {}, sessionsRoot: ''}]});
  t.after(() => adapter.dispose());
  const input = (id: string, model: string): ProviderInput => ({chat: {id, mode: 'agent', providerId: 'codex', model, permissionMode: 'workspace'} as ProviderInput['chat'], cwd: dir, prompt: 'hi', developerInstructions: lazy.developerInstructions, configOverrides: lazy.configOverrides,
    onDelta() {}, onReasoning() {}, onEvent(method, params) { events.push({method, ...params}); }, async onRequest(method, params) { requests.push({method, ...params}); return undefined; }});
  await adapter.run(input('c1', 'plain'));
  type Sent = {developerInstructions: string; threadConfig?: {mcp_servers?: Record<string, {env?: Record<string, string>}>}};
  const lazyEnv = (sent: Sent, server: string) => sent.threadConfig?.mcp_servers?.[server]?.env?.MUSTER_LAZY_TOOLS;
  const sent = runs.at(-1) as Sent;
  assert.equal(lazyEnv(sent, 'muster_browser'), '1', 'a model without tool search gets the browser proxy');
  assert.equal(lazyEnv(sent, 'muster_computer'), '1', 'and the computer-use proxy');
  const item = events.find(event => event.method === 'item/completed')!.item as Record<string, unknown>;
  assert.deepEqual([item.server, item.tool, item.arguments], ['muster_browser', 'browser_click', {ref: 'e12'}], 'the transcript row is the real browser_click');
  assert.match(String(requests[0]!.message), /run tool "click"\?/, 'the approval card names the real action');
  assert.deepEqual(unwrapPackItem({type: 'mcpToolCall', server: 'muster_browser', tool: 'browser_tool', arguments: {}}).tool, 'browser_tool', 'asking for parameters stays a browser_tool row');

  // A model with tool search defers MCP schemas itself: full lists and the usual notes.
  await adapter.run(input('c2', 'search'));
  const search = runs.at(-1) as Sent;
  assert.ok(search.threadConfig?.mcp_servers?.muster_browser, 'the browser server is still there');
  assert.equal(lazyEnv(search, 'muster_browser'), undefined); assert.equal(lazyEnv(search, 'muster_computer'), undefined);
  assert.ok(search.developerInstructions.includes(BROWSER_NOTE) && search.developerInstructions.includes(MUSTER_COMPUTER_NOTE));
  assert.ok(!search.developerInstructions.includes(LAZY_BROWSER_NOTE));

  // Claude Code and the other MCP routes always load the full lists, named as before.
  const claude = adapterBrowser('claude-code-cli', 'agent', lazy.developerInstructions, lazy.configOverrides);
  assert.equal(claude.mcpServers?.muster_browser?.env?.MUSTER_LAZY_TOOLS, undefined);
  assert.match(claude.instructions ?? '', /mcp__muster_browser__browser_navigate/);
  assert.doesNotMatch(claude.instructions ?? '', /browser_tool|computer_tool/);
});

// Spec: MUS-SPEC-04-1247F (docs/spec/clauses/04-context-window-and-compaction.md#mus-spec-04-1247f)
test('#1247 office_tool runs office_verify and the other office tools in the same turn', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'muster-office-pack-')); t.after(() => rm(dir, {recursive: true, force: true}));
  const host = new OfficeToolHost({dir, execPath: process.execPath, knownChat: () => true, deps: {
    libraries: {ensure: async () => ({dir, command: 'node-with-office', versions: {}}) as never},
    render: async () => { throw new Error('render ran'); }, rendersDir: join(dir, 'renders'), cwd: () => dir, progress: () => {},
  }});
  const text = (result: OfficeToolResult) => result.content.map(part => part.type === 'text' ? part.text : '').join('\n');
  const index = await host.call('chat-1', 'office_tool', {});
  for (const spec of OFFICE_TOOL_SPECS) assert.ok(text(index).includes(`${spec.name}: ${spec.description}`), `${spec.name} and its parameters are one call away`);
  const missing = await host.call('chat-1', 'office_tool', {tool: 'office_verify'});
  assert.equal(missing.isError, true); assert.match(text(missing), /office_verify needs path; nothing ran/);
  await writeFile(join(dir, 'broken.docx'), 'not a zip');
  const verified = await host.call('chat-1', 'office_tool', {tool: 'office_verify', arguments: {path: 'broken.docx'}});
  assert.equal(verified.isError, true, 'office_verify ran and failed the broken file');
  assert.doesNotMatch(text(verified), /Unknown office tool|nothing ran/);
  assert.deepEqual(await host.call('chat-1', 'office_tool', {tool: 'office_render', arguments: {path: 'broken.docx'}}).then(result => result.isError), true, 'office_render runs through it too');
  assert.match(text(await host.call('chat-1', 'office_tool', {tool: 'office_teleport'})), /Tools: office_setup, office_render, office_verify/);
  // The stdio server lists the proxy only when started on demand, and both lists are baked in.
  assert.match(officeMcpServerSource(), /process\.env\.MUSTER_LAZY_TOOLS==='1'\?\[\{"name":"office_tool"/);
  assert.match(officeMcpServerSource(), /"name":"office_verify"/);
  for (const yes of ['write it up as report.docx', 'Make a spreadsheet of these costs', 'turn this into a slide deck', 'export a PDF', 'put it in an Excel sheet', 'check the Word document I attached']) assert.equal(requestsOfficeFiles(yes), true, yes);
  for (const no of ['hi', 'and again', 'fix the word count bug', 'refactor the presentation layer', 'she will excel at this', 'push the branch']) assert.equal(requestsOfficeFiles(no), false, no);
});
