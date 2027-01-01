/**
 * Handoff 1222, unattended-run safety for 24/7 agents: per-agent turn and spend caps, approval expiry, the crash-loop breaker.
 * Local fakes only: a scripted provider, an in-memory secret store and the real service on a scratch data directory.
 * These prove the rules hold in code. They are not proof against a real connector, a real model price list or a real device.
 */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {TestContext} from 'node:test';
import {wave2,until,type Wave2} from './wave2-harness.ts';
import {automationTiming} from '../src/runtime/domains/automations.ts';
import {signWebhook} from '../src/runtime/automations/webhook.ts';
import {DEFAULT_LIMITS,limitsOf,storedLimits} from '../src/shared/unattended-limits.ts';
import type {AutomationView} from '../src/shared/domains/automations-protocol.ts';

const memorySecrets=()=>{const m=new Map<string,string>();return {secureStorage:()=>true,set:(id:string,v:unknown)=>{m.set(id,String(v));},get:(id:string)=>m.get(id),clear:(id:string)=>{m.delete(id);}};};
let skew=0;
const setup=async(t:TestContext)=>{
  skew=0;automationTiming.webhookPort=0;const secrets=memorySecrets();automationTiming.secrets=()=>secrets as never;
  automationTiming.now=()=>Date.now()+skew;
  t.after(()=>{automationTiming.now=()=>Date.now();automationTiming.tickMs=30_000;automationTiming.firstTickMs=1_000;});
  return wave2(t);
};
type Hook={url:string|null;secret:string|null};
let seq=0;
/** A routine an outside webhook can start, running in its own chat with nobody watching. */
const routine=async(h:Wave2,ext:Record<string,unknown>={})=>{
  const chat=await h.s.invoke('chat.create',{});
  const input={name:'Unattended routine',prompt:'Handle {{note}}',timezone:'UTC',schedule:{kind:'once',at:'2099-01-01T00:00'},permissionMode:'workspace',overlap:'queue',catchUp:'none',
    target:{kind:'chat',chatId:chat.id},ext:{variables:[{name:'note'}],approval:false,activityGate:false,webhook:true,...ext}};
  const made=await h.s.invoke('automations.create',input as never);
  const hook=await h.s.invoke('automations.webhook.rotate',{id:made.id}) as unknown as Hook;
  return {chat,id:made.id,hook,input};
};
const post=async(hook:Hook,note:string)=>{
  const body=JSON.stringify({note:`${note}-${++seq}`});const ts=String(Math.floor(automationTiming.now()/1000));
  const r=await fetch(hook.url!,{method:'POST',body,headers:{'content-type':'application/json','x-muster-timestamp':ts,'x-muster-signature':signWebhook(hook.secret!,ts,body)}});
  return {status:r.status,body:await r.json().catch(()=>({})) as {status?:string;reason?:string}};
};
const view=async(h:Wave2,id:string)=>(await h.s.invoke('automations.list',undefined as never) as unknown as AutomationView[]).find(a=>a.id===id)!;
type Item=Record<string,any>;
const timeline=async(h:Wave2,id:string)=>(await h.s.invoke('chat.timeline',{id})).items as unknown as Item[];
const notices=async(h:Wave2,chatId:string)=>(await timeline(h,chatId)).filter(i=>i.kind==='notice'&&i.data?.kind==='unattended-hold');
const settled=(h:Wave2,id:string)=>until(async()=>(await h.s.invoke('automations.runs',{id}) as Array<{status:string}>).every(r=>!['queued','running','awaiting'].includes(r.status)),'runs to settle');

// Spec: MUS-SPEC-14-1236A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1236a)
test('an agent over its hourly turn cap is held: no model call, a visible reason with the fix, one notice, and the window resets',async t=>{
  const h=await setup(t);
  const r=await routine(h,{limits:{turnsPerHour:2}});
  assert.equal((await view(h,r.id)).safety.limits.turnsPerHour,2);
  for(let i=0;i<2;i++){assert.equal((await post(r.hook,'ok')).body.status,'started');await settled(h,r.id);}
  assert.equal(h.calls.length,2);
  const held=await post(r.hook,'over');
  assert.equal(held.body.status,'skipped');assert.match(held.body.reason!,/limit of 2 unattended/i);assert.match(held.body.reason!,/raise/i);
  assert.equal(h.calls.length,2,'a held wake makes no model call');
  await post(r.hook,'over2');await post(r.hook,'over3');
  assert.equal(h.calls.length,2);
  const v=await view(h,r.id);
  assert.equal(v.safety.hold?.kind,'turns-hour');assert.ok(v.safety.hold?.resetsAt);assert.equal(v.safety.usage.turnsHour,2);
  assert.equal((await notices(h,r.chat.id)).length,1,'the owner is told once, not once per dropped wake');
  skew=61*60_000; // the hour rolls over
  assert.equal((await post(r.hook,'later')).body.status,'started');
  assert.equal((await view(h,r.id)).safety.hold,undefined);
});

// Spec: MUS-SPEC-14-1236B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1236b)
test('the daily turn cap holds across hours, and only the owner raising the cap continues early',async t=>{
  const h=await setup(t);
  const r=await routine(h,{limits:{turnsPerHour:10,turnsPerDay:3}});
  for(let i=0;i<3;i++){assert.equal((await post(r.hook,'d')).body.status,'started');await settled(h,r.id);skew+=2*60*60_000;}
  const held=await post(r.hook,'over');
  assert.equal(held.body.status,'skipped');assert.match(held.body.reason!,/limit of 3 unattended/i);
  assert.equal((await view(h,r.id)).safety.hold?.kind,'turns-day');
  // A retry of the very same hold does not buy anything.
  assert.equal((await post(r.hook,'retry')).body.status,'skipped');assert.equal(h.calls.length,3);
  // The owner raises the cap through the normal edit: that, and only that, lets work continue before the window rolls over.
  await h.s.invoke('automations.update',{...r.input,id:r.id,ext:{...r.input.ext,limits:{turnsPerHour:10,turnsPerDay:6}}} as never);
  assert.equal((await post(r.hook,'raised')).body.status,'started');
  await settled(h,r.id);assert.equal(h.calls.length,4);
});

// Spec: MUS-SPEC-14-1236C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1236c)
test('the daily dollar cap counts real ledger cost, and a held agent asks its owner instead of silently dropping work',async t=>{
  const h=await setup(t);
  // About $3 a turn at these prices (1200 in + 300 out tokens).
  await h.s.invoke('models.policy.setPricing',{key:'scripted::scripted-model',pricing:{inputPerMTok:2000,outputPerMTok:2000}} as never);
  const r=await routine(h,{limits:{usdPerDay:5}});
  const chatId=r.chat.id;
  for(let i=0;i<2;i++){assert.equal((await post(r.hook,'spend')).body.status,'started');await settled(h,r.id);
    await until(async()=>(await view(h,r.id)).safety.usage.usdDay>(i?5:2),'the ledger to record the turn');}
  const held=await post(r.hook,'over');
  assert.equal(held.body.status,'skipped');assert.match(held.body.reason!,/\$5/);assert.match(held.body.reason!,/raise/i);
  assert.equal(h.calls.length,2);
  const v=await view(h,r.id);assert.equal(v.safety.hold?.kind,'spend-day');
  const n=await notices(h,chatId);assert.equal(n.length,1);assert.match(String(n[0].text),/Held/);
  assert.ok((await h.s.invoke('app.snapshot',undefined)).chats.some((c:{id:string})=>c.id===chatId));
  skew=25*60*60_000;
  assert.equal((await post(r.hook,'next-day')).body.status,'started','the dollar window rolls over after a day');
});

// Spec: MUS-SPEC-14-1236D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1236d)
test('defaults are conservative, bad values fall back, and only non-default limits are stored',async t=>{
  assert.deepEqual(DEFAULT_LIMITS,{turnsPerHour:6,turnsPerDay:40,usdPerDay:5,approvalMinutes:30,breakerFailures:3,breakerWindowMinutes:60,fatigueFailures:5});
  assert.deepEqual(limitsOf(undefined),DEFAULT_LIMITS);
  assert.deepEqual(limitsOf({turnsPerHour:-3,turnsPerDay:'x',usdPerDay:Number.NaN} as never),DEFAULT_LIMITS);
  assert.equal(limitsOf({turnsPerHour:3}).turnsPerHour,3);
  assert.equal(storedLimits({usdPerDay:5}),undefined,'a value equal to the default is not stored');
  // #1294: the turn caps' default follows the schedule, so a turn cap the owner set is kept as set, even at the plain default.
  assert.deepEqual(storedLimits({turnsPerHour:6}),{turnsPerHour:6});
  assert.deepEqual(storedLimits({turnsPerHour:3}),{turnsPerHour:3});
  const h=await setup(t);const r=await routine(h);
  const v=await view(h,r.id);
  assert.deepEqual(v.safety.limits,DEFAULT_LIMITS);assert.equal(v.safety.hold,undefined);assert.deepEqual(v.safety.usage,{turnsHour:0,turnsDay:0,usdDay:0});
});

// Spec: MUS-SPEC-14-1236E (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1236e)
test('a pending approval from an unattended run expires after the configured minutes, cancels the run as "approval expired" and a late click is refused',async t=>{
  const h=await setup(t);
  let decision:unknown;
  const original=h.provider.run.bind(h.provider);
  h.provider.run=async input=>{
    if(/needs-approval/.test(input.prompt)){decision=await input.onRequest('item/commandExecution/requestApproval',{command:'git push origin main'});return {status:'completed',finalMessage:'pushed',dispatchState:'dispatched'};}
    return original(input);
  };
  const r=await routine(h,{limits:{approvalMinutes:10}});
  assert.equal((await post(r.hook,'needs-approval')).body.status,'started');
  const card=await until(async()=>(await timeline(h,r.chat.id)).find(i=>i.kind==='approval'),'the approval card');
  assert.ok(Date.parse(card!.data!.expiresAt)-Date.now()<=10*60_000+1000,'the unattended deadline is the configured 10 minutes, not the 2 hour window');
  assert.deepEqual(await h.s.invoke('attention.sweep',{}),{expired:0},'nothing due yet');
  const realNow=Date.now;Date.now=()=>realNow()+11*60_000;
  try{assert.deepEqual(await h.s.invoke('attention.sweep',{}),{expired:1});}finally{Date.now=realNow;}
  await until(()=>decision!==undefined,'the provider to be answered');
  assert.deepEqual(decision,{decision:'decline'},'never auto-approved');
  const after=(await timeline(h,r.chat.id)).find(i=>i.id===card!.id);
  assert.equal(after?.status,'expired');
  const runs=await until(async()=>{const x=await h.s.invoke('automations.runs',{id:r.id}) as Array<{status:string;reason?:string}>;return x[0]?.status==='interrupted'?x:false;},'the run to be cancelled');
  assert.match(runs[0].reason??'',/approval expired/i);assert.match(runs[0].reason??'',/10 minutes/);
  await assert.rejects(h.s.invoke('approval.respond',{id:card!.id,approved:true}),/expired.*10 minutes|10 minutes.*expired/is);
});

// (extra coverage for the case above)
test('an approval in a chat nobody automated keeps the normal two hour window',async t=>{
  const h=await setup(t);
  const original=h.provider.run.bind(h.provider);
  h.provider.run=async input=>{if(/needs-approval/.test(input.prompt)){await input.onRequest('item/commandExecution/requestApproval',{command:'git push'});return {status:'completed',finalMessage:'x',dispatchState:'dispatched'};}return original(input);};
  const chat=await h.s.invoke('chat.create',{});await h.s.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'workspace'});
  await h.s.invoke('chat.send',{id:chat.id,text:'needs-approval',requestId:'11111111-1111-4111-8111-111111111111'});
  const card=await until(async()=>(await timeline(h,chat.id)).find(i=>i.kind==='approval'),'the approval card');
  const left=Date.parse(card!.data!.expiresAt)-Date.now();
  assert.ok(left>100*60_000&&left<=121*60_000,'about two hours');
  assert.equal(card!.data!.unattendedMinutes,undefined);
});

// Spec: MUS-SPEC-14-1236F (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1236f)
test('three failed wake runs in the window pause the wake path and alert the owner once; only an explicit resume continues',async t=>{
  const h=await setup(t);
  h.sayWhen(/boom/,'',{fail:'provider exploded'});
  const r=await routine(h);
  for(let i=0;i<3;i++){await post(r.hook,'boom');await settled(h,r.id);}
  await until(async()=>(await view(h,r.id)).safety.hold?.kind==='breaker','the breaker to trip');
  const callsBefore=h.calls.length;
  const held=await post(r.hook,'fine');
  assert.equal(held.body.status,'skipped');assert.match(held.body.reason!,/3 .*failed/i);assert.match(held.body.reason!,/resume/i);
  assert.equal(h.calls.length,callsBefore,'a paused wake path makes no model call');
  await post(r.hook,'fine2');
  assert.equal((await notices(h,r.chat.id)).length,1,'the owner is alerted once');
  // Time passing does not clear it: resume is explicit.
  skew=3*60*60_000;
  assert.equal((await post(r.hook,'fine3')).body.status,'skipped');
  await h.s.invoke('automations.resume',{id:r.id});
  assert.equal((await view(h,r.id)).safety.hold,undefined);
  assert.equal((await post(r.hook,'fine4')).body.status,'started');
});

// (extra coverage for the case above)
test('failures spread over more than the window, or a manual Run now, do not trip the breaker',async t=>{
  const h=await setup(t);
  h.sayWhen(/boom/,'',{fail:'provider exploded'});
  const r=await routine(h,{limits:{breakerFailures:3,breakerWindowMinutes:30,turnsPerHour:50}});
  for(let i=0;i<2;i++){await post(r.hook,'boom');await settled(h,r.id);skew+=20*60_000;}
  await post(r.hook,'boom');await settled(h,r.id);
  assert.equal((await view(h,r.id)).safety.hold,undefined,'two failures in the last 30 minutes is below three');
  for(let i=0;i<3;i++){await h.s.invoke('automations.runNow',{id:r.id,variables:{note:'boom'}});await settled(h,r.id);}
  assert.equal((await view(h,r.id)).safety.hold,undefined,'manual runs are the owner’s own and are not counted');
});
