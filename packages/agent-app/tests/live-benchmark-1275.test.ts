/** #1275: engine fixes from the W2 live benchmark. H-6 (external edits), I-7 (blocked work marked done), H-10 (crash notice vs auto-continue). */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {appendFile,mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {executeTool,type ToolContext} from '../src/runtime/adapters/http-tools.ts';
import {createAgentService} from '../src/runtime/service.ts';
import {AgentStore} from '../src/runtime/store.ts';
import {autoResumeTiming,RESTART_CONTINUATION} from '../src/runtime/auto-resume.ts';
import type {ProviderAdapter,ProviderInput,ProviderResult} from '../src/runtime/provider.ts';

const MODEL='fixture-model';
async function folder(t:TestContext,prefix='muster-1275-'){const path=await mkdtemp(join(tmpdir(),prefix));t.after(()=>rm(path,{recursive:true,force:true,maxRetries:5,retryDelay:100}));return path;}
async function until(check:()=>boolean|Promise<boolean>,label='condition',ms=8000){const end=Date.now()+ms;while(Date.now()<end){if(await check())return;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail(`${label} not reached`);}
const tick=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
let chatSeq=0;
/** One chat's tool context; every call in a test uses the same chat. */
function chatCtx(cwd:string,access:ToolContext['access']='workspace'){const chatId=`chat-1275-${++chatSeq}`;return (extra:Partial<ToolContext>={}):ToolContext=>({chatId,cwd,access,signal:new AbortController().signal,emit(){},threadId:'thread',turnId:'turn',authorize:async()=>'allow',...extra});}
const call=(name:string,args:object,id='1')=>({id,name,arguments:JSON.stringify(args)});

// ── H-6 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Spec: MUS-SPEC-07-1275A (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1275a)
test('write_file refuses to overwrite a file that changed on disk after the agent read it, and the outside edit stays',async t=>{
  const ws=await folder(t),ctx=chatCtx(ws),file=join(ws,'module-4.js');
  await writeFile(file,'export const four = 4;\n');
  assert.equal((await executeTool(call('read_file',{path:'module-4.js'}),ctx())).ok,true);
  // Someone else edits the file between the agent's read and its write (the benchmark appended one line).
  await tick(15);await appendFile(file,'// added by the user\n');
  const refused=await executeTool(call('write_file',{path:'module-4.js',content:'export const four = 44;\n'}),ctx());
  assert.equal(refused.ok,false,refused.content);
  assert.match(refused.content,/changed on disk since you last read it/);
  assert.match(refused.content,/read_file/);
  assert.equal(await readFile(file,'utf8'),'export const four = 4;\n// added by the user\n','the outside edit is still there');
  // After reading the file again, the same write goes through.
  assert.equal((await executeTool(call('read_file',{path:'module-4.js'}),ctx())).ok,true);
  const wrote=await executeTool(call('write_file',{path:'module-4.js',content:'export const four = 44;\n// added by the user\n'}),ctx());
  assert.equal(wrote.ok,true,wrote.content);
  assert.equal(await readFile(file,'utf8'),'export const four = 44;\n// added by the user\n');
});

// Spec: MUS-SPEC-07-1275B (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1275b)
test('write_file refuses to overwrite an existing file the agent never read, but creates new files and rewrites its own',async t=>{
  const ws=await folder(t),ctx=chatCtx(ws),file=join(ws,'notes.md');
  await writeFile(file,'the user wrote this\n');
  const refused=await executeTool(call('write_file',{path:'notes.md',content:'replaced\n'}),ctx());
  assert.equal(refused.ok,false,refused.content);
  assert.match(refused.content,/already exists and you have not read it/);
  assert.equal(await readFile(file,'utf8'),'the user wrote this\n');
  // A new file is created, and the agent may rewrite the file it just wrote without reading it back.
  assert.equal((await executeTool(call('write_file',{path:'fresh/plan.md',content:'step 1\n'}),ctx())).ok,true);
  assert.equal((await executeTool(call('write_file',{path:'fresh/plan.md',content:'step 1\nstep 2\n'}),ctx())).ok,true);
  assert.equal(await readFile(join(ws,'fresh','plan.md'),'utf8'),'step 1\nstep 2\n');
  // What one chat read does not count for another chat.
  assert.equal((await executeTool(call('read_file',{path:'notes.md'}),ctx())).ok,true);
  const other=chatCtx(ws);
  assert.equal((await executeTool(call('write_file',{path:'notes.md',content:'other chat\n'}),other())).ok,false);
  assert.equal((await executeTool(call('write_file',{path:'notes.md',content:'read first\n'}),ctx())).ok,true);
});

// Spec: MUS-SPEC-07-1275C (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1275c)
test('edit_file refuses when the file changed on disk after the agent read it',async t=>{
  const ws=await folder(t),ctx=chatCtx(ws),file=join(ws,'app.js');
  await writeFile(file,'const a = 1;\nconst b = 2;\n');
  assert.equal((await executeTool(call('read_file',{path:'app.js'}),ctx())).ok,true);
  await tick(15);await writeFile(file,'const a = 1;\nconst b = 3; // user fix\n');
  const refused=await executeTool(call('edit_file',{path:'app.js',old_string:'const a = 1;',new_string:'const a = 10;'}),ctx());
  assert.equal(refused.ok,false,refused.content);
  assert.match(refused.content,/changed on disk since you last read it/);
  assert.equal(await readFile(file,'utf8'),'const a = 1;\nconst b = 3; // user fix\n');
  assert.equal((await executeTool(call('read_file',{path:'app.js'}),ctx())).ok,true);
  assert.equal((await executeTool(call('edit_file',{path:'app.js',old_string:'const a = 1;',new_string:'const a = 10;'}),ctx())).ok,true);
  assert.equal(await readFile(file,'utf8'),'const a = 10;\nconst b = 3; // user fix\n');
});

// ── I-7 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function taskRun(t:TestContext,attempt:(input:ProviderInput)=>Promise<void>){
  const dataDir=await folder(t,'muster-1275-task-'),source=join(dataDir,'source');await mkdir(source);
  const provider:ProviderAdapter={info:()=>[{id:'hybrow',name:'Hybrow',available:true,identityMasked:'configured',models:[{id:MODEL,name:MODEL}]}],stop:async()=>true,dispose(){},
    async run(input){await attempt(input);return {status:'completed',finalMessage:'Done. I saved the report to report.md.'};}};
  const service=createAgentService({dataDir,provider,onEvent(){}});t.after(()=>service.dispose());
  const added=await service.invoke('folder.add',{path:source}),project=await service.invoke('project.create',{name:'Q1',goal:'plan',folderIds:[added.id]});
  const task=await service.invoke('project.tasks.create',{projectId:project.id,title:'Write the report',acceptance:'report.md exists',dependencies:[]});
  await service.invoke('project.tasks.start',{projectId:project.id,id:task.id,revision:0,requestId:`start-${task.id}`,folderId:added.id});
  const settled=async()=>(await service.invoke('project.tasks.list',{projectId:project.id})).items.find(item=>item.id===task.id)!;
  await until(async()=>!['running','todo'].includes((await settled()).status),'task settled');
  return {task:await settled(),source};
}
/** The route's own write tool, at the access the run was given. */
const write=(input:ProviderInput,access:ToolContext['access'],path:string,id:string)=>executeTool(call('write_file',{path,content:'# Report\n'},id),{chatId:input.chat.id,cwd:input.cwd,access,signal:new AbortController().signal,emit:input.onEvent,threadId:'th',turnId:'tu',authorize:async()=>'allow'});

// Spec: MUS-SPEC-12-1275A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1275a)
test('a task run whose every write was refused is blocked, not implemented, even when the agent says it saved the file',async t=>{
  const {task,source}=await taskRun(t,async input=>{
    assert.equal((await write(input,'read-only','report.md','w1')).ok,false);
    assert.equal((await write(input,'read-only','report.md','w2')).ok,false);
  });
  assert.equal(task.status,'blocked',JSON.stringify(task));
  assert.match(task.runError??'',/refused/i);
  assert.match(task.runError??'',/read-only access/);
  await assert.rejects(readFile(join(source,'report.md')),'nothing was saved');
  // Control: one refused write followed by one that saved still settles as implemented.
  const control=await taskRun(t,async input=>{
    assert.equal((await write(input,'read-only','report.md','w1')).ok,false);
    assert.equal((await write(input,'workspace','report.md','w2')).ok,true);
  });
  assert.equal(control.task.status,'implemented',JSON.stringify(control.task));
  assert.equal(await readFile(join(control.source,'report.md'),'utf8'),'# Report\n');
});

// ── H-10 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function crashAndRelaunch(t:TestContext,resumeAfterRestart:boolean){
  const saved=autoResumeTiming.restartDelayMs;autoResumeTiming.restartDelayMs=0;t.after(()=>{autoResumeTiming.restartDelayMs=saved;});
  const dataDir=await folder(t,'muster-1275-crash-');
  if(!resumeAfterRestart)await writeFile(join(dataDir,'settings.json'),JSON.stringify({values:{'chats.resumeAfterRestart':false}}));
  // A chat on a route that runs inside Muster was working when the process was killed (kill -9: nothing settled it).
  const store=new AgentStore(dataDir),chat=store.createChat({model:MODEL,mode:'agent',providerId:'local-llm'});
  store.updateChat(chat.id,{providerId:'local-llm',providerBindingId:'local-llm',status:'running'});store.close();
  const calls:string[]=[];
  const provider:ProviderAdapter={info:()=>[{id:'local-llm',name:'Local',available:true,identityMasked:'fixture',models:[{id:MODEL,name:MODEL}]}],stop:async()=>true,dispose(){},
    run:async(input):Promise<ProviderResult>=>{calls.push(input.prompt);return {status:'completed',finalMessage:'continued',threadId:'th',turnId:'tu'};}};
  const service=createAgentService({dataDir,provider,onEvent(){}});t.after(()=>service.dispose());
  // What the window shows on its first read after launch, before anything else happens.
  const first=(await service.invoke('chat.timeline',{id:chat.id})).items.filter(item=>item.kind==='notice').map(item=>item.text).join('\n');
  const firstError=(await service.invoke('app.snapshot',undefined)).chats.find(c=>c.id===chat.id)!.error??'';
  return {service,chat,calls,first,firstError};
}

// Spec: MUS-SPEC-02-1275A (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1275a)
test('after a crash, the notice says the chat continues by itself when automatic continuation is on, and asks for a message when it is off',async t=>{
  const on=await crashAndRelaunch(t,true);
  assert.match(on.first,/Muster closed while this was running\. It continues by itself now that Muster has started again/);
  assert.doesNotMatch(on.first,/send a new message/i,'the notice does not ask for a message Muster sends itself');
  assert.doesNotMatch(on.firstError,/send a new message/i);
  await until(()=>on.calls.length===1,'automatic continuation');
  assert.equal(on.calls[0],RESTART_CONTINUATION);
  // Setting off: the notice keeps asking for a new message, and nothing is sent.
  const off=await crashAndRelaunch(t,false);
  assert.match(off.first,/Nothing is still running; check the folder for partial changes, then send a new message\./);
  await tick(300);
  assert.equal(off.calls.length,0);
});
