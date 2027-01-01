/** Restart and automation safeguards: the restart continuation's caution and loop cap, automation runs a restart cut short,
 *  and trigger polling that stops after repeated read failures (repository triggers and Inbox watchers). */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {execFile} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AgentStore} from '../src/runtime/store.ts';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter,ProviderInput,ProviderResult} from '../src/runtime/provider.ts';
import {AutoResumeStore,RESTART_CAUTION,RESTART_CONTINUATION,RESTART_CONTINUATION_CAP,RESTART_NATIVE_CONTINUATION,autoResumeTiming} from '../src/runtime/auto-resume.ts';
import {RESTART_INTERRUPTED,automationTiming} from '../src/runtime/domains/automations.ts';
import {GitHubError,setGitHubTransport} from '../src/runtime/github.ts';
import {RepoPoller,type RepoSnapshot} from '../src/runtime/repo-triggers.ts';
import {POLL_FAILURE_LIMIT,PollFailures,httpError,isRateLimitError,pollOnce} from '../src/runtime/automations/poll-failures.ts';
import {signWebhook} from '../src/runtime/automations/webhook.ts';
import {wave2} from './wave2-harness.ts';

const MODEL='fixture-model';
const routes=[{id:'claude-code',name:'Claude Code'},{id:'local-llm',name:'Local'},{id:'hybrow',name:'Hybrow'}];
const info:ProviderAdapter['info']=()=>routes.map(route=>({...route,available:true,identityMasked:'fixture',models:[{id:MODEL,name:`${route.name} model`}]}));
async function directory(t:TestContext,prefix='muster-safeguards-'){const path=realpathSync(await mkdtemp(join(tmpdir(),prefix)));t.after(()=>rm(path,{recursive:true,force:true}));return path;}
async function until(check:()=>boolean|Promise<boolean>,ms=8000){const end=Date.now()+ms;while(Date.now()<end){if(await check())return;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail('condition not reached');}
const settle=(ms=200)=>new Promise(resolve=>setTimeout(resolve,ms));
function fastResume(t:TestContext){const saved=autoResumeTiming.restartDelayMs;autoResumeTiming.restartDelayMs=0;t.after(()=>{autoResumeTiming.restartDelayMs=saved;});}
function recording(answer:(input:ProviderInput)=>Promise<ProviderResult>|ProviderResult=()=>({status:'completed',finalMessage:'done',threadId:'thread-1',turnId:'turn-1'})){
  const calls:{prompt:string;chatId:string;threadId?:string}[]=[];
  const provider:ProviderAdapter={info,stop:async()=>true,dispose(){},run:async input=>{calls.push({prompt:input.prompt,chatId:input.chat.id,...(input.chat.providerThreadId?{threadId:input.chat.providerThreadId}:{})});return answer(input);}};
  return {provider,calls};
}
const items=async(service:ReturnType<typeof createAgentService>,id:string)=>(await service.invoke('chat.timeline',{id})).items;

// Spec: MUS-SPEC-02-1255A (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1255a)
test('a restart continuation tells the agent to check its last state-changing step, on native sessions and HTTP routes',async t=>{
  fastResume(t);
  assert.match(RESTART_CAUTION,/Before redoing anything, check whether your last state-changing step \(a write, command, commit, push or message\) already took effect\./);
  assert.ok(RESTART_CONTINUATION.includes(RESTART_CAUTION)&&RESTART_NATIVE_CONTINUATION.includes(RESTART_CAUTION));
  const dataDir=await directory(t);
  const store=new AgentStore(dataDir);
  const seed=(providerId:string,thread?:string)=>{const chat=store.createChat({model:MODEL,mode:'agent',providerId});store.updateChat(chat.id,{providerId,providerBindingId:providerId,status:'running',...(thread?{providerThreadId:thread,providerThreadProviderId:providerId,providerThreadBindingId:providerId}:{})});return chat.id;};
  const cli=seed('claude-code','session-1'),http=seed('local-llm');
  store.close();
  const {provider,calls}=recording();
  const service=createAgentService({dataDir,provider,onEvent(){}});t.after(()=>service.dispose());
  await until(()=>calls.length===2);
  assert.equal(calls.find(call=>call.chatId===cli)?.prompt,RESTART_NATIVE_CONTINUATION);
  assert.equal(calls.find(call=>call.chatId===http)?.prompt,RESTART_CONTINUATION);
});

// Spec: MUS-SPEC-02-1255B (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1255b)
test('a chat continued 3 times within 5 minutes is not continued again after the next restart, and says so once',async t=>{
  fastResume(t);
  const dataDir=await directory(t);
  const store=new AgentStore(dataDir);
  const looping=store.createChat({model:MODEL,mode:'agent',providerId:'local-llm'}),fresh=store.createChat({model:MODEL,mode:'agent',providerId:'local-llm'});
  for(const chat of [looping,fresh])store.updateChat(chat.id,{providerId:'local-llm',providerBindingId:'local-llm',status:'running'});
  const rows=new AutoResumeStore(store.database()),now=Date.now();
  for(let i=0;i<RESTART_CONTINUATION_CAP.max;i++)rows.recordRestartContinuation(looping.id,now-i*60_000);
  // Outside the 5-minute window: does not count.
  rows.recordRestartContinuation(fresh.id,now-RESTART_CONTINUATION_CAP.windowMs-1_000);rows.recordRestartContinuation(fresh.id,now);
  store.close();
  const {provider,calls}=recording();
  const service=createAgentService({dataDir,provider,onEvent(){}});t.after(()=>service.dispose());
  await until(()=>calls.length===1);await settle();
  assert.deepEqual(calls.map(call=>call.chatId),[fresh.id],'only the chat under the cap continues');
  const notices=(await items(service,looping.id)).filter(item=>item.data?.reason==='restart-loop');
  assert.equal(notices.length,1);
  assert.match(notices[0]!.text,/not resumed automatically to avoid a restart loop/);
  assert.equal(RESTART_CONTINUATION_CAP.max,3);assert.equal(RESTART_CONTINUATION_CAP.windowMs,5*60_000);
});

// Spec: MUS-SPEC-14-1255A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1255a)
test('an automation run in flight when Muster quits is failed as interrupted by a restart at the next start, never replayed',async t=>{
  fastResume(t);
  const dataDir=await directory(t);
  let gate:PromiseWithResolvers<ProviderResult>|undefined;
  const one=recording(input=>{gate=Promise.withResolvers();input.onThreadReady?.('thread-a');input.onTurnAccepted?.({threadId:'thread-a',turnId:'turn-a',dispatchState:'dispatched'});return gate.promise;});
  const first=createAgentService({dataDir,provider:{...one.provider,info,dispose(){gate?.resolve({status:'failed',finalMessage:'',dispatchState:'dispatched',threadId:'thread-a',turnId:'turn-a',recovery:{kind:'cancelled',retryable:false,reason:'Stopped. The provider process for this turn was shut down.'}});}},onEvent(){}});
  const automation=await first.invoke('automations.create',{name:'Nightly',prompt:'Tidy the changelog.',target:{kind:'new',mode:'agent'},schedule:{kind:'interval',minutes:60},timezone:'UTC',permissionMode:'workspace',overlap:'skip',catchUp:'none'});
  await first.invoke('automations.runNow',{id:automation.id});
  await until(()=>!!gate);
  await first.dispose();
  const two=recording();
  const second=createAgentService({dataDir,provider:two.provider,onEvent(){}});t.after(()=>second.dispose());
  let runs=await second.invoke('automations.runs',{id:automation.id});
  await until(async()=>(runs=await second.invoke('automations.runs',{id:automation.id})).every(run=>run.status!=='running'));
  assert.equal(runs.length,1);
  assert.equal(runs[0]!.status,'failed');
  assert.equal(runs[0]!.reason,RESTART_INTERRUPTED);
  await settle(300);
  assert.equal(two.calls.length,0,'the interrupted run is not continued or replayed');
});

// Spec: MUS-SPEC-14-1289A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1289a)
test('a repository trigger stops after 8 failed reads in a row; rate limits are not counted, success resets, restart polls again',async()=>{
  const timers:Array<{fn:()=>void;ms:number}>=[];
  const snap=(head:string):RepoSnapshot=>({pulls:{},branch:'main',branchHead:head,failed:[]});
  const script:Array<RepoSnapshot|Error>=[snap('m1'),...Array.from({length:7},()=>new Error('boom')),snap('m1'),...Array.from({length:4},()=>new Error('boom')),new GitHubError('rate_limit','slow down'),...Array.from({length:4},()=>new Error('boom')),snap('m1')];
  const stopped:number[]=[];
  const poller=new RepoPoller({read:async()=>{const next=script.shift()!;if(next instanceof Error)throw next;return next;},onEvents:()=>undefined,onStopped:(_watch,_error,failures)=>stopped.push(failures),
    baseMs:100,maxMs:1000,setTimer:(fn,ms)=>{timers.push({fn,ms});return timers.length;},clearTimer:()=>undefined});
  poller.watch({folderId:'f',checks:false});
  const key=poller.keys()[0]!;
  for(let i=0;i<9;i++)await poller.poll(key);
  assert.deepEqual(stopped,[],'7 failures then a success: the count resets');
  for(let i=0;i<9;i++)await poller.poll(key);
  assert.deepEqual(stopped,[POLL_FAILURE_LIMIT],'8 counted failures (the rate limit between them not counted) stop it, once');
  assert.equal(poller.stopped(key),true);
  const scheduled=timers.length;
  await poller.poll(key);
  assert.equal(timers.length,scheduled,'a stopped watch schedules no further reads');
  assert.equal(script.length,1,'and reads nothing');
  poller.restart(key);
  assert.equal(poller.stopped(key),false);
  await poller.poll(key);
  assert.equal(script.length,0,'edited or resumed: it reads again');
  poller.dispose();
});

// Spec: MUS-SPEC-14-1289C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1289c)
test('service: a repository automation whose reads keep failing says so once in its history and stops polling',async t=>{
  const saved={...automationTiming};
  Object.assign(automationTiming,{repoPollMs:5,repoMaxBackoffMs:20,firstTickMs:60_000,tickMs:60_000});
  t.after(()=>{Object.assign(automationTiming,saved);setGitHubTransport();});
  const dir=await directory(t,'muster-safeguards-repo-');
  const git=(args:string[])=>new Promise<void>((resolve,reject)=>execFile('git',args,{cwd:dir},error=>error?reject(error):resolve()));
  await git(['init','-q','-b','main']);await git(['remote','add','origin','https://github.com/acme/widgets.git']);await writeFile(join(dir,'a.txt'),'a\n');
  let reads=0;
  setGitHubTransport(async()=>{reads++;return {status:500,headers:{},body:{message:'Server Error'}};});
  const dataDir=await directory(t);
  const {provider,calls}=recording();
  const service=createAgentService({dataDir,provider,onEvent(){}});t.after(()=>service.dispose());
  const folder=await service.invoke('folder.add',{path:dir});
  const automation=await service.invoke('automations.create',{name:'Review PRs',prompt:'Review.',target:{kind:'new',folderId:folder.id,mode:'agent'},schedule:{kind:'repo',folderId:folder.id,events:['pr-opened']},timezone:'UTC',permissionMode:'workspace',overlap:'skip',catchUp:'none'});
  let runs=await service.invoke('automations.runs',{id:automation.id});
  await until(async()=>(runs=await service.invoke('automations.runs',{id:automation.id})).length>0,6000);
  assert.equal(runs.length,1);assert.equal(runs[0]!.status,'skipped');
  assert.match(runs[0]!.reason??'',/Stopped watching the repository after 8 failed reads in a row/);
  const after=reads;await settle(150);
  assert.equal(reads,after,'no further reads once stopped');
  assert.equal(calls.length,0,'nothing ran, nothing asked');
  await service.invoke('automations.resume',{id:automation.id});
  await until(()=>reads>after,3000);
});

// Spec: MUS-SPEC-14-1289B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1289b)
test('an Inbox watcher stops reading an account after 8 failed reads in a row and the chat gets one notice, never a question',async t=>{
  // Watcher side: rate limits are not counted, a success resets, the 8th failure reports the stop and ends the reads.
  assert.equal(isRateLimitError(httpError('Gmail unavailable',{status:429})),true);
  assert.equal(isRateLimitError(httpError('Gmail unavailable',{status:403,headers:new Headers({'x-ratelimit-remaining':'0'})})),true);
  assert.equal(isRateLimitError(httpError('Gmail unavailable',{status:403,headers:new Headers()})),false);
  assert.equal(isRateLimitError(new Error('Jira sync failed (429).')),true);
  const failures=new PollFailures(),reports:Array<[string,number|undefined]>=[];
  const report=async(state:'connected'|'error',stoppedAfter?:number)=>{reports.push([state,stoppedAfter]);};
  const fail=()=>Promise.reject(httpError('Gmail unavailable',{status:500}));
  for(let i=0;i<7;i++)assert.equal(await pollOnce('gmail:work',failures,fail,report),true);
  assert.equal(await pollOnce('gmail:work',failures,()=>Promise.reject(httpError('Gmail unavailable',{status:429})),report),true,'a rate limit is not counted');
  assert.equal(await pollOnce('gmail:work',failures,fail,report),false,'the 8th counted failure stops the reads');
  assert.deepEqual(reports.filter(([,n])=>n!==undefined),[['error',8]]);
  const reset=new PollFailures();
  for(let i=0;i<7;i++)await pollOnce('x',reset,fail,report);
  await pollOnce('x',reset,async()=>undefined,report);assert.equal(reset.count('x'),0,'a success resets the count');
  // Muster side: the stop heartbeat posts one notice in the assistant's chat, updates health, and starts nothing.
  const savedSecrets=automationTiming.secrets,savedPort=automationTiming.webhookPort;
  t.after(()=>{automationTiming.secrets=savedSecrets;automationTiming.webhookPort=savedPort;});
  const secrets=new Map<string,string>();automationTiming.webhookPort=0;automationTiming.secrets=()=>({secureStorage:()=>true,set:(id:string,v:unknown)=>{secrets.set(id,String(v));},get:(id:string)=>secrets.get(id),clear:(id:string)=>{secrets.delete(id);}});
  const h=await wave2(t),chat=await h.s.invoke('chat.create',{assistantName:'Mira'});
  const automation=await h.s.invoke('automations.create',{name:'Mira watcher',prompt:'Never run for a heartbeat',timezone:'UTC',schedule:{kind:'interval',minutes:60},permissionMode:'workspace',overlap:'skip',catchUp:'none',target:{kind:'chat',chatId:chat.id},ext:{variables:[],approval:true,activityGate:false,webhook:true}});
  const hook=await h.s.invoke('automations.webhook.rotate',{id:automation.id});
  const beat=async(fields:Record<string,unknown>)=>{const body=JSON.stringify({monitoring:'heartbeat',source:'gmail',account:'work',...fields}),timestamp=String(Math.floor(Date.now()/1000));return (await fetch(hook.url!,{method:'POST',body,headers:{'x-muster-timestamp':timestamp,'x-muster-signature':signWebhook(hook.secret,timestamp,body)}})).status;};
  assert.equal(await beat({state:'error'}),202);
  assert.equal(await beat({state:'error',stopped:'true',failures:'8'}),202);
  const timeline=(await h.s.invoke('chat.timeline',{id:chat.id})).items;
  const stops=timeline.filter(item=>item.data?.kind==='assistant-poll-stopped');
  assert.equal(stops.length,1);assert.equal(stops[0]!.kind,'notice');
  assert.match(stops[0]!.text,/Stopped checking .* \(work\) after 8 failed reads in a row/);
  assert.equal(timeline.filter(item=>item.kind==='question'||item.kind==='approval').length,0,'never a question or an approval');
  assert.equal((await h.s.invoke('automations.runs',{id:automation.id})).length,0);
});
