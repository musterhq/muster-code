import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test,type TestContext} from 'node:test';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentService} from '../src/runtime/service.ts';
import {createProviderAdapter,PROCESS_OWNERSHIP_RULE,type CoreClient,type ProviderAdapter,type ProviderInput,type ProviderResult} from '../src/runtime/provider.ts';
import {ContextLedger,CONTEXT_REFRESH_TURNS,estimateTokens,leanCodexFeatureOverrides,requestsConnectors} from '../src/runtime/context-budget.ts';
import {BROWSER_TOOL_SPECS} from '../src/main/agent-tools/browser-tools.ts';
import {BROWSER_MCP_LAUNCHER_ENV} from '../src/runtime/domains/computer.ts';
import {MAILBOX_TOOL_SPECS} from '../src/runtime/mailbox-agent-tools.ts';
import {RICH_CONTENT_GUIDANCE} from '../src/shared/rich-block.ts';
import {COMPUTER_MCP_LAUNCHER_ENV} from '../src/runtime/domains/computer.ts';
import {handleMcpMessage} from '../src/main/agent-tools/browser-mcp.ts';
import {ComputerTools,handleComputerMessage} from '../src/main/agent-tools/computer-mcp.ts';
import {textResult} from '../src/main/agent-tools/browser-tools.ts';
import {pluginSourceOptions} from '../src/runtime/plugin-providers.ts';
import {CANVAS_MCP,CANVAS_TOOL_SPECS} from '../src/runtime/canvas-agent-tools.ts';
import {OFFICE_MCP,OFFICE_TOOL_SPECS,officeListedTools} from '../src/runtime/office-agent-tools.ts';
import {ASK_MCP,ASK_USER_SPEC} from '../src/runtime/ask-user.ts';
import {REQUEST_SECRET_SPEC} from '../src/runtime/secret-requests.ts';
import {DELEGATION_TOOL_SPECS} from '../src/runtime/domains/delegation.ts';
import {DELEGATION_MCP} from '../src/shared/domains/delegation-protocol.ts';
import {MAILBOX_MCP} from '../src/runtime/mailbox-agent-tools.ts';
import {BACKGROUND_MCP,BACKGROUND_TOOL_SPECS} from '../src/runtime/background-agent-tools.ts';
import {TERMINAL_MCP,TERMINAL_TOOL_SPECS} from '../src/runtime/terminal-agent-tools.ts';

/** Budget for everything Muster itself adds to a default chat's turn (instructions, prompt preamble, its own MCP tools). */
const MUSTER_TURN_BUDGET_TOKENS = 6000;
const REQUEST = 'Write two paragraphs about git worktrees. No tools.';

async function directory(t:TestContext){const path=await mkdtemp(join(tmpdir(),'muster-budget-'));t.after(()=>rm(path,{recursive:true,force:true}));return path;}
async function until(check:()=>boolean){for(let i=0;i<1000;i++){if(check())return;await new Promise(resolve=>setImmediate(resolve));}assert.fail('condition not reached');}

test('connector requests are explicit; ordinary coding prose does not load ChatGPT apps',()=>{
  for(const yes of ['Summarise my unread Gmail','Put this in a Google Doc','file it in Notion','check [$gmail](app://connector_2128)','post it to Slack','use the GitHub connector'])assert.equal(requestsConnectors(yes),true,yes);
  for(const no of [REQUEST,'Push this branch to GitHub and open a PR','Explain the notion of ownership in Rust','Fix the database connection pool','Build a small teams page'])assert.equal(requestsConnectors(no),false,no);
});

test('lean Codex features: apps stay off for models without deferred tool search until a chat asks for a connector',()=>{
  assert.deepEqual(leanCodexFeatureOverrides({toolSearch:false,connectorsRequested:false}),['features.recommended_plugins=false','features.goals=false','features.apps=false']);
  assert.deepEqual(leanCodexFeatureOverrides({connectorsRequested:false}),['features.recommended_plugins=false','features.goals=false','features.apps=false'],'unknown catalog support counts as no deferral');
  assert.deepEqual(leanCodexFeatureOverrides({toolSearch:true,connectorsRequested:false}),['features.recommended_plugins=false','features.goals=false','features.apps=false'],'#1323: tool search does not make a whole catalog cheap; connectors wait until the chat needs one');
  assert.deepEqual(leanCodexFeatureOverrides({toolSearch:true,connectorsRequested:true,apps:['connector_figma']}),['features.recommended_plugins=false','features.goals=false','apps._default.enabled=false','apps.connector_figma.enabled=true'],'#1323: and then only the connectors it needs');
  assert.deepEqual(leanCodexFeatureOverrides({toolSearch:false,connectorsRequested:true}),['features.recommended_plugins=false','features.goals=false']);
  assert.ok(leanCodexFeatureOverrides({toolSearch:true,connectorsRequested:true,policy:'never'}).includes('features.apps=false'));
  assert.ok(!leanCodexFeatureOverrides({toolSearch:false,connectorsRequested:false,policy:'always'}).includes('features.apps=false'));
});

test('the Codex route sends the lean overrides; a connector request keeps apps on for the rest of the chat',async()=>{
  const runs:Record<string,unknown>[]=[];
  const core:CoreClient={CODEX_RUN_LIFECYCLE_VERSION:1,async runCodexAppServer(args){runs.push(args);return {status:'completed',finalMessage:'ok',threadId:'thread',turnId:`turn-${runs.length}`,dispatchState:'dispatched'} as ProviderResult;},async callCodexConversation(){return {};},async interruptActiveCodexTurn(){return false;},clearCodexAppServerSessions(){}};
  const adapter=createProviderAdapter({core,available:()=>true,command:'/unused'});
  const input=(prompt:string,connectorsRequested=false):ProviderInput=>({chat:{id:'c1',mode:'agent',providerId:'fixture'} as ProviderInput['chat'],cwd:'/unused',prompt,...(connectorsRequested?{connectorsRequested}:{}),onDelta(){},onReasoning(){},onEvent(){},async onRequest(){return undefined;}});
  const overrides=()=>runs.at(-1)!.configOverrides as string[];
  await adapter.run(input(REQUEST));
  assert.ok(overrides().includes('features.apps=false'));assert.ok(overrides().includes('features.recommended_plugins=false'));assert.ok(overrides().includes('features.goals=false'));
  await adapter.run(input('Summarise my Gmail',true));
  assert.ok(!overrides().includes('features.apps=false'));
  await adapter.run(input('thanks'));
  assert.ok(!overrides().includes('features.apps=false'),'sticky: the thread keeps its connectors instead of restarting the app-server again');
  adapter.dispose();
});

test('static context is sent once per provider thread and again after a new thread, a compaction or the refresh interval',()=>{
  const ledger=new ContextLedger(),project={label:'project',text:'Project: P\nShared goal: ship'},memory={label:'Memory (1)',text:'note'};
  assert.deepEqual(ledger.pending('c',null,[project,memory]),[project,memory]);
  ledger.delivered('c','t1',[project,memory]);
  assert.deepEqual(ledger.pending('c','t1',[project,memory]),[]);
  const changed={label:'Memory (1)',text:'another note'};
  assert.deepEqual(ledger.pending('c','t1',[project,changed]),[changed]);
  assert.deepEqual(ledger.pending('c','t2',[project]),[project],'a different thread holds none of it');
  ledger.forget('c');
  assert.deepEqual(ledger.pending('c','t1',[project]),[project],'after compaction everything goes out again');
  ledger.delivered('c','t1',[project]);
  for(let turn=1;turn<CONTEXT_REFRESH_TURNS;turn++)ledger.delivered('c','t1',[]);
  assert.deepEqual(ledger.pending('c','t1',[project]),[project],'periodic refresh for providers that trim history silently');
});

test(`budget: Muster adds under ${MUSTER_TURN_BUDGET_TOKENS} tokens to a default chat turn, and does not repeat static context`,async t=>{
  const dataDir=await directory(t);
  // The desktop app always runs the in-app browser bridge; count its tools and note like the live app does.
  const launcher=join(dataDir,'browser-mcp.sh');await writeFile(launcher,'#!/bin/sh\n',{mode:0o755});
  const previous=process.env[BROWSER_MCP_LAUNCHER_ENV];process.env[BROWSER_MCP_LAUNCHER_ENV]=launcher;
  t.after(()=>{if(previous===undefined)delete process.env[BROWSER_MCP_LAUNCHER_ENV];else process.env[BROWSER_MCP_LAUNCHER_ENV]=previous;});
  const inputs:ProviderInput[]=[];
  const provider:ProviderAdapter={info:()=>[{id:'hybrow',name:'Fixture',available:true,identityMasked:'fixture',models:[{id:'claude/claude-fable-5',name:'Fixture',toolSearch:false}]}],
    async run(input){inputs.push(input);return {status:'completed',finalMessage:'ok',threadId:'thread-1',turnId:`turn-${inputs.length}`,dispatchState:'dispatched'};},stop:async()=>true,dispose(){}};
  const service=createAgentService({dataDir,provider,onEvent(){}});t.after(()=>service.dispose());
  const folder=await service.invoke('folder.add',{path:dataDir});
  const project=await service.invoke('project.create',{name:'Docs',goal:'Explain git internals to new engineers. '.repeat(8),folderIds:[folder.id]});
  const chat=await service.invoke('chat.create',{folderId:folder.id,projectId:project.id});
  const settled=async()=>{for(let i=0;i<1000;i++){const status=(await service.invoke('app.snapshot',undefined)).chats.find(entry=>entry.id===chat.id)?.status;if(status!=='running'&&status!=='stopping')return;await new Promise(resolve=>setImmediate(resolve));}assert.fail('run did not settle');};
  const send=async(text:string)=>{const before=inputs.length;await service.invoke('chat.send',{id:chat.id,text,requestId:randomUUID()});await until(()=>inputs.length>before);await settled();return inputs.at(-1)!;};

  const first=await send(REQUEST);
  const preamble=first.prompt.slice(0,first.prompt.length-REQUEST.length);
  const browserTools=JSON.stringify(BROWSER_TOOL_SPECS.map(({name,description,inputSchema})=>({name,description,inputSchema})));
  // The provider adapter prepends its agent-mode process rule and the rich-block guidance to the contributors' instructions.
  // A project chat also gets the muster_mailbox tools (SBX-12/17); their schemas count against the same budget.
  const mailboxTools=first.configOverrides?.['mcp_servers.muster_mailbox.command']?JSON.stringify(MAILBOX_TOOL_SPECS):'';
  const parts={developerInstructions:estimateTokens(`${PROCESS_OWNERSHIP_RULE}\n\n${RICH_CONTENT_GUIDANCE}\n\n${first.developerInstructions??''}`),promptPreamble:estimateTokens(preamble),browserToolSchemas:estimateTokens(browserTools),mailboxToolSchemas:estimateTokens(mailboxTools)};
  const total=Object.values(parts).reduce((a,b)=>a+b,0);
  t.diagnostic(`Muster-added context, first turn: ${JSON.stringify(parts)} = ${total} tokens (chars/4)`);
  assert.ok(first.configOverrides?.['mcp_servers.muster_browser.command'],'the browser bridge is registered, so its schemas count');
  assert.ok(mailboxTools,'a project chat gets the mailbox tools, so their schemas count');
  assert.match(first.prompt,/Shared goal: Explain git internals/);
  assert.ok(total<MUSTER_TURN_BUDGET_TOKENS,`Muster adds ${total} tokens per default turn (budget ${MUSTER_TURN_BUDGET_TOKENS}): ${JSON.stringify(parts)}`);

  const second=await send('And a third paragraph.');
  assert.doesNotMatch(second.prompt,/Shared goal:/,'the thread already holds the unchanged project context');
  assert.equal(second.developerInstructions,first.developerInstructions,'developer instructions are thread-level and stable, so the provider keeps them once');
  assert.ok(estimateTokens(second.prompt)<estimateTokens(first.prompt));
});

test(`budget: a full mailbox inbox block rides within the ${MUSTER_TURN_BUDGET_TOKENS}-token turn budget and is sent once`,async t=>{
  const dataDir=await directory(t);
  const inputs:ProviderInput[]=[];
  const provider:ProviderAdapter={info:()=>[{id:'hybrow',name:'Fixture',available:true,identityMasked:'fixture',models:[{id:'claude/claude-fable-5',name:'Fixture',toolSearch:false}]}],
    async run(input){inputs.push(input);return {status:'completed',finalMessage:'ok',threadId:'thread-1',turnId:`turn-${inputs.length}`,dispatchState:'dispatched'};},stop:async()=>true,dispose(){}};
  const service=createAgentService({dataDir,provider,onEvent(){}});t.after(()=>service.dispose());
  const folder=await service.invoke('folder.add',{path:dataDir});
  const project=await service.invoke('project.create',{name:'Docs',goal:'Explain git internals.',folderIds:[folder.id]});
  const chat=await service.invoke('chat.create',{folderId:folder.id,projectId:project.id});
  // Worst case: more than a turn's worth of maximum-length mail.
  for(let index=0;index<10;index++)await service.invoke('mailbox.send',{to:{kind:'chat',id:chat.id},subject:'S'.repeat(200),body:`${index} `+'word '.repeat(1590)});
  const settled=async()=>{for(let i=0;i<1000;i++){const status=(await service.invoke('app.snapshot',undefined)).chats.find(entry=>entry.id===chat.id)?.status;if(status!=='running'&&status!=='stopping')return;await new Promise(resolve=>setImmediate(resolve));}assert.fail('run did not settle');};
  const send=async(text:string)=>{const before=inputs.length;await service.invoke('chat.send',{id:chat.id,text,requestId:randomUUID()});await until(()=>inputs.length>before);await settled();return inputs.at(-1)!;};
  const first=await send(REQUEST);
  const preamble=first.prompt.slice(0,first.prompt.length-REQUEST.length);
  const inbox=/<context source="mailbox">[\s\S]*?<\/context>/.exec(first.prompt)?.[0]??'';
  assert.ok(inbox,'the inbox block is in the prompt');
  const parts={developerInstructions:estimateTokens(`${PROCESS_OWNERSHIP_RULE}\n\n${RICH_CONTENT_GUIDANCE}\n\n${first.developerInstructions??''}`),promptPreamble:estimateTokens(preamble),mailboxToolSchemas:estimateTokens(JSON.stringify(MAILBOX_TOOL_SPECS)),browserToolSchemas:estimateTokens(JSON.stringify(BROWSER_TOOL_SPECS.map(({name,description,inputSchema})=>({name,description,inputSchema}))))};
  const total=Object.values(parts).reduce((a,b)=>a+b,0);
  t.diagnostic(`Full inbox turn: inbox block ${estimateTokens(inbox)} tokens; ${JSON.stringify(parts)} = ${total}`);
  assert.ok(estimateTokens(inbox)<1200,`inbox block is ${estimateTokens(inbox)} tokens`);
  assert.ok(total<MUSTER_TURN_BUDGET_TOKENS,`Muster adds ${total} tokens with a full inbox (budget ${MUSTER_TURN_BUDGET_TOKENS})`);
  for(let i=0;i<200&&(await service.invoke('mailbox.list',{chatId:chat.id})).pending>4;i++)await new Promise(resolve=>setTimeout(resolve,5));
  const second=await send('continue');
  assert.doesNotMatch(second.prompt,/^0 word/m,'delivered mail is not repeated');
  assert.match(second.prompt,/<context source="mailbox">[\s\S]*#\d+ message from the user/,'the queued remainder follows next turn');
});

/** F06 (#1247): what a plain message costs in Muster tool schemas on a model without tool search. Before the fix a default
 *  Agent chat carried about 5,749 tokens (browser about 2.8-3K, computer use about 1.6K) on every request. */
const PLAIN_CHAT_TOOL_SCHEMA_TOKENS = 1500;
const schemaTokens = (tools: readonly {name: string; description: string; inputSchema: unknown}[]) => estimateTokens(JSON.stringify(tools.map(({name, description, inputSchema}) => ({name, description, inputSchema}))));
/** The tool list every Muster MCP server of a run serves, asked from the browser and computer-use servers' own handlers with
 *  the run's environment; the other servers serve fixed lists. An unknown Muster server fails, so nothing goes uncounted. */
async function musterToolSchemas(overrides: ProviderInput['configOverrides']): Promise<Record<string, {tools: string[]; tokens: number}>> {
  const o = overrides ?? {}, env = (server: string, key: string) => o[`mcp_servers.${server}.env.${key}`];
  const listed = async (handle: (write: (line: string) => void) => Promise<void>) => { let out = ''; await handle(line => { out = line; }); return (JSON.parse(out) as {result: {tools: {name: string; description: string; inputSchema: unknown}[]}}).result.tools; };
  const fixed: Record<string, readonly {name: string; description: string; inputSchema: unknown}[]> = {[CANVAS_MCP]: CANVAS_TOOL_SPECS, [ASK_MCP]: [ASK_USER_SPEC, REQUEST_SECRET_SPEC], [DELEGATION_MCP]: DELEGATION_TOOL_SPECS, [MAILBOX_MCP]: MAILBOX_TOOL_SPECS, [BACKGROUND_MCP]: BACKGROUND_TOOL_SPECS, [TERMINAL_MCP]: TERMINAL_TOOL_SPECS};
  const out: Record<string, {tools: string[]; tokens: number}> = {};
  for (const key of Object.keys(o)) {
    const server = /^mcp_servers\.(muster_[a-z_]+)\.command$/.exec(key)?.[1];
    if (!server) continue;
    const tools = server === 'muster_browser'
      ? await listed(write => handleMcpMessage({jsonrpc: '2.0', id: 1, method: 'tools/list'}, {call: async () => textResult(''), write, lazy: env(server, 'MUSTER_LAZY_TOOLS') === '1'}))
      : server === 'muster_computer'
        ? await listed(write => handleComputerMessage({jsonrpc: '2.0', id: 1, method: 'tools/list'}, new ComputerTools(async () => ({}), {readOnly: env(server, 'MUSTER_COMPUTER_READ_ONLY') === '1'}), write, env(server, 'MUSTER_LAZY_TOOLS') === '1'))
        : server === OFFICE_MCP
          ? officeListedTools(env(server, 'MUSTER_LAZY_TOOLS') === '1')
          : fixed[server] ?? assert.fail(`uncounted Muster MCP server ${server}`);
    out[server] = {tools: tools.map(tool => tool.name), tokens: schemaTokens(tools)};
  }
  return out;
}
/** A default Agent chat (Workspace access, not in a project) on a model without tool search, with the browser bridge and
 *  Muster's computer use available as on a Mac, behind a fake provider that records each run and can report tool calls. */
async function plainAgentChat(t: TestContext) {
  const dataDir = await directory(t), home = await directory(t);
  const browser = join(dataDir, 'browser-mcp.sh'), computer = join(dataDir, 'computer-mcp.sh');
  await writeFile(browser, '#!/bin/sh\n', {mode: 0o755}); await writeFile(computer, '#!/bin/sh\n', {mode: 0o755});
  const saved = {browser: process.env[BROWSER_MCP_LAUNCHER_ENV], computer: process.env[COMPUTER_MCP_LAUNCHER_ENV]};
  process.env[BROWSER_MCP_LAUNCHER_ENV] = browser; process.env[COMPUTER_MCP_LAUNCHER_ENV] = computer; pluginSourceOptions.codexHome = home;
  t.after(() => {
    pluginSourceOptions.codexHome = undefined;
    for (const [env, value] of [[BROWSER_MCP_LAUNCHER_ENV, saved.browser], [COMPUTER_MCP_LAUNCHER_ENV, saved.computer]] as const) { if (value === undefined) delete process.env[env]; else process.env[env] = value; }
  });
  const inputs: ProviderInput[] = [], calls: Record<string, unknown>[][] = [];
  const provider: ProviderAdapter = {info: () => [{id: 'fixture', name: 'Fixture', available: true, identityMasked: 'fixture', models: [{id: 'gateway/model', name: 'Fixture', toolSearch: false}]}],
    async run(input) {
      inputs.push(input);
      for (const [index, item] of (calls.shift() ?? []).entries()) input.onEvent('item/completed', {threadId: 'thread-1', turnId: `turn-${inputs.length}`, item: {id: `tool-${inputs.length}-${index}`, type: 'mcpToolCall', status: 'completed', ...item}});
      return {status: 'completed', finalMessage: 'ok', threadId: 'thread-1', turnId: `turn-${inputs.length}`, dispatchState: 'dispatched'};
    }, stop: async () => true, dispose() {}};
  // The live app always runs the ask_user / request_secret server; tests turn it on here so its schemas count too.
  const service = createAgentService({dataDir, provider, onEvent() {}, askUserTools: true}); t.after(() => service.dispose());
  const folder = await service.invoke('folder.add', {path: dataDir});
  const chat = await service.invoke('chat.create', {folderId: folder.id});
  const settled = async () => { for (let i = 0; i < 1000; i++) { const status = (await service.invoke('app.snapshot', undefined)).chats.find(entry => entry.id === chat.id)?.status; if (status !== 'running' && status !== 'stopping') return; await new Promise(resolve => setImmediate(resolve)); } assert.fail('run did not settle'); };
  /** Sends a message; `toolCalls` are the tool calls the agent makes in that turn. */
  const send = async (text: string, toolCalls: Record<string, unknown>[] = []) => { calls.push(toolCalls); const before = inputs.length; await service.invoke('chat.send', {id: chat.id, text, requestId: randomUUID()}); await until(() => inputs.length > before); await settled(); return inputs.at(-1)!; };
  return {send};
}

// Spec: MUS-SPEC-04-1247A (docs/spec/clauses/04-context-window-and-compaction.md#mus-spec-04-1247a)
test('#1247 a plain hi in a default Agent chat on a model without tool search carries at most 1500 tokens of Muster tool schemas', async t => {
  const {send} = await plainAgentChat(t);
  const first = await send('hi');
  const servers = await musterToolSchemas(first.configOverrides);
  assert.ok(servers.muster_ask, 'the question and secret tools are counted');
  const total = Object.values(servers).reduce((sum, row) => sum + row.tokens, 0);
  t.diagnostic(`Muster tool schemas for "hi": ${JSON.stringify(Object.fromEntries(Object.entries(servers).map(([name, row]) => [name, row.tokens])))} = ${total} tokens (chars/4)`);
  assert.ok(servers.muster_browser && servers.muster_computer, 'the browser and computer-use servers are still registered: nothing is taken away');
  assert.ok(total <= PLAIN_CHAT_TOOL_SCHEMA_TOKENS, `a plain hi carries ${total} tokens of Muster tool schemas (budget ${PLAIN_CHAT_TOOL_SCHEMA_TOKENS})`);
  assert.match(first.developerInstructions ?? '', /browser_tool\(\{tool: "<name>"/, 'the notes say how to reach every browser tool in this turn');
  assert.match(first.developerInstructions ?? '', /computer_tool\(\{tool: "<name>"/, 'and every computer-use tool');
  assert.match(first.developerInstructions ?? '', /office_tool\(\{tool: "<name>"/, 'and every office tool');
  const second = await send('and again');
  assert.deepEqual(second.configOverrides, first.configOverrides, 'the tool list stays the same from turn to turn, so the provider can cache it');
});

// Spec: MUS-SPEC-04-1247B (docs/spec/clauses/04-context-window-and-compaction.md#mus-spec-04-1247b)
test('#1247 a chat that used the browser gets every browser tool on its later turns, and computer use once it used that too', async t => {
  const {send} = await plainAgentChat(t);
  await send('open example.com', [{server: 'muster_browser', tool: 'browser_tool', arguments: {tool: 'browser_navigate', arguments: {url: 'https://example.com'}}}]);
  const browserOn = await musterToolSchemas((await send('click the first link')).configOverrides);
  assert.deepEqual(browserOn.muster_browser!.tools, BROWSER_TOOL_SPECS.map(tool => tool.name), 'the full browser list is back');
  assert.deepEqual(browserOn.muster_computer!.tools, ['computer_tool'], 'computer use stays on demand until it is used');
  await send('now check Mail', [{server: 'muster_computer', tool: 'get_app_state', arguments: {app: 'Mail'}}]);
  const bothOn = await send('reply to it');
  const servers = await musterToolSchemas(bothOn.configOverrides);
  assert.equal(servers.muster_computer!.tools.length, 12, 'the full computer-use list is back');
  assert.doesNotMatch(bothOn.developerInstructions ?? '', /browser_tool|computer_tool/, 'the notes name the tools directly again');
});

// Spec: MUS-SPEC-04-1247E (docs/spec/clauses/04-context-window-and-compaction.md#mus-spec-04-1247e)
test('#1247 an office request gets every office tool, office_verify included, and a plain chat reaches them through office_tool', async t => {
  const officeTools = OFFICE_TOOL_SPECS.map(tool => tool.name);
  assert.ok(officeTools.includes('office_verify'));
  const {send} = await plainAgentChat(t);
  const hi = await send('hi');
  assert.deepEqual((await musterToolSchemas(hi.configOverrides)).muster_office!.tools, ['office_tool'], 'a plain chat lists only the office proxy');
  for (const tool of officeTools) assert.ok((hi.developerInstructions ?? '').includes(`office_tool "${tool}"`), `the notes say how to reach ${tool} in this turn`);
  const asked = await send('Put the Q3 numbers in budget.xlsx and write a short summary in a Word document');
  assert.deepEqual((await musterToolSchemas(asked.configOverrides)).muster_office!.tools, officeTools, 'an office request lists every office tool in that turn');
  assert.match(asked.developerInstructions ?? '', /muster_office office_verify on every \.docx or \.xlsx you saved/);
  assert.doesNotMatch(asked.developerInstructions ?? '', /office_tool/);
  const later = await send('thanks');
  assert.deepEqual((await musterToolSchemas(later.configOverrides)).muster_office!.tools, officeTools, 'and on the turns after it');

  const other = await plainAgentChat(t);
  await other.send('check what I saved', [{server: OFFICE_MCP, tool: 'office_tool', arguments: {tool: 'office_verify', arguments: {path: 'notes.txt'}}}]);
  const used = await other.send('ok');
  assert.deepEqual((await musterToolSchemas(used.configOverrides)).muster_office!.tools, officeTools, 'a chat that used an office tool through the proxy gets every office tool next turn');
});
