/** H-5: narrowing a chat's access mid-turn applies from the running turn's next tool call; widening waits for the next turn. */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentService} from '../src/runtime/service.ts';
import {executeTool,type ToolContext} from '../src/runtime/adapters/http-tools.ts';
import type {ProviderAdapter,ProviderInput,ProviderResult} from '../src/runtime/provider.ts';

const info:ProviderAdapter['info']=()=>[{id:'mock',name:'Mock',available:true,identityMasked:'Hidden',models:[{id:'mock-model',name:'Mock'}]}];
async function directory(t:TestContext){const path=await mkdtemp(join(tmpdir(),'muster-h5-'));t.after(()=>rm(path,{recursive:true,force:true}));return path;}
async function until(check:()=>boolean|Promise<boolean>){for(let i=0;i<1000;i++){if(await check())return;await new Promise(resolve=>setTimeout(resolve,2));}assert.fail('condition not reached');}
const call=(name:string,args:object,id='1')=>({id,name,arguments:JSON.stringify(args)});
const ctx=(cwd:string,access:ToolContext['access'],live:()=>ToolContext['access']):ToolContext=>({cwd,access,liveAccess:live,signal:new AbortController().signal,emit:()=>{},threadId:'t',turnId:'u',authorize:async()=>'allow'});

/** A service whose fake provider holds each turn open and hands the test its input. */
async function harness(t:TestContext,extra:Partial<ProviderAdapter>={}){
  const dataDir=await directory(t);
  const inputs:ProviderInput[]=[];let gate:PromiseWithResolvers<ProviderResult>|undefined;
  const provider:ProviderAdapter={info,async run(input){inputs.push(input);gate=Promise.withResolvers();return gate.promise;},stop:async()=>true,dispose(){},...extra};
  const service=createAgentService({dataDir,provider,onEvent(){}});t.after(()=>service.dispose());
  const chat=await service.invoke('chat.create',{});
  return {service,chat,inputs,finish:()=>gate!.resolve({status:'completed',finalMessage:'done'})};
}

// Spec: MUS-SPEC-05-1275A (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1275a)
test('HTTP tools: a turn dispatched with Full access loses writes and commands at its next call once access is narrowed',async t=>{
  const cwd=await directory(t);let live:ToolContext['access']='full';
  const before=await executeTool(call('write_file',{path:'a.txt',content:'one'}),ctx(cwd,'full',()=>live));
  assert.equal(before.ok,true,'before narrowing the write goes ahead');
  live='read-only';
  const write=await executeTool(call('write_file',{path:'b.txt',content:'two'},'2'),ctx(cwd,'full',()=>live));
  assert.equal(write.ok,false);assert.match(write.content,/narrowed this chat's access to read-only while this turn was running, so write_file was refused/);
  await assert.rejects(readFile(join(cwd,'b.txt')),/ENOENT/,'nothing was written');
  const command=await executeTool(call('run_command',{command:'echo hi > c.txt'},'3'),ctx(cwd,'full',()=>live));
  assert.equal(command.ok,false);assert.match(command.content,/narrowed .* so run_command was refused/);
  await assert.rejects(readFile(join(cwd,'c.txt')),/ENOENT/,'the command never ran');
  const read=await executeTool(call('read_file',{path:'a.txt'},'4'),ctx(cwd,'full',()=>live));
  assert.equal(read.ok,true,'reads still work after narrowing');assert.equal(read.content,'one');
  // Full → Workspace: edits inside the folder still go ahead, commands are refused.
  live='workspace';
  // (The confined write itself needs the native workspace-write helper; here only admission is asserted.)
  assert.doesNotMatch((await executeTool(call('write_file',{path:'d.txt',content:'four'},'5'),ctx(cwd,'full',()=>live))).content,/narrowed|read-only/,'a Workspace edit inside the folder is admitted');
  const workspaceCommand=await executeTool(call('run_command',{command:'echo hi'},'6'),ctx(cwd,'full',()=>live));
  assert.equal(workspaceCommand.ok,false);assert.match(workspaceCommand.content,/narrowed this chat's access to Workspace/);
});

// Spec: MUS-SPEC-05-1275B (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1275b)
test('HTTP tools: widening mid-turn does not widen the running turn',async t=>{
  const cwd=await directory(t);await writeFile(join(cwd,'a.txt'),'keep');
  const write=await executeTool(call('write_file',{path:'a.txt',content:'changed'}),ctx(cwd,'read-only',()=>'full'));
  assert.equal(write.ok,false);assert.equal(write.content,'This chat has read-only access.','the dispatch access still decides');
  assert.equal(await readFile(join(cwd,'a.txt'),'utf8'),'keep');
  const command=await executeTool(call('run_command',{command:'echo hi'}),ctx(cwd,'workspace',()=>'full'));
  assert.equal(command.ok,false);assert.equal(command.content,'Running commands needs Full access in this chat.');
});

// Spec: MUS-SPEC-05-1275C (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1275c)
test('approval gate: narrowing Full access mid-turn declines the next command, and narrowing to Workspace routes it to a card',async t=>{
  const {service,chat,inputs,finish}=await harness(t);
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'full',acknowledgeFullAccess:true});
  await service.invoke('chat.send',{id:chat.id,text:'work',requestId:'first'});
  await until(()=>inputs.length===1);
  const input=inputs[0]!;
  assert.equal(input.liveAccess?.(),'full');
  assert.deepEqual(await input.onRequest('item/commandExecution/requestApproval',{command:'ls',itemId:'c1'}),{decision:'accept'},'Full access accepts before narrowing');
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'read-only'});
  assert.equal(input.liveAccess?.(),'read-only','the running turn sees the narrower access');
  assert.deepEqual(await input.onRequest('item/commandExecution/requestApproval',{command:'ls',itemId:'c2'}),{decision:'decline'});
  assert.deepEqual(await input.onRequest('item/fileChange/requestApproval',{changes:[{path:'x.txt',kind:'add'}],itemId:'c3'}),{decision:'decline'});
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'workspace'});
  const answer=input.onRequest('item/commandExecution/requestApproval',{command:'ls',itemId:'c4'});
  let card:{id:string}|undefined;
  await until(async()=>Boolean(card=(await service.invoke('chat.timeline',{id:chat.id})).items.find(item=>item.kind==='approval'&&item.status==='pending')));
  await service.invoke('approval.respond',{id:card!.id,approved:false,decision:'decline'});
  assert.deepEqual(await answer,{decision:'decline'},'Workspace asks the user instead of accepting');
  finish();
  await until(async()=>(await service.invoke('app.snapshot',undefined)).chats[0]?.status==='completed');
});

// Spec: MUS-SPEC-05-1275D (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1275d)
test('approval gate: widening mid-turn waits for the next turn',async t=>{
  const {service,chat,inputs,finish}=await harness(t);
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'workspace'});
  await service.invoke('chat.send',{id:chat.id,text:'work',requestId:'first'});
  await until(()=>inputs.length===1);
  const input=inputs[0]!;
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'full',acknowledgeFullAccess:true});
  assert.equal(input.liveAccess?.(),'workspace','the running turn keeps its narrower access');
  const answer=input.onRequest('item/commandExecution/requestApproval',{command:'ls',itemId:'c1'});
  let card:{id:string}|undefined;
  await until(async()=>Boolean(card=(await service.invoke('chat.timeline',{id:chat.id})).items.find(item=>item.kind==='approval'&&item.status==='pending')));
  await service.invoke('approval.respond',{id:card!.id,approved:true,decision:'accept'});
  assert.deepEqual(await answer,{decision:'accept'},'the command still needed the card');
  await service.invoke('chat.queue.add',{id:chat.id,text:'next',requestId:'second'});
  finish();
  await until(()=>inputs.length===2);
  assert.equal(inputs[1]!.liveAccess?.(),'full','the next turn runs with the wider access');
  assert.deepEqual(await inputs[1]!.onRequest('item/commandExecution/requestApproval',{command:'ls',itemId:'c2'}),{decision:'accept'});
  finish();
  await until(async()=>(await service.invoke('app.snapshot',undefined)).chats[0]?.status==='completed');
});

// Spec: MUS-SPEC-05-1275E (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1275e)
test('changing access mid-turn never ends the turn or its background work',async t=>{
  let stops=0,releases=0;
  const {service,chat,inputs,finish}=await harness(t,{stop:async()=>{stops++;return true;},release:async()=>{releases++;},hasActiveWork:()=>true});
  await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'full',acknowledgeFullAccess:true});
  await service.invoke('chat.send',{id:chat.id,text:'start a server',requestId:'first'});
  await until(()=>inputs.length===1);
  for(const permissionMode of ['read-only','workspace','auto'] as const) assert.equal((await service.invoke('chat.setPermissionMode',{id:chat.id,permissionMode})).permissionMode,permissionMode);
  assert.equal(stops,0,'the run was not stopped');assert.equal(releases,0,'the provider session (and its background work) was not released');
  assert.equal((await service.invoke('app.snapshot',undefined)).chats[0]?.status,'running');
  finish();
  await until(async()=>(await service.invoke('app.snapshot',undefined)).chats[0]?.status==='completed');
  assert.equal(stops,0);
});
