/** #1293: a multi-round HTTP turn bills every round, and one run's failed provider calls have one cap across the retry layers. */
import assert from 'node:assert/strict';
import {test,mock,type TestContext} from 'node:test';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openAICompatibleAdapter} from '../src/runtime/adapters/http-chat.ts';
import {ConversationMemory} from '../src/runtime/adapters/shared.ts';
import type {AdapterRunInput} from '../src/runtime/adapters/types.ts';
import {attachTurnLedger,TurnLedger} from '../src/runtime/turn-ledger.ts';
import {applyProviderEvent,EMPTY_CONTEXT_TELEMETRY} from '../src/runtime/context-telemetry.ts';
import {createAgentService} from '../src/runtime/service.ts';
import {createProviderAdapter,type ProviderAdapter,type ProviderResult} from '../src/runtime/provider.ts';
import {MAX_FAILED_PROVIDER_CALLS_PER_RUN,RunAttemptBudget,withAdmissionRetry} from '../src/runtime/admission-retry.ts';
import type {DomainContext,DomainHooks} from '../src/runtime/domains/types.ts';

const sse=(events:unknown[])=>new Response(new ReadableStream({start(c){for(const e of events)c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`));c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));c.close();}}),{status:200,headers:{'content-type':'text/event-stream'}});
const usage=(input:number,cached:number,output:number)=>({choices:[],usage:{prompt_tokens:input,completion_tokens:output,total_tokens:input+output,prompt_tokens_details:{cached_tokens:cached}}});
const listCall=(id:string)=>[{choices:[{delta:{tool_calls:[{index:0,id,function:{name:'list_directory',arguments:'{}'}}]},finish_reason:'tool_calls'}]}];
async function directory(t:TestContext,prefix:string){const path=await mkdtemp(join(tmpdir(),prefix));t.after(()=>rm(path,{recursive:true,force:true}));return path;}
const flush=async(rounds=20)=>{for(let i=0;i<rounds;i++)await new Promise(resolve=>setImmediate(resolve));};
async function settled<T>(read:()=>Promise<T|undefined>):Promise<T>{for(let i=0;i<400;i++){await flush();const value=await read();if(value!==undefined)return value;mock.timers.tick(250);}throw new Error('Timed out waiting for the service.');}
const info:ProviderAdapter['info']=()=>[{id:'fixture',name:'Fixture',available:true,identityMasked:'fixture',models:[{id:'mock-model',name:'Fixture'}]}];

// Spec: MUS-SPEC-17-1293A (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1293a)
test('#1293 a three-round HTTP turn records the input, cached input and output of every round in the ledger',async t=>{
  const cwd=await directory(t,'muster-1293-usage-');
  await writeFile(join(cwd,'notes.txt'),'hello');
  const rounds=[[...listCall('call_1'),usage(1000,200,10)],[...listCall('call_2'),usage(2000,1500,20)],[{choices:[{delta:{content:'Done.'},finish_reason:'stop'}]},usage(3000,2500,30)]];
  let requests=0;
  const adapter=openAICompatibleAdapter({endpoint:'https://fixture.example/v1',apiKey:()=>undefined,label:'Fixture',memory:new ConversationMemory(),fetch:async()=>sse(rounds[requests++]!)});
  const events:Array<[string,Record<string,unknown>]>=[];
  const input:AdapterRunInput={chat:{id:'chat',mode:'agent'} as AdapterRunInput['chat'],cwd,prompt:'look around',model:'mock-model',permissionMode:'read-only',signal:new AbortController().signal,
    onThreadReady(){},onTurnAccepted(){},onDelta(){},onReasoning(){},onEvent:(method,params)=>events.push([method,params])};
  const result=await adapter.run(input);
  assert.equal(result.status,'completed');assert.equal(result.finalMessage,'Done.');assert.equal(requests,3);
  const reports=events.filter(([method])=>method==='thread/tokenUsage/updated').map(([,params])=>params);
  assert.equal(reports.length,3,'one usage report per billed round');

  // The real turn ledger, fed the turn's events through the run hooks.
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const hooks={start:[] as Parameters<DomainHooks['onRunStarted']>[0][],event:[] as Parameters<DomainHooks['onProviderEvent']>[0][],settle:[] as Parameters<DomainHooks['onRunSettled']>[0][]};
  const ctx={dataDir:cwd,db:()=>db,emit(){},hooks:{onRunStarted:(fn:typeof hooks.start[number])=>{hooks.start.push(fn);return()=>{};},onProviderEvent:(fn:typeof hooks.event[number])=>{hooks.event.push(fn);return()=>{};},onRunSettled:(fn:typeof hooks.settle[number])=>{hooks.settle.push(fn);return()=>{};}}} as unknown as DomainContext;
  const ledger=new TurnLedger(db);t.after(attachTurnLedger(ctx,()=>ledger));
  const chat={id:'chat',providerId:'fixture',model:'mock-model',title:'Chat'} as never;
  for(const fn of hooks.start)fn({runId:'run-1',chat,cwd:undefined} as never);
  for(const [method,params] of events)for(const fn of hooks.event)fn({chat,method,params} as never);
  for(const fn of hooks.settle)await fn({runId:'run-1',chat,status:'completed'} as never);
  const [entry]=ledger.list();
  assert.deepEqual(entry?.tokens,{input:6000,cached:4200,output:60,reasoning:0},'before #1293 only the last round’s 3000 input was recorded');

  // The context meter still shows what the latest request held, not the sum.
  const meter=events.reduce((snapshot,[method,params])=>applyProviderEvent(snapshot,method,params)??snapshot,EMPTY_CONTEXT_TELEMETRY);
  assert.equal(meter.usedTokens,3030);
});

// Spec: MUS-SPEC-02-1293A (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1293a)
test('#1293 a run whose provider always fails stops at one cap on failed provider calls across both retry layers, and says why',async t=>{
  const dataDir=await directory(t,'muster-1293-cap-');
  mock.timers.enable({apis:['setTimeout','Date'],now:Date.parse('2026-10-18T00:00:00Z')});t.after(()=>mock.timers.reset());
  let calls=0;
  // Retry-After 0 lets the route's own quick tries run at once; the service's retries wait on mocked time.
  const adapter=openAICompatibleAdapter({endpoint:'https://fixture.example/v1',apiKey:()=>undefined,label:'Fixture',tools:false,fetch:async()=>{calls++;return new Response(JSON.stringify({error:{message:'Synthetic upstream failure'}}),{status:500,headers:{'retry-after':'0'}});}});
  const provider=createProviderAdapter({instances:()=>[{info:info()[0]!,command:'',env:{},sessionsRoot:'',adapter}]});
  const service=createAgentService({dataDir,provider,onEvent(){}});t.after(()=>service.dispose());
  const chat=await service.invoke('chat.create',{});
  await service.invoke('chat.send',{id:chat.id,text:'hello',requestId:'always-fails'});
  const final=await settled(async()=>(await service.invoke('app.snapshot',undefined)).chats.find(item=>item.id===chat.id&&item.status==='failed'));
  await flush();mock.timers.tick(60_000);await flush();
  assert.equal(calls,MAX_FAILED_PROVIDER_CALLS_PER_RUN,'4 route tries × 6 service attempts made 24 calls before #1293');
  assert.equal(MAX_FAILED_PROVIDER_CALLS_PER_RUN,8);
  assert.match(final.recovery!.reason,/^The provider attempt failed: Fixture returned HTTP 500: Synthetic upstream failure \(after 1 automatic retry\)\. Stopped after 8 failed provider calls, the most one run makes\.$/);
  assert.equal((await service.invoke('chat.timeline',{id:chat.id})).items.find(item=>item.data?.kind==='admission-retry')?.status,'failed');
  mock.timers.tick(100);
});

// Spec: MUS-SPEC-02-1293B (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1293b)
test('#1293 a route that does not count its own calls uses one slot of the cap per failed attempt',async t=>{
  mock.timers.enable({apis:['setTimeout','Date'],now:0});t.after(()=>mock.timers.reset());
  const failed:ProviderResult={status:'failed',finalMessage:'',dispatchState:'not-dispatched',errorMessage:'connection reset',recovery:{kind:'failed',retryable:true,reason:'The provider attempt failed: connection reset'}};
  const budget=new RunAttemptBudget(3);let calls=0;
  const done=withAdmissionRetry(async()=>{calls++;return failed;},{signal:new AbortController().signal,budget,onWait(){}});
  for(let i=0;i<10;i++){await flush();mock.timers.tick(20_000);}
  const outcome=await done;
  assert.equal(calls,3);assert.equal(outcome.capped,true);assert.equal(outcome.retries,2);assert.equal(budget.failures,3);
  assert.equal(budget.stopped('The provider attempt failed: connection reset (after 2 automatic retries)'),'The provider attempt failed: connection reset (after 2 automatic retries). Stopped after 3 failed provider calls, the most one run makes.');
  // Without a budget the service's own schedule still ends the retries.
  calls=0;const plain=withAdmissionRetry(async()=>{calls++;return failed;},{signal:new AbortController().signal,onWait(){}});
  for(let i=0;i<10;i++){await flush();mock.timers.tick(20_000);}
  assert.equal((await plain).capped,undefined);assert.equal(calls,6);
});
