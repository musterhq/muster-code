/**
 * Handoff 1222, repeated-call circuit breaker: an unattended run that keeps making the same failing call, or whose steps keep
 * returning the same thing, is told once and then stopped, and is never reported as succeeded. Local fakes only: a scripted
 * provider emits tool events, so this proves the wiring and the thresholds, not how a real model behaves in a real loop.
 */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {TestContext} from 'node:test';
import {wave2,until,wait,type Wave2} from './wave2-harness.ts';
import {automationTiming} from '../src/runtime/domains/automations.ts';
import {signWebhook} from '../src/runtime/automations/webhook.ts';

const memorySecrets=()=>{const m=new Map<string,string>();return {secureStorage:()=>true,set:(id:string,v:unknown)=>{m.set(id,String(v));},get:(id:string)=>m.get(id),clear:(id:string)=>{m.delete(id);}};};
const setup=async(t:TestContext)=>{
  automationTiming.webhookPort=0;const secrets=memorySecrets();automationTiming.secrets=()=>secrets as never;
  t.after(()=>{automationTiming.now=()=>Date.now();});
  return wave2(t);
};
type Item=Record<string,any>;
let seq=0;
const routine=async(h:Wave2)=>{
  const chat=await h.s.invoke('chat.create',{});
  const input={name:'Looping routine',prompt:'Handle {{note}}',timezone:'UTC',schedule:{kind:'once',at:'2099-01-01T00:00'},permissionMode:'workspace',overlap:'queue',catchUp:'none',
    target:{kind:'chat',chatId:chat.id},ext:{variables:[{name:'note'}],approval:false,activityGate:false,webhook:true}};
  const made=await h.s.invoke('automations.create',input as never);
  const hook=await h.s.invoke('automations.webhook.rotate',{id:made.id}) as unknown as {url:string;secret:string};
  return {chat,id:made.id,hook};
};
const post=async(hook:{url:string;secret:string},note:string)=>{
  const body=JSON.stringify({note:`${note}-${++seq}`});const ts=String(Math.floor(Date.now()/1000));
  return fetch(hook.url,{method:'POST',body,headers:{'content-type':'application/json','x-muster-timestamp':ts,'x-muster-signature':signWebhook(hook.secret,ts,body)}});
};
const runsOf=async(h:Wave2,id:string)=>await h.s.invoke('automations.runs',{id}) as Array<{status:string;reason?:string;trigger:string}>;
const timeline=async(h:Wave2,id:string)=>(await h.s.invoke('chat.timeline',{id})).items as unknown as Item[];

/** A provider that makes the scripted calls (a step is {command,status,out}) when the prompt says LOOP, then waits to be stopped before it would "finish". */
const script=(h:Wave2,steps:Array<{command:string;failed?:boolean;out:string}>,reached:{n:number;stopped:boolean;steers:string[]})=>{
  const original=h.provider.run.bind(h.provider);
  let release:()=>void=()=>undefined;const released=new Promise<void>(r=>{release=r;});
  h.provider.stop=async()=>{reached.stopped=true;release();return true;};
  h.provider.steer=async(_chatId:string,text:string)=>{reached.steers.push(text);return true;};
  h.provider.run=async input=>{
    if(!/LOOP/.test(input.prompt))return original(input);
    input.onTurnAccepted?.({threadId:`thr-${input.chat.id}`,turnId:'turn-loop',dispatchState:'dispatched'});
    for(const [i,s] of steps.entries()){
      if(reached.stopped)break;
      input.onEvent('item/completed',{item:{id:`s${i}`,type:'commandExecution',command:s.command,status:s.failed?'failed':'completed',exitCode:s.failed?1:0,aggregatedOutput:s.out}});
      reached.n=i+1;await wait(25);
    }
    if(!reached.stopped)await Promise.race([released,wait(400)]);
    return reached.stopped?{status:'failed' as const,finalMessage:'',errorMessage:'Stopped.',dispatchState:'dispatched' as const}:{status:'completed' as const,finalMessage:'All done, nothing wrong.',dispatchState:'dispatched' as const};
  };
};

// Spec: MUS-SPEC-14-1239A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1239a)
test('an unattended run that repeats the same failing call is told once, then stopped as stopped:repeat naming the call and its error',async t=>{
  const h=await setup(t);const seen={n:0,stopped:false,steers:[] as string[]};
  const bad={command:'npm test',failed:true,out:'Error: ENOENT no such file /srv/app/package.json'};
  script(h,[bad,{command:'ls',out:'a b'},bad,bad,bad,bad],seen);
  const r=await routine(h);
  assert.equal((await post(r.hook,'LOOP')).status,202);
  const runs=await until(async()=>{const x=await runsOf(h,r.id);return x[0]&&x[0].status!=='running'&&x[0].status!=='queued'?x:false;},'the run to end');
  assert.equal(runs[0]!.status,'failed','a stopped run is a failure, never a success');
  assert.match(runs[0]!.reason!,/^stopped:repeat/);assert.match(runs[0]!.reason!,/npm test/);assert.match(runs[0]!.reason!,/ENOENT/);
  assert.equal(seen.steers.length,1,'told exactly once, on the second identical failure');assert.match(seen.steers[0]!,/change|different/i);
  assert.equal(seen.stopped,true,'the provider was asked to stop');
  assert.ok(seen.n<=4,`the third failure is the last step that ran (ran ${seen.n})`);
  assert.ok((await timeline(h,r.chat.id)).some(i=>i.kind==='notice'&&/stopped:repeat/.test(i.text)),'the chat says why');
});

// Spec: MUS-SPEC-14-1239B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1239b)
test('an unattended run whose steps keep returning the same result is stopped for making no progress, and a different result starts the count again',async t=>{
  const h=await setup(t);const seen={n:0,stopped:false,steers:[] as string[]};
  const same=(i:number)=>({command:`poll --attempt ${i}`,out:'status: pending'});
  // five identical results (a note), one different (the count starts again), then eight in a row (stop at the eighth)
  script(h,[...Array.from({length:5},(_,i)=>same(i)),{command:'poll --final',out:'status: running'},...Array.from({length:10},(_,i)=>same(i+10))],seen);
  const r=await routine(h);
  assert.equal((await post(r.hook,'LOOP')).status,202);
  const runs=await until(async()=>{const x=await runsOf(h,r.id);return x[0]&&x[0].status!=='running'&&x[0].status!=='queued'?x:false;},'the run to end');
  assert.equal(runs[0]!.status,'failed');assert.match(runs[0]!.reason!,/^stopped:repeat/);assert.match(runs[0]!.reason!,/no (step|progress)/i);
  assert.equal(seen.n,14,'the different result at step six reset the count; the eighth identical one after it ended the run');
  assert.equal(seen.steers.length,2,'one note at the fifth identical result, one after the reset at the fifth again');
});

// Spec: MUS-SPEC-14-1239C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1239c)
test('a person typing in a chat, or pressing Run now, is never stopped by the repeat breaker',async t=>{
  const h=await setup(t);const seen={n:0,stopped:false,steers:[] as string[]};
  const bad={command:'npm test',failed:true,out:'Error: ENOENT'};
  script(h,Array.from({length:6},()=>bad),seen);
  const plain=await h.s.invoke('chat.create',{});
  await h.s.invoke('chat.send',{id:plain.id,text:'LOOP',requestId:'33333333-3333-4333-8333-333333333333'});
  await until(()=>seen.n===6,'the plain chat to make every call');
  await wait(500);
  assert.equal(seen.stopped,false);assert.equal(seen.steers.length,0);assert.equal(seen.n,6);
  const r=await routine(h);seen.n=0;
  await h.s.invoke('automations.runNow',{id:r.id,variables:{note:'LOOP'}});
  const runs=await until(async()=>{const x=await runsOf(h,r.id);return x[0]&&x[0].status!=='running'&&x[0].status!=='queued'?x:false;},'the manual run to end');
  assert.equal(seen.stopped,false);assert.equal(seen.steers.length,0);assert.equal(seen.n,6);
  assert.equal(runs[0]!.status,'completed');
});
