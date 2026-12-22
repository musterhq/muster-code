/**
 * Handoff 1222, automation fatigue: pause after N failures in a row, a cap on enabled automations, and an end time.
 * Local fakes only: a scripted provider, an in-memory secret store, a skewed clock and the real service on a scratch data directory.
 * These prove the rules hold in code. They are not proof against a real connector, a real model or a real device.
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
const routine=async(h:Wave2,ext:Record<string,unknown>={},extra:Record<string,unknown>={})=>{
  const chat=await h.s.invoke('chat.create',{});
  const input={name:`Routine ${++seq}`,prompt:'Handle {{note}}',timezone:'UTC',schedule:{kind:'once',at:'2099-01-01T00:00'},permissionMode:'workspace',overlap:'queue',catchUp:'none',
    target:{kind:'chat',chatId:chat.id},ext:{variables:[{name:'note'}],approval:false,activityGate:false,webhook:true,...ext},...extra};
  const made=await h.s.invoke('automations.create',input as never);
  const hook=await h.s.invoke('automations.webhook.rotate',{id:made.id}) as unknown as Hook;
  return {chat,id:made.id,hook,input};
};
const post=async(hook:Hook,note:string)=>{
  const body=JSON.stringify({note:`${note}-${++seq}`});const ts=String(Math.floor(automationTiming.now()/1000));
  const r=await fetch(hook.url!,{method:'POST',body,headers:{'content-type':'application/json','x-muster-timestamp':ts,'x-muster-signature':signWebhook(hook.secret!,ts,body)}});
  return {status:r.status,body:await r.json().catch(()=>({})) as {status?:string;reason?:string}};
};
const all=async(h:Wave2)=>await h.s.invoke('automations.list',undefined as never) as unknown as AutomationView[];
const view=async(h:Wave2,id:string)=>(await all(h)).find(a=>a.id===id)!;
type Item=Record<string,any>;
const timeline=async(h:Wave2,id:string)=>(await h.s.invoke('chat.timeline',{id})).items as unknown as Item[];
const notices=async(h:Wave2,chatId:string)=>(await timeline(h,chatId)).filter(i=>i.kind==='notice'&&i.data?.kind==='unattended-hold');
const settled=(h:Wave2,id:string)=>until(async()=>(await h.s.invoke('automations.runs',{id}) as Array<{status:string}>).every(r=>!['queued','running','awaiting'].includes(r.status)),'runs to settle');
/** The window breaker is kept out of the way (it needs 50 failures in a minute) so only the consecutive count can pause. */
const SLOW={turnsPerHour:50,turnsPerDay:500,breakerFailures:50,breakerWindowMinutes:1};
const fire=async(h:Wave2,r:{id:string;hook:Hook},note:string,gap=10*60_000)=>{const x=await post(r.hook,note);await settled(h,r.id);skew+=gap;return x;};
const msg=(e:unknown)=>e instanceof Error?e.message:String(e);

// Spec: MUS-SPEC-14-1241A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1241a)
test('a routine that fails five times in a row, however far apart, is paused once with the last error, and the next wake makes no model call',async t=>{
  const h=await setup(t);
  h.sayWhen(/boom/,'',{fail:'provider exploded'});
  const r=await routine(h,{limits:SLOW});
  for(let i=0;i<4;i++){assert.equal((await fire(h,r,'boom')).body.status,'started');assert.equal((await view(h,r.id)).safety.hold,undefined,`still live after ${i+1} failures`);}
  await fire(h,r,'boom');
  const v=await until(async()=>{const x=await view(h,r.id);return x.safety.hold?x:false;},'the fatigue pause');
  assert.equal(v.safety.hold?.kind,'breaker');
  assert.match(v.safety.hold!.reason,/5 (automatic )?runs? (in a row|failed in a row)|5 in a row/i);assert.match(v.safety.hold!.reason,/provider exploded/);assert.match(v.safety.hold!.fix,/resume/i);
  assert.ok(await view(h,r.id),'paused, not deleted');
  const calls=h.calls.length;
  const held=await post(r.hook,'boom');assert.equal(held.body.status,'skipped');assert.equal(h.calls.length,calls,'a held wake makes no model call');
  await post(r.hook,'boom');
  assert.equal((await notices(h,r.chat.id)).length,1,'one notice, however many wakes are dropped');
  assert.match(String((await notices(h,r.chat.id))[0].text),/provider exploded/);
  // The setting: default 5, range 3 to 20, anything else falls back.
  assert.equal(DEFAULT_LIMITS.fatigueFailures,5);
  assert.equal(limitsOf({fatigueFailures:3}).fatigueFailures,3);assert.equal(limitsOf({fatigueFailures:20}).fatigueFailures,20);
  assert.equal(limitsOf({fatigueFailures:2}).fatigueFailures,5);assert.equal(limitsOf({fatigueFailures:21}).fatigueFailures,5);
  assert.deepEqual(storedLimits({fatigueFailures:5}),undefined);assert.deepEqual(storedLimits({fatigueFailures:8}),{fatigueFailures:8});
});

// Spec: MUS-SPEC-14-1241B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1241b)
test('failures broken by a success, or caused by Run now, never reach the fatigue count',async t=>{
  const h=await setup(t);
  h.sayWhen(/boom/,'',{fail:'provider exploded'});
  const r=await routine(h,{limits:{...SLOW,fatigueFailures:3}});
  await fire(h,r,'boom');await fire(h,r,'boom');await fire(h,r,'fine');
  await fire(h,r,'boom');await fire(h,r,'boom');
  assert.equal((await view(h,r.id)).safety.hold,undefined,'a success started the count again');
  for(let i=0;i<4;i++){await h.s.invoke('automations.runNow',{id:r.id,variables:{note:'boom'}});await settled(h,r.id);skew+=10*60_000;}
  assert.equal((await view(h,r.id)).safety.hold,undefined,'Run now is the owner acting, so it is not counted');
  await fire(h,r,'boom');
  assert.equal((await view(h,r.id)).safety.hold?.kind,'breaker','the third automatic failure in a row pauses it');
});

// Spec: MUS-SPEC-14-1241C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1241c)
test('resume lifts the fatigue pause and failures before it no longer count',async t=>{
  const h=await setup(t);
  h.sayWhen(/boom/,'',{fail:'provider exploded'});
  const r=await routine(h,{limits:{...SLOW,fatigueFailures:3}});
  for(let i=0;i<3;i++)await fire(h,r,'boom');
  assert.equal((await view(h,r.id)).safety.hold?.kind,'breaker');
  const back=await h.s.invoke('automations.resume',{id:r.id});
  assert.equal(back.safety.hold,undefined);
  const calls=h.calls.length;
  assert.equal((await fire(h,r,'boom')).body.status,'started');assert.equal(h.calls.length,calls+1,'it runs again');
  await fire(h,r,'boom');
  assert.equal((await view(h,r.id)).safety.hold,undefined,'two failures after the resume are not three');
  await fire(h,r,'boom');
  assert.equal((await view(h,r.id)).safety.hold?.kind,'breaker','a new run of three pauses it again');
  assert.equal((await notices(h,r.chat.id)).length,2,'a second pause is a new notice');
});

// Spec: MUS-SPEC-14-1241D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1241d)
test('creating or resuming past the enabled cap is refused with a clear message, existing ones are left alone, and the cap is configurable',async t=>{
  const h=await setup(t);
  assert.deepEqual(await h.s.invoke('automations.settings.get',{} as never),{enabledCap:20});
  const a=await routine(h),b=await routine(h),c=await routine(h);
  await h.s.invoke('automations.settings.set',{enabledCap:2} as never);
  assert.deepEqual(await h.s.invoke('automations.settings.get',{} as never),{enabledCap:2});
  assert.equal((await all(h)).filter(x=>!x.paused).length,3,'lowering the cap leaves the existing ones running');
  assert.equal((await post(a.hook,'ok')).body.status,'started');
  await assert.rejects(routine(h),e=>/limit is 2/i.test(msg(e))&&/pause|delete|raise/i.test(msg(e)));
  assert.equal((await all(h)).length,3,'nothing was created');
  await h.s.invoke('automations.pause',{id:c.id});
  await assert.rejects(h.s.invoke('automations.resume',{id:c.id}),/limit is 2/i);
  assert.equal((await view(h,c.id)).paused,true);
  await h.s.invoke('automations.pause',{id:b.id});
  const d=await routine(h);assert.equal((await view(h,d.id)).paused,false,'pausing one made room');
  await assert.rejects(h.s.invoke('automations.resume',{id:b.id}),/limit is 2/i);
  for(const bad of [0,-1,51,500,2.5,'x'])await assert.rejects(h.s.invoke('automations.settings.set',{enabledCap:bad} as never),/between 1 and 50/i,String(bad));
  assert.deepEqual(await h.s.invoke('automations.settings.get',{} as never),{enabledCap:2});
  await h.s.invoke('automations.settings.set',{enabledCap:3} as never);
  assert.equal((await h.s.invoke('automations.resume',{id:b.id})).paused,false,'a higher cap lets it in');
});

// Spec: MUS-SPEC-14-1241E (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1241e)
test('after its end time an automation never fires, shows as ended, and bad end times are refused',async t=>{
  const h=await setup(t);
  const endsAt=new Date(Date.now()+30*60_000).toISOString();
  const r=await routine(h,{endsAt});
  const v0=await view(h,r.id);assert.equal(v0.ext.endsAt,endsAt);assert.ok(!v0.ended);
  assert.equal((await post(r.hook,'before')).body.status,'started');await settled(h,r.id);
  const calls=h.calls.length;
  skew=31*60_000;
  const late=await post(r.hook,'after');assert.equal(late.body.status,'skipped');assert.match(late.body.reason!,/ended/i);
  assert.equal(h.calls.length,calls,'no model call after the end');
  await assert.rejects(h.s.invoke('automations.runNow',{id:r.id,variables:{note:'x'}}),/ended/i);
  const v=await view(h,r.id);assert.equal(v.ended,true);assert.equal(v.ext.endsAt,endsAt);
  // An ended automation does not use up a place under the cap.
  await h.s.invoke('automations.settings.set',{enabledCap:1} as never);
  const other=await routine(h);assert.equal((await view(h,other.id)).paused,false);
  // Edits keep the end time; a bad or past one is refused; a later one makes it live again.
  const input={...r.input,id:r.id,name:'Renamed'};
  assert.equal((await h.s.invoke('automations.update',input as never)).ext.endsAt,endsAt,'an edit that leaves it alone is allowed');
  await assert.rejects(h.s.invoke('automations.update',{...input,ext:{...input.ext,endsAt:'next tuesday-ish'}} as never),/valid end time/i);
  await assert.rejects(h.s.invoke('automations.update',{...input,ext:{...input.ext,endsAt:new Date(Date.now()+10*60_000).toISOString()}} as never),/already passed|in the past|future/i);
  await assert.rejects(routine(h,{endsAt:'nope'}),/valid end time/i);
  await assert.rejects(routine(h,{endsAt:new Date(Date.now()+skew-60_000).toISOString()}),/already passed|in the past|future/i);
  const later=new Date(Date.now()+skew+60*60_000).toISOString();
  await assert.rejects(h.s.invoke('automations.update',{...input,ext:{...input.ext,endsAt:later}} as never),/limit is 1/i,'making it live again must fit the cap');
  await h.s.invoke('automations.settings.set',{enabledCap:5} as never);
  const back=await h.s.invoke('automations.update',{...input,ext:{...input.ext,endsAt:later}} as never);assert.ok(!back.ended);
  assert.equal((await post(r.hook,'again')).body.status,'started');
});
