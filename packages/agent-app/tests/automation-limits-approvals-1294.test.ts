/**
 * #1294, found in a two-hour soak: the default turn caps fought the schedule (a catch-up used up the hour and a scheduled run was
 * dropped), a pending approval was lost on restart, and a pre-run approval gate never expired.
 * Local fakes only: a scripted provider, an in-memory secret store and the real service on a scratch data directory, closed and
 * opened again on the same directory to stand in for a restart. No model or provider CLI is ever called.
 */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createAgentService} from '../src/runtime/service.ts';
import {automationTiming} from '../src/runtime/domains/automations.ts';
import {signWebhook} from '../src/runtime/automations/webhook.ts';
import {ensureSafetyTables,evaluateCaps,recordTurn} from '../src/runtime/automations/unattended-safety.ts';
import {DEFAULT_LIMITS,limitsOf,storedLimits} from '../src/shared/unattended-limits.ts';
import type {ProviderAdapter,ProviderInput} from '../src/runtime/provider.ts';
import type {AutomationView} from '../src/shared/domains/automations-protocol.ts';

type Service=ReturnType<typeof createAgentService>;
type Item=Record<string,any>;
type Run={id:string;status:string;trigger:string;reason?:string;scheduledFor?:string};
const MIN=60_000;

async function until<T>(check:()=>T|Promise<T>,label:string):Promise<Exclude<NonNullable<T>,false>>{
  for(let i=0;i<2000;i++){const v=await check();if(v)return v as Exclude<NonNullable<T>,false>;await new Promise(r=>setTimeout(r,3));}
  assert.fail(`${label} not reached`);
}
const memorySecrets=()=>{const m=new Map<string,string>();return {secureStorage:()=>true,set:(id:string,v:unknown)=>{m.set(id,String(v));},get:(id:string)=>m.get(id),clear:(id:string)=>{m.delete(id);}};};

/** One data directory that outlives several service instances: `open()` is a launch, `close()` a graceful quit. */
async function bench(t:TestContext,onRequest?:(input:ProviderInput)=>Promise<string>){
  const dataDir=await mkdtemp(join(tmpdir(),'muster-1294-'));
  const secrets=memorySecrets();
  let clock=Date.now();
  automationTiming.now=()=>clock;automationTiming.webhookPort=0;automationTiming.secrets=()=>secrets as never;
  automationTiming.tickMs=5;automationTiming.firstTickMs=5;
  const calls:ProviderInput[]=[];
  const provider:ProviderAdapter={
    info:()=>[{id:'scripted',name:'Scripted',available:true,identityMasked:'configured',models:[{id:'scripted-model',name:'Scripted model'}]}],
    stop:async()=>true,dispose(){},
    async run(input){
      calls.push(input);
      input.onTurnAccepted?.({threadId:`thr-${input.chat.id}`,turnId:`turn-${calls.length}`,dispatchState:'dispatched'});
      const reply=onRequest&&/needs-approval/.test(input.prompt)?await onRequest(input):'Done.';
      return {status:'completed',finalMessage:reply,dispatchState:'dispatched'};
    },
  };
  let current:Service|undefined;
  const open=()=>{current=createAgentService({dataDir,provider,onEvent(){}});return current;};
  const close=async()=>{const s=current;current=undefined;await s?.dispose();};
  t.after(async()=>{await close();automationTiming.now=()=>Date.now();automationTiming.tickMs=30_000;automationTiming.firstTickMs=1_000;automationTiming.secrets=undefined;automationTiming.webhookPort=47831;await rm(dataDir,{recursive:true,force:true});});
  return {dataDir,calls,open,close,get clock(){return clock;},set clock(v:number){clock=v;}};
}
const runs=async(s:Service,id:string)=>await s.invoke('automations.runs',{id}) as unknown as Run[];
const view=async(s:Service,id:string)=>(await s.invoke('automations.list',undefined as never) as unknown as AutomationView[]).find(a=>a.id===id)!;
const allItems=async(s:Service)=>{const out:Item[]=[];for(const chat of (await s.invoke('app.snapshot',undefined)).chats)out.push(...(await s.invoke('chat.timeline',{id:chat.id})).items as unknown as Item[]);return out;};
const approvals=async(s:Service)=>(await allItems(s)).filter(i=>i.kind==='approval');
const settled=(s:Service,id:string)=>until(async()=>{const r=await runs(s,id);return r.length>0&&r.every(x=>!['queued','running','awaiting'].includes(x.status))?r:false;},'runs to settle');
type Hook={url:string|null;secret:string|null};
let seq=0;
const post=async(clock:number,hook:Hook,note:string)=>{
  const body=JSON.stringify({note:`${note}-${++seq}`});const ts=String(Math.floor(clock/1000));
  const r=await fetch(hook.url!,{method:'POST',body,headers:{'content-type':'application/json','x-muster-timestamp':ts,'x-muster-signature':signWebhook(hook.secret!,ts,body)}});
  return await r.json().catch(()=>({})) as {status?:string;reason?:string};
};
/** A webhook routine that starts a new chat per event, nobody watching. */
const webhookRoutine=async(s:Service,ext:Record<string,unknown>={})=>{
  const made=await s.invoke('automations.create',{name:'Inbox routine',prompt:'Handle {{note}}',timezone:'UTC',schedule:{kind:'once',at:'2099-01-01T00:00'},permissionMode:'workspace',overlap:'queue',catchUp:'none',
    target:{kind:'new',mode:'agent'},ext:{variables:[{name:'note'}],approval:false,activityGate:false,webhook:true,...ext}} as never);
  const hook=await s.invoke('automations.webhook.rotate',{id:made.id}) as unknown as Hook;
  return {id:made.id,hook};
};

// Spec: MUS-SPEC-14-1294A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1294a)
test('turn caps the owner never set follow the schedule, and explicit limits are kept exactly as set',async t=>{
  // Every 10 minutes fires 6 times an hour: the default leaves room for 7; every 5 minutes, 13. Schedules that fire rarely keep 6.
  assert.equal(limitsOf(undefined,6).turnsPerHour,7);
  assert.equal(limitsOf(undefined,12).turnsPerHour,13);
  assert.ok(limitsOf(undefined,12).turnsPerDay>=13*24,'the day leaves room for the hour times 24');
  assert.deepEqual(limitsOf(undefined,1),DEFAULT_LIMITS);
  assert.deepEqual(limitsOf(undefined),DEFAULT_LIMITS);
  assert.equal(limitsOf({turnsPerHour:2},12).turnsPerHour,2,'an explicit limit wins over the schedule');
  assert.deepEqual(storedLimits({turnsPerHour:6}),{turnsPerHour:6},'an explicit 6 is kept, so the schedule default never replaces it');
  assert.equal(storedLimits({usdPerDay:5}),undefined);
  const b=await bench(t);const s=b.open();
  const save=(minutes:number,limits?:Record<string,number>)=>s.invoke('automations.create',{name:`Every ${minutes}`,prompt:'Check.',target:{kind:'new',mode:'agent'},schedule:{kind:'interval',minutes},timezone:'UTC',permissionMode:'workspace',overlap:'skip',catchUp:'one',...(limits?{ext:{variables:[],approval:false,activityGate:false,webhook:false,limits}}:{})} as never);
  const ten=await save(10),five=await save(5),cron=await s.invoke('automations.create',{name:'Cron',prompt:'Check.',target:{kind:'new',mode:'agent'},schedule:{kind:'cron',expr:'*/10 * * * *'},timezone:'UTC',permissionMode:'workspace',overlap:'skip',catchUp:'one'} as never);
  const mine=await save(5,{turnsPerHour:3}),six=await save(10,{turnsPerHour:6});
  assert.equal((await view(s,ten.id)).safety.limits.turnsPerHour,7);
  assert.equal((await view(s,five.id)).safety.limits.turnsPerHour,13);
  assert.equal((await view(s,cron.id)).safety.limits.turnsPerHour,7);
  assert.equal((await view(s,mine.id)).safety.limits.turnsPerHour,3);
  assert.equal((await view(s,six.id)).safety.limits.turnsPerHour,6);
  // Six scheduled turns in the last hour of a 10-minute automation is its own schedule, not a reason to hold it.
  const db=new DatabaseSync(':memory:');ensureSafetyTables(db);
  const now=Date.now();for(let i=0;i<6;i++)recordTurn(db,'a',`r${i}`,now-(55-i*10)*MIN);
  assert.equal(evaluateCaps(db,'a',limitsOf(undefined),now)?.kind,'turns-hour','the old flat default of 6 would hold it');
  assert.equal(evaluateCaps(db,'a',limitsOf(undefined,6),now),undefined);
});

// Spec: MUS-SPEC-14-1294B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1294b)
test('a catch-up run after a restart does not use up the hourly window, so the next scheduled run still goes',async t=>{
  const b=await bench(t);let s=b.open();
  const start=b.clock;
  // Explicit limit 5, kept as set: the hour holds 4 scheduled runs and the catch-up, and the fifth scheduled run must still go.
  const made=await s.invoke('automations.create',{name:'Every 10',prompt:'Check.',target:{kind:'new',mode:'agent'},schedule:{kind:'interval',minutes:10},timezone:'UTC',permissionMode:'workspace',overlap:'skip',catchUp:'one',
    ext:{variables:[],approval:false,activityGate:false,webhook:false,limits:{turnsPerHour:5}}} as never);
  for(let i=1;i<=4;i++){b.clock=start+i*10*MIN+1000;await until(async()=>(await runs(s,made.id)).filter(r=>r.status==='completed').length===i,`scheduled run ${i}`);}
  await b.close();
  // Closed across the 50-minute firing: the next launch, at 55 minutes, runs one catch-up for it.
  b.clock=start+55*MIN;s=b.open();
  await until(async()=>(await runs(s,made.id)).some(r=>r.trigger==='catch-up'&&r.status==='completed'),'the catch-up run');
  assert.equal((await view(s,made.id)).safety.usage.turnsHour,4,'the catch-up is not counted in the hour');
  b.clock=start+60*MIN+1000;
  await until(async()=>(await runs(s,made.id)).filter(r=>r.status==='completed').length===6,'the 60-minute run');
  const all=await runs(s,made.id);
  assert.equal(all.filter(r=>r.status==='skipped').length,0,`no run was held: ${JSON.stringify(all.map(r=>[r.trigger,r.status,r.reason]))}`);
  assert.equal(b.calls.length,6);
  assert.equal((await view(s,made.id)).safety.usage.turnsDay,6,'the catch-up still counts toward the day');
});

// Spec: MUS-SPEC-14-1294C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1294c)
test('a pending approval of an unattended run survives a restart, and approving it runs its webhook event once',async t=>{
  const decisions:unknown[]=[];
  const b=await bench(t,async input=>{decisions.push(await input.onRequest('item/commandExecution/requestApproval',{command:'rm -f scratch.tmp'}));return 'handled';});
  let s=b.open();
  const r=await webhookRoutine(s);
  assert.equal((await post(b.clock,r.hook,'needs-approval')).status,'started');
  const card=await until(async()=>(await approvals(s)).find(i=>i.status==='pending'),'the approval card');
  assert.equal(card.data.automationRunId,(await runs(s,r.id))[0]!.id,'the card names the run it came from');
  // A graceful quit while the card waits (the soak's restart).
  await b.close();
  s=b.open();
  const restored=await until(async()=>(await approvals(s)).find(i=>i.id===card.id),'the card after the restart');
  assert.equal(restored.status,'pending','raised again, not unavailable');
  const snap=await s.invoke('app.snapshot',undefined) as unknown as {attention:{totalRequests:number}};
  assert.equal(snap.attention.totalRequests,1,'it is a live request again');
  assert.equal(b.calls.length,1,'nothing ran while it waited');
  await s.invoke('approval.respond',{id:card.id,approved:true});
  // The event runs again with its own values, and the approved action goes through without a second card.
  await until(()=>b.calls.length===2,'the webhook event to run again');
  assert.match(b.calls[1]!.prompt,/needs-approval-/);
  assert.equal(b.calls[1]!.prompt,b.calls[0]!.prompt,'the same event');
  await until(()=>decisions.length===2,'the re-run to be answered');
  assert.deepEqual(decisions[1],{decision:'accept'});
  const list=await settled(s,r.id);
  assert.equal(list.filter(x=>x.reason==='Approved by you.').length,1,'one run for the approved card');
  assert.deepEqual((await approvals(s)).map(i=>i.status),['approved'],'no second card was raised');
  // A second answer and a second restart never run it again.
  // #1316: the same answer again is applied once (a surface retrying); a different one is refused.
  await s.invoke('approval.respond',{id:card.id,approved:true});
  await assert.rejects(s.invoke('approval.respond',{id:card.id,approved:false}),/already answered/);
  await b.close();s=b.open();
  await new Promise(r=>setTimeout(r,60));
  assert.equal(b.calls.length,2,'no duplicate after a second restart');
  assert.deepEqual((await approvals(s)).map(i=>i.status),['approved']);
  assert.equal((await runs(s,r.id)).length,2);
});

// Spec: MUS-SPEC-14-1294D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1294d)
test('a restored approval still expires on its stored deadline, resolves to "don\'t act", and a late yes runs nothing',async t=>{
  const b=await bench(t,async input=>{await input.onRequest('item/commandExecution/requestApproval',{command:'rm -f scratch.tmp'});return 'handled';});
  let s=b.open();
  const r=await webhookRoutine(s,{limits:{approvalMinutes:10}});
  assert.equal((await post(b.clock,r.hook,'needs-approval')).status,'started');
  const card=await until(async()=>(await approvals(s)).find(i=>i.status==='pending'),'the approval card');
  await b.close();s=b.open();
  await until(async()=>(await approvals(s)).find(i=>i.id===card.id&&i.status==='pending'),'the restored card');
  const realNow=Date.now;Date.now=()=>realNow()+11*MIN;
  try{assert.deepEqual(await s.invoke('attention.sweep',{}),{expired:1});}finally{Date.now=realNow;}
  assert.equal((await approvals(s)).find(i=>i.id===card.id)?.status,'expired');
  await assert.rejects(s.invoke('approval.respond',{id:card.id,approved:true}),/expired.*10 minutes/is);
  await new Promise(r=>setTimeout(r,60));
  assert.equal(b.calls.length,1,'the stale event never ran');
  // A card whose deadline passed while Muster was closed comes back expired, never pending.
  b.clock+=MIN;
  assert.equal((await post(b.clock,(await s.invoke('automations.webhook.rotate',{id:r.id}) as unknown as Hook),'needs-approval')).status,'started');
  const second=await until(async()=>(await approvals(s)).find(i=>i.status==='pending'),'a second card');
  await b.close();
  Date.now=()=>realNow()+11*MIN;
  try{s=b.open();assert.equal((await approvals(s)).find(i=>i.id===second.id)?.status,'expired');}finally{Date.now=realNow;}
  assert.equal(b.calls.length,2);
});

// Spec: MUS-SPEC-14-1294E (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1294e)
test('a pre-run approval gate expires on the approval window, also across a restart, and approving it late runs nothing',async t=>{
  const b=await bench(t);let s=b.open();
  const r=await webhookRoutine(s,{approval:true,limits:{approvalMinutes:10}});
  assert.equal((await post(b.clock,r.hook,'gated')).status,'awaiting');
  const [gate]=(await s.invoke('automations.gate.list',undefined as never) as unknown as {items:Array<{id:string}>}).items;
  assert.ok(gate);
  b.clock+=11*MIN;
  assert.deepEqual(await s.invoke('automations.gate.list',undefined as never),{items:[]},'an expired gate is no longer offered');
  const [run]=await runs(s,r.id);
  assert.equal(run!.status,'skipped');assert.match(run!.reason??'',/approval expired.*10 minutes.*nothing was approved or run/is);
  await assert.rejects(s.invoke('automations.gate.decide',{id:gate!.id,approve:true}),/expired.*10 minutes/is);
  assert.deepEqual(await s.invoke('automations.gate.decide',{id:gate!.id,approve:false}),{ok:true},'declining an expired gate is fine');
  // A new event is not blocked behind the expired one.
  b.clock+=1000;
  assert.equal((await post(b.clock,r.hook,'gated-again')).status,'awaiting');
  const [fresh]=(await s.invoke('automations.gate.list',undefined as never) as unknown as {items:Array<{id:string}>}).items;
  // A gate stored before a restart expires too, even if nobody opens the list.
  await b.close();b.clock+=11*MIN;s=b.open();
  const after=await until(async()=>{const x=await runs(s,r.id);return x.every(y=>y.status!=='awaiting')?x:false;},'the old gate to expire at start');
  assert.equal(after.filter(x=>/approval expired/i.test(x.reason??'')).length,2);
  await assert.rejects(s.invoke('automations.gate.decide',{id:fresh!.id,approve:true}),/expired/i);
  assert.equal(b.calls.length,0,'no gated run ever reached the model');
});
