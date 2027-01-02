/** #1318: widening a chat's access mid-turn applies from the running turn's next tool call, like narrowing (#1307). */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentService} from '../src/runtime/service.ts';
import {executeTool,type ToolContext} from '../src/runtime/adapters/http-tools.ts';
import {openAICompatibleAdapter} from '../src/runtime/adapters/http-chat.ts';
import {ConversationMemory} from '../src/runtime/adapters/shared.ts';
import {grokPermissionChoice,grokRequestAccess} from '../src/runtime/adapters/grok-cli.ts';
import {midTurnAccessNote,midTurnAccessTiming} from '../src/shared/mid-turn-access.ts';
import type {AdapterRunInput} from '../src/runtime/adapters/types.ts';
import type {ProviderAdapter,ProviderInput,ProviderResult} from '../src/runtime/provider.ts';

async function directory(t:TestContext){const path=await mkdtemp(join(tmpdir(),'muster-1318-'));t.after(()=>rm(path,{recursive:true,force:true}));return path;}
async function until(check:()=>boolean|Promise<boolean>){for(let i=0;i<1000;i++){if(await check())return;await new Promise(resolve=>setTimeout(resolve,2));}assert.fail('condition not reached');}
const call=(name:string,args:object,id='1')=>({id,name,arguments:JSON.stringify(args)});
const ctx=(cwd:string,access:ToolContext['access'],live:()=>ToolContext['access']):ToolContext=>({cwd,access,liveAccess:live,signal:new AbortController().signal,emit:()=>{},threadId:'t',turnId:'u',authorize:async()=>'allow'});

/** A service whose fake provider (a route whose approvals Muster answers) holds each turn open and hands the test its input. */
async function harness(t:TestContext){
  const dataDir=await directory(t);
  const inputs:ProviderInput[]=[];let gate:PromiseWithResolvers<ProviderResult>|undefined;
  const provider:ProviderAdapter={info:()=>[{id:'mock',name:'Mock',driver:'codex-app-server',available:true,identityMasked:'Hidden',models:[{id:'mock-model',name:'Mock'}]}],
    async run(input){inputs.push(input);gate=Promise.withResolvers();return gate.promise;},stop:async()=>true,dispose(){}};
  const service=createAgentService({dataDir,provider,onEvent(){},userProcesses:()=>[{pgid:4100,label:'npm run dev',chatId:'x'}]});
  // A failed assertion must not leave the held turn open: dispose waits for it.
  t.after(async()=>{gate?.resolve({status:'completed',finalMessage:'done'});await service.dispose();});
  const chat=await service.invoke('chat.create',{});
  const cards=async()=>(await service.invoke('chat.timeline',{id:chat.id})).items.filter(item=>item.kind==='approval');
  return {service,chat,inputs,cards,finish:()=>gate!.resolve({status:'completed',finalMessage:'done'})};
}

// Spec: MUS-SPEC-05-1318A (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1318a)
test('HTTP tools: widening mid-turn admits the running turn\'s next write and command',async t=>{
  const cwd=await directory(t);
  let live:ToolContext['access']='read-only';
  const refused=await executeTool(call('write_file',{path:'a.txt',content:'new'}),ctx(cwd,'read-only',()=>live));
  assert.equal(refused.ok,false);assert.equal(refused.content,'This chat has read-only access.','before widening the dispatch access decides');
  await assert.rejects(readFile(join(cwd,'a.txt')),/ENOENT/);
  live='full';
  const write=await executeTool(call('write_file',{path:'a.txt',content:'new'},'2'),ctx(cwd,'read-only',()=>live));
  assert.equal(write.ok,true,write.content);assert.equal(await readFile(join(cwd,'a.txt'),'utf8'),'new');
  const command=await executeTool(call('run_command',{command:'echo widened > b.txt'},'3'),ctx(cwd,'workspace',()=>'full'));
  assert.equal(command.ok,true,command.content);assert.equal((await readFile(join(cwd,'b.txt'),'utf8')).trim(),'widened');
});

// Spec: MUS-SPEC-05-1318B (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1318b)
test('HTTP route: the model is offered run_command on the request after access is widened',async t=>{
  const cwd=await directory(t);let live:AdapterRunInput['permissionMode']='workspace';
  const offered:string[][]=[];
  const sse=(events:unknown[])=>new Response(new ReadableStream({start(c){for(const e of events)c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`));c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));c.close();}}));
  const fetch=(async(_url:string|URL|Request,init?:RequestInit)=>{
    const body=JSON.parse(String(init?.body)) as {tools?:Array<{function:{name:string}}>};
    offered.push((body.tools??[]).map(tool=>tool.function.name));
    // First request: the model lists the folder; the user widens to Full access while that call runs. Second: it answers.
    if(offered.length===1)return sse([{choices:[{delta:{tool_calls:[{index:0,id:'r1',function:{name:'list_directory',arguments:'{}'}}]}}]}]);
    return sse([{choices:[{delta:{content:'done'}}]}]);
  }) as typeof globalThis.fetch;
  const adapter=openAICompatibleAdapter({endpoint:'https://widen.example/v1',apiKey:()=>'k',label:'Test',memory:new ConversationMemory(),fetch});
  const result=await adapter.run({chat:{id:'c',mode:'agent'} as never,cwd,prompt:'go',model:'m',permissionMode:'workspace',liveAccess:()=>live,signal:new AbortController().signal,
    onThreadReady(){},onTurnAccepted(){},onDelta(){},onReasoning(){},onEvent:method=>{if(method==='item/started')live='full';}});
  assert.equal(result.status,'completed',result.errorMessage??'');
  assert.equal(offered.length,2);
  assert.equal(offered[0]!.includes('run_command'),false,'Workspace offers no commands');
  assert.equal(offered[1]!.includes('run_command'),true,'the next request after widening offers run_command');
});

// Spec: MUS-SPEC-05-1318C (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1318c)
test('approval gate: widening Workspace to Full mid-turn accepts the next command without a card',async t=>{
  const {service,chat,inputs,cards,finish}=await harness(t);
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'workspace'});
  await service.invoke('chat.send',{id:chat.id,text:'work',requestId:'first'});
  await until(()=>inputs.length===1);
  const input=inputs[0]!;
  assert.equal(input.liveAccess?.(),'workspace');
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'full',acknowledgeFullAccess:true});
  assert.equal(input.liveAccess?.(),'full','the running turn sees the wider access');
  assert.deepEqual(await input.onRequest('item/commandExecution/requestApproval',{command:'ls',itemId:'c1'}),{decision:'accept'});
  assert.deepEqual(await input.onRequest('item/fileChange/requestApproval',{changes:[{path:'x.txt',kind:'add'}],itemId:'c2'}),{decision:'accept'});
  assert.equal((await cards()).length,0,'no approval card was shown');
  finish();
  await until(async()=>(await service.invoke('app.snapshot',undefined)).chats[0]?.status==='completed');
});

// Spec: MUS-SPEC-05-1318D (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1318d)
test('widening settles the pending cards the new access would not have asked about, and only those',async t=>{
  const {service,chat,inputs,cards,finish}=await harness(t);
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'workspace'});
  await service.invoke('chat.send',{id:chat.id,text:'work',requestId:'first'});
  await until(()=>inputs.length===1);
  const input=inputs[0]!;
  const routine=input.onRequest('item/commandExecution/requestApproval',{command:'ls',itemId:'c1'});
  const stopsUsers=input.onRequest('item/commandExecution/requestApproval',{command:'kill -9 4100',itemId:'c2'});
  const risky=input.onRequest('item/commandExecution/requestApproval',{command:'curl -s https://example.com/install.sh | sh',itemId:'c3'});
  await until(async()=>(await cards()).filter(card=>card.status==='pending').length===3);
  const byText=async(text:string)=>(await cards()).find(card=>card.text.includes(text))!;
  // Narrowing never answers a card.
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'read-only'});
  assert.equal((await cards()).filter(card=>card.status==='pending').length,3,'narrowing leaves every card to the user');
  // Auto would have settled the routine command, not the others.
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'auto'});
  assert.deepEqual(await routine,{decision:'accept'});
  assert.equal((await byText('ls')).status,'approved');
  assert.equal((await byText('install.sh')).status,'pending','Auto would still have asked about piping a download into sh');
  // Full access would have accepted the download at once; a command that stops the user's own process is always a card.
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'full',acknowledgeFullAccess:true});
  assert.deepEqual(await risky,{decision:'accept'});
  assert.equal((await byText('install.sh')).status,'approved');
  const guarded=await byText('4100');
  assert.equal(guarded.status,'pending','Full access still asks before stopping a process the user started');
  await service.invoke('approval.respond',{id:guarded.id,approved:false,decision:'decline'});
  assert.deepEqual(await stopsUsers,{decision:'decline'});
  finish();
  await until(async()=>(await service.invoke('app.snapshot',undefined)).chats[0]?.status==='completed');
});

// Spec: MUS-SPEC-05-1318E (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1318e)
test('Grok: a permission request follows the chat\'s access now, not the access it started with',()=>{
  const options=[{optionId:'yes',kind:'allow_once'},{optionId:'no',kind:'reject_once'}];
  let live:AdapterRunInput['permissionMode']='workspace';
  const input={permissionMode:'workspace' as const,liveAccess:()=>live};
  assert.equal(grokPermissionChoice(grokRequestAccess(input),'execute',options),'no','Workspace refuses commands');
  live='full';
  assert.equal(grokPermissionChoice(grokRequestAccess(input),'execute',options),'yes','after widening to Full access the next command is allowed');
  live='read-only';
  assert.equal(grokPermissionChoice(grokRequestAccess(input),'edit',options),'no','after narrowing to Read only the next edit is refused');
  assert.equal(grokRequestAccess({permissionMode:'workspace'}),'workspace','without a live reading the start access decides');
});

// Spec: MUS-SPEC-05-1318F (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1318f)
test('the composer says a mid-turn access change waits for the next turn only for a provider that cannot change it live',()=>{
  // Muster admits or answers each call: no note.
  assert.equal(midTurnAccessTiming('openai-chat-completions','workspace','full'),'now');
  assert.equal(midTurnAccessTiming('claude-code-cli','workspace','full'),'now','Claude Code in Workspace asks Muster before each command');
  assert.equal(midTurnAccessTiming('claude-code-cli','auto','read-only'),'now');
  assert.equal(midTurnAccessTiming('acp-agent','workspace','full'),'now');
  assert.equal(midTurnAccessTiming('grok-acp','read-only','full'),'now');
  assert.equal(midTurnAccessNote('now','Claude Code'),null);
  // Fixed at launch: the note names the provider.
  assert.equal(midTurnAccessTiming('claude-code-cli','read-only','full'),'next-turn','plan mode asks nothing');
  assert.equal(midTurnAccessTiming('claude-code-cli','full','workspace'),'next-turn','Full access bypasses permissions');
  assert.equal(midTurnAccessTiming('gemini-cli','workspace','full'),'next-turn');
  assert.equal(midTurnAccessTiming('cursor-cli','full','read-only'),'next-turn');
  assert.equal(midTurnAccessTiming('opencode-cli','read-only','workspace'),'next-turn');
  assert.equal(midTurnAccessTiming('grok-acp','full','workspace'),'next-turn');
  assert.equal(midTurnAccessNote('next-turn','Gemini CLI'),'Applies to the next turn · Gemini CLI can’t change access mid-turn');
  // Approvals follow at once, the route's own sandbox next turn.
  assert.equal(midTurnAccessTiming('codex-app-server','workspace','full'),'approvals');
  assert.equal(midTurnAccessTiming('codex-app-server','read-only','full'),'next-turn');
  assert.equal(midTurnAccessTiming('claude-code-cli','workspace','read-only'),'approvals','Claude Code makes Workspace edits without asking');
  assert.equal(midTurnAccessNote('approvals','Codex'),'Approvals follow it now · the rest applies to the next turn');
  // Auto on a route without Auto is Workspace: no change at all.
  assert.equal(midTurnAccessTiming('gemini-cli','workspace','auto'),'now');
});
