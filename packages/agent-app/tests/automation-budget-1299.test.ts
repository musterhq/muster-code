/**
 * #1299: automation runs skipped the Project's monthly-budget stop and the machine's resource scheduler. Both now gate every
 * automatic run before any model call, as they gate the Project's own runs.
 * Local fakes only: a scripted provider that reports token usage, an in-memory secret store, a resource scheduler with a fixed
 * machine sample, and the real service on a scratch data directory (a plain folder, no git). No model or provider CLI is called.
 */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentService} from '../src/runtime/service.ts';
import {automationTiming} from '../src/runtime/domains/automations.ts';
import {ResourceScheduler} from '../src/runtime/resource-scheduler.ts';
import {signWebhook} from '../src/runtime/automations/webhook.ts';
import type {ProviderAdapter,ProviderInput} from '../src/runtime/provider.ts';

type Service=ReturnType<typeof createAgentService>;
type Run={id:string;status:string;trigger:string;reason?:string};
const MIN=60_000,GiB=1024**3;
const SHARED=Symbol.for('muster.resourceScheduler');

async function until<T>(check:()=>T|Promise<T>,label:string):Promise<Exclude<NonNullable<T>,false>>{
  for(let i=0;i<3000;i++){const v=await check();if(v)return v as Exclude<NonNullable<T>,false>;await new Promise(r=>setTimeout(r,3));}
  assert.fail(`${label} not reached`);
}
const memorySecrets=()=>{const m=new Map<string,string>();return {secureStorage:()=>true,set:(id:string,v:unknown)=>{m.set(id,String(v));},get:(id:string)=>m.get(id),clear:(id:string)=>{m.delete(id);}};};

async function bench(t:TestContext){
  const dataDir=await mkdtemp(join(tmpdir(),'muster-1299-'));
  const work=join(dataDir,'work');await mkdir(work);
  const secrets=memorySecrets();
  let clock=Date.now();
  automationTiming.now=()=>clock;automationTiming.webhookPort=0;automationTiming.secrets=()=>secrets as never;
  automationTiming.tickMs=5;automationTiming.firstTickMs=5;
  // A machine with plenty of memory and idle CPUs: only the agent-slot count decides admission. `busy` stands in for other agent runs.
  const slots={busy:0};
  const scheduler=new ResourceScheduler({sample:()=>({freeBytes:48*GiB,totalBytes:64*GiB,load1:0,cpus:8}),policy:{maxAgents:1},pollMs:10,countAgents:()=>slots.busy});
  const holder=globalThis as unknown as Record<symbol,ResourceScheduler|undefined>;
  const prior=holder[SHARED];holder[SHARED]=scheduler;
  const calls:ProviderInput[]=[];
  const provider:ProviderAdapter={
    info:()=>[{id:'scripted',name:'Scripted',available:true,identityMasked:'configured',models:[{id:'scripted-model',name:'Scripted model'}]}],
    stop:async()=>true,dispose(){},
    async run(input){
      calls.push(input);
      input.onTurnAccepted?.({threadId:`thr-${input.chat.id}`,turnId:`turn-${calls.length}`,dispatchState:'dispatched'});
      // Each turn reports 1,500 tokens, so one turn uses up a 1,000-token monthly budget.
      input.onEvent('thread/tokenUsage/updated',{tokenUsage:{total:{inputTokens:1200,cachedInputTokens:0,outputTokens:300,reasoningOutputTokens:0},last:{inputTokens:1200,cachedInputTokens:0,outputTokens:300,reasoningOutputTokens:0}}});
      return {status:'completed',finalMessage:'Done.',dispatchState:'dispatched'};
    },
  };
  const s=createAgentService({dataDir,provider,onEvent(){}});
  t.after(async()=>{
    await s.dispose();scheduler.dispose();holder[SHARED]=prior;
    automationTiming.now=()=>Date.now();automationTiming.tickMs=30_000;automationTiming.firstTickMs=1_000;automationTiming.secrets=undefined;automationTiming.webhookPort=47831;
    await rm(dataDir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  });
  const folder=await s.invoke('folder.add',{path:work});
  return {s,calls,slots,scheduler,folder,get clock(){return clock;},set clock(v:number){clock=v;}};
}
const runs=async(s:Service,id:string)=>await s.invoke('automations.runs',{id}) as unknown as Run[];
const idle=(ms=150)=>new Promise(r=>setTimeout(r,ms));
const every10=(s:Service,name:string,target:Record<string,unknown>,ext:Record<string,unknown>={})=>s.invoke('automations.create',{name,prompt:'Check the project.',target,schedule:{kind:'interval',minutes:10},timezone:'UTC',permissionMode:'workspace',overlap:'skip',catchUp:'none',
  ext:{variables:[],approval:false,activityGate:false,webhook:false,...ext}} as never);

/** A Project with a 1,000-token monthly budget that one chat turn of 1,500 tokens has used up. */
async function spentProject(b:Awaited<ReturnType<typeof bench>>){
  const project=await b.s.invoke('project.create',{name:'Budgeted',goal:'',folderIds:[b.folder.id]});
  await b.s.invoke('project.team.settings.set',{projectId:project.id,monthlyBudgetTokens:1000});
  const chat=await b.s.invoke('chat.create',{projectId:project.id});
  await b.s.invoke('chat.send',{id:chat.id,text:'Use the budget.',requestId:'seed-1299'});
  await until(async()=>(await b.s.invoke('app.snapshot',undefined)).chats.find(c=>c.id===chat.id)?.status==='completed','the seeding turn');
  await until(async()=>(await b.s.invoke('paperclip.dashboard',{projectId:project.id})).spend.tokens>=1000,'the spend in the Ledger');
  return project;
}

// Spec: MUS-SPEC-14-1299A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1299a)
test('an automation in a Project whose budget is used up is skipped with the budget reason, with no model call and no retry loop',async t=>{
  const b=await bench(t);
  const project=await spentProject(b);
  const seeded=b.calls.length;
  const made=await every10(b.s,'Budgeted check',{kind:'new',mode:'agent',projectId:project.id});
  const start=b.clock;
  b.clock=start+10*MIN+1000;
  const skipped=await until(async()=>(await runs(b.s,made.id)).find(r=>r.status==='skipped'),'the skipped run');
  assert.match(skipped.reason??'',/This project reached its monthly budget \(1,500 tokens of 1,000 tokens\), so no new run starts\./);
  assert.equal(skipped.trigger,'schedule');
  // Nothing retries it: the same occurrence makes no second run, and no model call was made.
  await idle(300);
  assert.equal((await runs(b.s,made.id)).length,1,'one run for the occurrence');
  assert.equal(b.calls.length,seeded,'no provider call');
  // A task target stops the same way, before a task is even made (so the crash-loop breaker never sees a failed start).
  const task=await every10(b.s,'Budgeted task',{kind:'task',projectId:project.id,mode:'task',start:true});
  b.clock=start+20*MIN+1000;
  const taskRun=await until(async()=>(await runs(b.s,task.id)).find(r=>r.status!=='running'&&r.status!=='queued'),'the task target run');
  assert.equal(taskRun.status,'skipped');
  assert.match(taskRun.reason??'',/reached its monthly budget/);
  assert.equal((await b.s.invoke('project.work',{projectId:project.id,activityLimit:1})).tasks.items.length,0,'no task was created');
  // A webhook event refused by the budget waits at its sender: retries make one visible skipped run, never one each.
  const hooked=await every10(b.s,'Budgeted hook',{kind:'new',mode:'agent',projectId:project.id},{webhook:true});
  const hook=await b.s.invoke('automations.webhook.rotate',{id:hooked.id}) as unknown as {url:string;secret:string};
  assert.ok(hook.url,'the webhook listener is up');
  for(let i=0;i<3;i++){
    const body=JSON.stringify({note:`event-${i}`}),ts=String(Math.floor(b.clock/1000));
    const res=await fetch(hook.url,{method:'POST',body,headers:{'content-type':'application/json','x-muster-timestamp':ts,'x-muster-signature':signWebhook(hook.secret,ts,body)}});
    const out=await res.json() as {status?:string;reason?:string};
    assert.equal(out.status,'skipped');assert.match(out.reason??'',/reached its monthly budget/);
  }
  const hookRuns=await runs(b.s,hooked.id);
  assert.equal(hookRuns.length,1,`one visible skipped run: ${JSON.stringify(hookRuns.map(r=>[r.status,r.reason]))}`);
  assert.equal(hookRuns[0]!.status,'skipped');
  assert.equal(b.calls.length,seeded,'still no provider call');
});

// Spec: MUS-SPEC-14-1299B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1299b)
test('with the resource scheduler at its limit a due run stays queued, then starts when a slot frees',async t=>{
  const b=await bench(t);
  b.slots.busy=1; // another agent run holds the only slot
  const made=await every10(b.s,'Waits for a slot',{kind:'new',mode:'agent'});
  b.clock+=10*MIN+1000;
  const queued=await until(async()=>(await runs(b.s,made.id)).find(r=>r.status==='queued'),'the queued run');
  assert.equal(queued.trigger,'schedule');
  await idle(300);
  assert.equal((await runs(b.s,made.id)).find(r=>r.id===queued.id)?.status,'queued','it keeps waiting while the slot is taken');
  assert.equal(b.calls.length,0,'no provider call while queued');
  assert.equal(b.scheduler.snapshot().queued.length,1,'it waits in the resource scheduler’s queue');
  b.slots.busy=0; // the other run ended
  const done=await until(async()=>(await runs(b.s,made.id)).find(r=>r.id===queued.id&&r.status==='completed'),'the run after the slot freed');
  assert.equal(done.trigger,'schedule');
  assert.equal(b.calls.length,1,'exactly one provider call');
  assert.equal(b.scheduler.snapshot().queued.length,0);
  assert.equal((await runs(b.s,made.id)).length,1,'the queued run itself started; no second run was made');
  // Pausing a run that waits gives its place in the scheduler's queue back.
  b.slots.busy=1;
  b.clock+=10*MIN+1000;
  const second=await until(async()=>(await runs(b.s,made.id)).find(r=>r.status==='queued'),'the second queued run');
  await b.s.invoke('automations.pause',{id:made.id});
  await until(async()=>(await runs(b.s,made.id)).find(r=>r.id===second.id)?.status==='skipped','the paused run to close');
  await until(()=>b.scheduler.snapshot().queued.length===0,'the scheduler queue to empty');
  assert.equal(b.calls.length,1);
});

// Spec: MUS-SPEC-14-1299C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1299c)
test('an automation outside a Project still runs while a Project’s budget is used up',async t=>{
  const b=await bench(t);
  await spentProject(b);
  const seeded=b.calls.length;
  const made=await every10(b.s,'Personal check',{kind:'new',mode:'agent'});
  b.clock+=10*MIN+1000;
  const done=await until(async()=>(await runs(b.s,made.id)).find(r=>r.status==='completed'),'the personal run');
  assert.equal(done.trigger,'schedule');
  assert.equal(b.calls.length,seeded+1,'one provider call');
});
