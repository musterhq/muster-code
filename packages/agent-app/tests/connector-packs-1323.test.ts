/** #1323: connector tool packs load only when a chat needs them. With 18 connectors (835 tools) enabled, a first request that
 *  uses none carries no connector schema, on a model with deferred tool search too; a connector the chat names, used or
 *  loaded through the muster_connectors lookup brings only its own tools, and core tools and sub-agents stay on (#756). */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createAgentService} from '../src/runtime/service.ts';
import {adapterBrowser, createProviderAdapter, type CoreClient} from '../src/runtime/provider.ts';
import {claudeLaneAllowed} from '../src/runtime/claude-lane.ts';
import {CLAUDE_CODE_LANE_DRIVER, CLAUDE_LANE_DRIVER} from '../src/shared/provider-lanes.ts';
import {estimateTokens} from '../src/runtime/context-budget.ts';
import {CONNECTOR_MCP, CONNECTOR_TOOL_NOTE, CONNECTOR_TOOL_SPECS, ConnectorUse, callConnectorTool, historyConnectors} from '../src/runtime/connector-use.ts';
import type {ProviderInfo, TimelineItem} from '../src/shared/protocol.ts';

/** The measured route's window (tokens). */
const WINDOW = 258_000;
const FIGMA = 'connector_figma', GITHUB = 'connector_github', DRIVE = 'connector_drive';
/** 18 connectors, 835 tools, each tool with a description and input schema about the size cached for real connectors. */
const CONNECTORS: [string, string, number][] = [[FIGMA, 'Figma', 46], [GITHUB, 'GitHub', 91], [DRIVE, 'Google Drive', 45], ['connector_gmail', 'Gmail', 38], ['connector_slack', 'Slack', 52],
  ['connector_notion', 'Notion', 44], ['connector_linear', 'Linear', 61], ['connector_jira', 'Atlassian Rovo', 70], ['connector_hubspot', 'HubSpot', 58], ['connector_asana', 'Asana', 40],
  ['connector_calendar', 'Google Calendar', 22], ['connector_outlook', 'Microsoft Outlook Email', 30], ['connector_teams', 'Teams', 28], ['connector_dropbox', 'Dropbox', 26], ['connector_box', 'Box', 24],
  ['connector_stripe', 'Stripe', 60], ['connector_supabase', 'Supabase', 48], ['connector_canva', 'Canva', 52]];
const TOOLS = CONNECTORS.flatMap(([id, name, count]) => Array.from({length: count}, (_, n) => ({server_name: 'codex_apps', connector_id: id, connector_name: name, connector_description: `Work with ${name} from the chat.`, tool_name: `${name.toLowerCase().replace(/\W+/g, '_')}_t${n}`,
  tool: {description: `${name} tool ${n}: ${'does one precise thing with the named resource and returns its result. '.repeat(12)}`, inputSchema: {type: 'object', properties: Object.fromEntries(Array.from({length: 14}, (_, k) => [`field_${k}`, {type: 'string', description: `Field ${k} of the ${name} request, as the service documents it in its API reference.`}]))}}})));

/** What the app-server puts in a request for these overrides: no connector tool with apps off; only the enabled apps when scoped. */
function sentConnectorTools(overrides: string[]) {
  if (overrides.includes('features.apps=false')) return [];
  if (!overrides.includes('apps._default.enabled=false')) return TOOLS;
  const on = new Set(overrides.map(value => /^apps\.(.+)\.enabled=true$/.exec(value)?.[1]).filter(Boolean));
  return TOOLS.filter(tool => on.has(tool.connector_id));
}
const tokens = (tools: readonly unknown[]) => tools.reduce<number>((sum, tool) => sum + estimateTokens(JSON.stringify(tool)), 0);

async function directory(t: TestContext) { const path = await mkdtemp(join(tmpdir(), 'muster-1323-')); t.after(() => rm(path, {recursive: true, force: true, maxRetries: 5})); return path; }
async function until(check: () => Promise<boolean>) { for (let i = 0; i < 1000; i++) { if (await check()) return; await delay(5); } assert.fail('run did not settle'); }
/** `lookup`: the muster_connectors server as the run's thread config carries it (MCP settings never go on the command line). */
type Launch = {overrides: string[]; instructions: string; prompt: string; lookup?: {command?: string; env?: {MUSTER_CHAT_ID?: string; MUSTER_CHAT_TOKEN?: string}}};
type Step = (launch: Launch, emit: (method: string, params: Record<string, unknown>) => void) => Promise<void> | void;

async function codexHome(t: TestContext) {
  const home = await directory(t);
  await mkdir(join(home, 'cache', 'codex_apps_tools'), {recursive: true});
  await writeFile(join(home, 'cache', 'codex_apps_tools', 'a.json'), JSON.stringify({schema_version: 1, tools: TOOLS}));
  return home;
}
/** An app-server route with these connectors cached, the real service and provider adapter, and a fake core that records launches. */
async function codexChat(t: TestContext, options: {toolSearch?: boolean; home?: string; dataDir?: string; chatId?: string; steps?: Record<number, Step>} = {}) {
  const home = options.home ?? await codexHome(t), dataDir = options.dataDir ?? await directory(t);
  const launches: Launch[] = [];
  const core: CoreClient = {CODEX_RUN_LIFECYCLE_VERSION: 1,
    async runCodexAppServer(args) {
      const servers = (args.threadConfig as {mcp_servers?: Record<string, Launch['lookup']>} | undefined)?.mcp_servers;
      const launch: Launch = {overrides: args.configOverrides as string[], instructions: String(args.developerInstructions ?? ''), prompt: String(args.prompt ?? ''), ...(servers?.[CONNECTOR_MCP] ? {lookup: servers[CONNECTOR_MCP]} : {})};
      launches.push(launch);
      await options.steps?.[launches.length]?.(launch, (method, params) => (args.onEvent as (m: string, p: Record<string, unknown>) => void)(method, {threadId: 't', turnId: `u${launches.length}`, ...params}));
      return {status: 'completed', finalMessage: 'ok', dispatchState: 'dispatched', threadId: 't', turnId: `u${launches.length}`};
    },
    async callCodexConversation() { return {}; }, async interruptActiveCodexTurn() { return false; }, clearCodexAppServerSessions() {}, hasLiveCodexConversation() { return true; }};
  const info: ProviderInfo = {id: 'codex', name: 'Engine route', driver: 'codex-app-server', available: true, identityMasked: 'x', bindingId: 'codex', models: [{id: 'm', name: 'Model', contextWindow: WINDOW, ...(options.toolSearch === undefined ? {} : {toolSearch: options.toolSearch})}]};
  const provider = createProviderAdapter({core, instances: () => [{info, command: '/unused', env: {CODEX_HOME: home}, sessionsRoot: join(home, 'sessions')}]});
  const service = createAgentService({dataDir, provider, connectorTools: true, onEvent() {}});
  let disposed = false;
  const dispose = async () => { if (disposed) return; disposed = true; await service.dispose(); provider.dispose(); };
  t.after(dispose);
  const chatId = options.chatId ?? (await service.invoke('chat.create', {folderId: (await service.invoke('folder.add', {path: dataDir})).id})).id;
  const settled = async (count: number) => until(async () => { const status = (await service.invoke('app.snapshot', undefined)).chats.find(entry => entry.id === chatId)?.status; return launches.length >= count && status !== 'running' && status !== 'stopping' && status !== 'queued'; });
  // The lookup tool host starts asynchronously; a chat's first send waits for it like a person would.
  await until(async () => { try { await readFile(join(dataDir, 'agent-tools', 'connectors', `${CONNECTOR_MCP}-endpoint.json`)); return true; } catch { return false; } });
  const send = async (text: string) => { const before = launches.length; await service.invoke('chat.send', {id: chatId, text, requestId: randomUUID()}); await settled(before + 1); return launches.at(-1)!; };
  return {send, launches, settled, chatId, home, dataDir, dispose};
}
const apps = (overrides: string[]) => overrides.filter(value => value.startsWith('apps.') || value.startsWith('features.apps'));

// Spec: MUS-SPEC-14-1323A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1323a)
test('with 835 connector tools enabled and none used, the first request carries no connector schema; a named connector brings only its own tools', async t => {
  assert.equal(TOOLS.length, 835);
  const everything = tokens(TOOLS);
  assert.ok(everything > WINDOW, `the whole catalog alone (~${everything} tokens) is over the ${WINDOW}-token window, as measured`);
  for (const toolSearch of [true, false]) {
    const {send} = await codexChat(t, {toolSearch});
    const first = await send('Refactor the parser and spawn sub-agents for the tests');
    const sent = sentConnectorTools(first.overrides);
    assert.deepEqual(apps(first.overrides), ['features.apps=false'], `tool search ${toolSearch}: no connector loads`);
    assert.equal(sent.length, 0, 'no connector tool rides on the first request');
    assert.ok(first.overrides.includes('features.multi_agent=true'), 'sub-agents stay on');
    assert.ok(first.lookup?.command, 'the lookup is offered instead');
    assert.ok(first.instructions.includes(CONNECTOR_TOOL_NOTE), 'and the agent is told how to use it');
    const lookup = tokens(CONNECTOR_TOOL_SPECS), firstRequest = estimateTokens(first.instructions) + estimateTokens(first.prompt) + lookup;
    assert.ok(lookup < 300, `the lookup costs ~${lookup} tokens`);
    assert.ok(firstRequest < WINDOW / 20, `Muster's part of the first request (~${firstRequest} tokens) is far below the window`);
    const figma = await send('Check the latest frames in my Figma file');
    assert.deepEqual(apps(figma.overrides), ['apps._default.enabled=false', `apps.${FIGMA}.enabled=true`], `tool search ${toolSearch}: only Figma`);
    assert.equal(sentConnectorTools(figma.overrides).length, 46, 'Figma’s 46 tools and no others');
    assert.ok(tokens(sentConnectorTools(figma.overrides)) < everything / 10);
    assert.deepEqual(apps((await send('Thanks, carry on')).overrides), apps(figma.overrides), 'a later turn keeps it');
  }
});

// Spec: MUS-SPEC-14-1323B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1323b)
test('a connector the chat used stays loaded, alone, and a chat that named one keeps it after a restart', async t => {
  // An app link Muster cannot match to a cached connector loads the catalog, as before; the agent then uses one Figma tool.
  const figmaTool = TOOLS.find(tool => tool.connector_id === FIGMA)!.tool_name;
  const used = await codexChat(t, {toolSearch: true, steps: {1: (_launch, emit) => emit('item/completed', {item: {id: 'call-1', type: 'mcpToolCall', server: 'codex_apps', tool: figmaTool, status: 'completed', arguments: {}}})}});
  const first = await used.send('Check the design with [$design](app://connector_unknown)');
  assert.equal(sentConnectorTools(first.overrides).length, 835, 'an unmatched connector request still loads the catalog');
  const next = await used.send('Good, now tidy up the copy');
  assert.deepEqual(apps(next.overrides), ['apps._default.enabled=false', `apps.${FIGMA}.enabled=true`], 'the connector it used stays, the rest of the catalog does not');
  await used.dispose();
  // Same chat after a restart: its history names Google Drive, so the first turn loads Drive without being asked again.
  const before = await codexChat(t, {toolSearch: true});
  await before.send('Open a draft in Google Drive with the summary');
  await before.dispose();
  const after = await codexChat(t, {toolSearch: true, home: before.home, dataDir: before.dataDir, chatId: before.chatId});
  assert.deepEqual(apps((await after.send('and make the title shorter')).overrides), ['apps._default.enabled=false', `apps.${DRIVE}.enabled=true`]);
});

// Spec: MUS-SPEC-14-1323C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1323c)
test('the agent finds and loads a connector through the lookup, and its next turn starts with only that connector’s tools', async t => {
  const answers: string[] = [];
  const call = async (launch: Launch, dataDir: string, tool: string, args: Record<string, unknown>) => {
    const {url, token} = JSON.parse(await readFile(join(dataDir, 'agent-tools', 'connectors', `${CONNECTOR_MCP}-endpoint.json`), 'utf8')) as {url: string; token: string};
    const chatId = launch.lookup!.env!.MUSTER_CHAT_ID!, chatToken = launch.lookup!.env!.MUSTER_CHAT_TOKEN!;
    const response = await fetch(url, {method: 'POST', headers: {'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-muster-chat-token': chatToken}, body: JSON.stringify({chatId, tool, arguments: args})});
    const body = await response.json() as {content: {text: string}[]};
    answers.push(body.content[0]!.text);
  };
  let dataDir = '';
  const chat = await codexChat(t, {toolSearch: false, steps: {1: async launch => { await call(launch, dataDir, 'find_connectors', {query: 'git'}); await call(launch, dataDir, 'load_connector', {names: ['GitHub']}); }}});
  dataDir = chat.dataDir;
  const first = await chat.send('Triage the open issues in our tracker');
  assert.deepEqual(apps(first.overrides), ['features.apps=false'], 'the turn that asked starts without connectors');
  assert.match(answers[0]!, /GitHub \(connector_github\): Work with GitHub from the chat\. \(91 tools\)/, 'find_connectors lists it by name and one-line description');
  assert.doesNotMatch(answers[0]!, /Figma/, 'filtered by the query');
  assert.match(answers[1]!, /Loaded GitHub \(91 tools\)/);
  await chat.settled(2);
  const next = chat.launches[1]!;
  assert.match(next.prompt, /GitHub connector is loaded now/, 'Muster starts the next turn itself');
  assert.deepEqual(apps(next.overrides), ['apps._default.enabled=false', `apps.${GITHUB}.enabled=true`], 'with only GitHub');
  assert.ok(next.overrides.includes('features.multi_agent=true'));
  assert.equal(chat.launches.length, 2, 'one continuation, not a loop');
});

// Spec: MUS-SPEC-14-1323D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1323d)
test('the lookup refuses an unknown connector and says when one is already loaded; history counts names, uses and loads; other lanes never get it', () => {
  const catalog = CONNECTORS.map(([id, name, count]) => ({id, name, tools: TOOLS.filter(tool => tool.connector_id === id).map(tool => tool.tool_name).slice(0, count)}));
  const use = new ConnectorUse();
  assert.equal(callConnectorTool(use, 'c', catalog, 'load_connector', {names: ['Nonexistent']}).isError, true);
  assert.equal(callConnectorTool(use, 'c', [], 'find_connectors', {}).isError, true, 'no catalog: nothing to list');
  callConnectorTool(use, 'c', catalog, 'load_connector', {names: ['figma']});
  assert.match((callConnectorTool(use, 'c', catalog, 'load_connector', {names: ['Figma']}).content[0] as {text: string}).text, /already loaded/);
  assert.deepEqual(use.takeLoaded('c'), [FIGMA]); assert.deepEqual(use.takeLoaded('c'), [], 'once');
  const item = (kind: TimelineItem['kind'], text: string, data?: Record<string, unknown>): TimelineItem => ({id: randomUUID(), chatId: 'c', kind, text, createdAt: '2027-01-01T00:00:00.000Z', status: 'completed', ...(data ? {data} : {})});
  assert.deepEqual(historyConnectors([item('user', 'Refactor the parser'), item('assistant', 'Slack is great')], catalog), [], 'prose and replies load nothing');
  assert.deepEqual(new Set(historyConnectors([item('user', 'post it to Slack'), item('tool', 'x', {server: CONNECTOR_MCP, tool: 'load_connector', arguments: JSON.stringify({names: ['Linear']})}), item('tool', 'y', {server: 'codex_apps', tool: TOOLS.find(tool => tool.connector_id === 'connector_stripe')!.tool_name})], catalog)),
    new Set(['connector_slack', 'connector_linear', 'connector_stripe']));
  // The lookup serves only the app-server's connectors: it never keeps a turn off another lane, and no other lane gets it.
  const lookup = {[`mcp_servers.${CONNECTOR_MCP}.command`]: '/launcher', [`mcp_servers.${CONNECTOR_MCP}.env.MUSTER_CHAT_ID`]: 'c'};
  assert.equal(claudeLaneAllowed('full', lookup), true);
  for (const driver of [CLAUDE_LANE_DRIVER, CLAUDE_CODE_LANE_DRIVER]) {
    const routed = adapterBrowser(driver, 'agent', `Be brief.\n\n${CONNECTOR_TOOL_NOTE}`, lookup);
    assert.equal(routed.mcpServers?.[CONNECTOR_MCP], undefined, `${driver}: no lookup server`);
    assert.ok(!routed.instructions?.includes(CONNECTOR_MCP), `${driver}: and no note about it`);
  }
});
