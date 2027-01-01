/**
 * #1316: the durable inbound event log. Incoming events (webhooks and the watchers that deliver through them, repository and CI
 * changes, approval answers from another surface) are appended under an idempotency key before anything acts on them: a key is
 * processed at most once, an event accepted but not yet processed is replayed after the next start, and the log is bounded.
 * Local fakes only: a scripted provider, an in-memory secret store, a mocked GitHub transport and the real service on a scratch
 * data directory, closed (or abandoned, for a crash) and opened again. No model, provider CLI, gh or network is used.
 */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {execFile} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createAgentService} from '../src/runtime/service.ts';
import {automationTiming} from '../src/runtime/domains/automations.ts';
import {signWebhook} from '../src/runtime/automations/webhook.ts';
import {InboundEventLog,ensureInboundTables} from '../src/runtime/inbound-events.ts';
import {setGitHubTransport,type GitHubRequest,type GitHubResponse} from '../src/runtime/github.ts';
import type {ProviderAdapter,ProviderInput} from '../src/runtime/provider.ts';

type Service=ReturnType<typeof createAgentService>;
type Run={id:string;status:string;trigger:string;reason?:string};
type Hook={url:string|null;secret:string|null};
const DAY=24*60*60_000;

async function until<T>(check:()=>T|Promise<T>,label:string,tries=2000):Promise<Exclude<NonNullable<T>,false>>{
  for(let i=0;i<tries;i++){const v=await check();if(v)return v as Exclude<NonNullable<T>,false>;await new Promise(r=>setTimeout(r,3));}
  assert.fail(`${label} not reached`);
}
const settle=(ms=80)=>new Promise(r=>setTimeout(r,ms));
const memorySecrets=()=>{const m=new Map<string,string>();return {secureStorage:()=>true,set:(id:string,v:unknown)=>{m.set(id,String(v));},get:(id:string)=>m.get(id),clear:(id:string)=>{m.delete(id);}};};
const ok=(body:unknown):GitHubResponse=>({status:200,headers:{},body});

/** One data directory that outlives several service instances: `open()` is a launch, `close()` a quit, `crash()` a kill -9. */
async function bench(t:TestContext,onRun?:(input:ProviderInput)=>Promise<void>){
  const dataDir=realpathSync(await mkdtemp(join(tmpdir(),'muster-1316-in-')));
  const secrets=memorySecrets(),saved={...automationTiming};
  Object.assign(automationTiming,{now:()=>Date.now(),webhookPort:0,secrets:()=>secrets as never,tickMs:60_000,firstTickMs:60_000,repoPollMs:15,repoMaxBackoffMs:200});
  const calls:ProviderInput[]=[];
  const provider:ProviderAdapter={
    info:()=>[{id:'scripted',name:'Scripted',available:true,identityMasked:'configured',models:[{id:'scripted-model',name:'Scripted model'}]}],
    stop:async()=>true,dispose(){},
    async run(input){calls.push(input);input.onTurnAccepted?.({threadId:`thr-${input.chat.id}`,turnId:`turn-${calls.length}`,dispatchState:'dispatched'});await onRun?.(input);return {status:'completed',finalMessage:'Done.',dispatchState:'dispatched'};},
  };
  let current:Service|undefined;
  const open=()=>{current=createAgentService({dataDir,provider,onEvent(){}});return current;};
  const close=async()=>{const s=current;current=undefined;await s?.dispose();};
  t.after(async()=>{await close();Object.assign(automationTiming,saved);setGitHubTransport();await rm(dataDir,{recursive:true,force:true,maxRetries:5});});
  return {dataDir,calls,open,close,crash(){current=undefined;}};
}
const runs=async(s:Service,id:string)=>await s.invoke('automations.runs',{id}) as unknown as Run[];
const post=async(hook:Hook,body:Record<string,unknown>,headers:Record<string,string>={},at=Date.now())=>{
  const text=JSON.stringify(body),ts=String(Math.floor(at/1000));
  const r=await fetch(hook.url!,{method:'POST',body:text,headers:{'content-type':'application/json','x-muster-timestamp':ts,'x-muster-signature':signWebhook(hook.secret!,ts,text),...headers}});
  return {code:r.status,...await r.json().catch(()=>({})) as {status?:string;reason?:string}};
};
const webhookRoutine=async(s:Service)=>{
  const made=await s.invoke('automations.create',{name:'Intake',prompt:'Handle {{note}}',timezone:'UTC',schedule:{kind:'once',at:'2099-01-01T00:00'},permissionMode:'workspace',overlap:'queue',catchUp:'none',
    target:{kind:'new',mode:'agent'},ext:{variables:[{name:'note'}],approval:false,activityGate:false,webhook:true}} as never);
  return {id:made.id,hook:await s.invoke('automations.webhook.rotate',{id:made.id}) as unknown as Hook};
};

// Spec: MUS-SPEC-14-1316A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1316a)
test('the log appends each idempotency key once, processes it at most once, never re-runs a crashed one, and stays bounded',()=>{
  let now=1_000_000;
  const db=new DatabaseSync(':memory:');
  const log=new InboundEventLog(db,()=>now,{retentionMs:DAY,maxRows:5});
  const first=log.append({source:'webhook',key:'a1:evt-1',target:'a1',payload:{variables:{note:'x'}}});
  assert.equal(first.duplicate,false);assert.equal(first.event.state,'pending');
  const again=log.append({source:'webhook',key:'a1:evt-1',target:'a1',payload:{variables:{note:'y'}}});
  assert.equal(again.duplicate,true,'the same key is a duplicate while pending');
  assert.deepEqual(again.event.payload,{variables:{note:'x'}},'the first delivery is kept');
  assert.equal(log.pending('webhook').length,1);
  assert.equal(log.claim(first.event.seq),true);
  assert.equal(log.claim(first.event.seq),false,'claimed once');
  log.finish(first.event.seq,'done','started');
  assert.equal(log.append({source:'webhook',key:'a1:evt-1',target:'a1'}).duplicate,true,'and after it ran');
  // A consumer that refused before acting releases the key, so the sender's retry is accepted again.
  const held=log.append({source:'webhook',key:'a1:evt-2',target:'a1'});
  log.claim(held.event.seq);log.finish(held.event.seq,'released','skipped');
  assert.equal(log.append({source:'webhook',key:'a1:evt-2',target:'a1'}).duplicate,false,'a released key is accepted again');
  // A crash while processing: never run again.
  const crashed=log.append({source:'repo',key:'a2:push:main:abc',target:'a2'});log.claim(crashed.event.seq);
  assert.equal(new InboundEventLog(db,()=>now).recover(),1);
  assert.equal(log.get('repo','a2:push:main:abc')?.state,'interrupted');
  assert.equal(log.pending('repo').length,0);
  assert.equal(log.append({source:'repo',key:'a2:push:main:abc',target:'a2'}).duplicate,true);
  // Bounded: rows past the window go, and the table never holds more than maxRows.
  now+=DAY+1;
  for(let i=0;i<8;i++){const e=log.append({source:'approval',key:`card-${i}`,target:'c'}).event;log.claim(e.seq);log.finish(e.seq,'done');}
  log.prune();
  assert.equal(log.count(),5,'bounded to maxRows, oldest settled rows first');
  assert.equal(log.get('approval','card-7')?.state,'done','the newest are kept');
  // Accepted events that are still pending are never dropped by the cap.
  const waiting=log.append({source:'webhook',key:'a1:evt-3',target:'a1'}).event;
  for(let i=8;i<14;i++){const e=log.append({source:'approval',key:`card-${i}`,target:'c'}).event;log.claim(e.seq);log.finish(e.seq,'done');}
  assert.equal(log.get('webhook','a1:evt-3')?.seq,waiting.seq);
  assert.equal(log.get('webhook','a1:evt-1'),undefined,'past the retention window');
});

// Spec: MUS-SPEC-14-1316B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1316b)
test('a webhook event delivered twice with the same idempotency key runs once, also across a restart',async t=>{
  const b=await bench(t);let s=b.open();
  const r=await webhookRoutine(s);
  const first=await post(r.hook,{note:'ticket-9'},{'idempotency-key':'delivery-9'});
  assert.equal(first.status,'started');
  // The sender retries: new timestamp, new signature, same delivery.
  const retry=await post(r.hook,{note:'ticket-9'},{'idempotency-key':'delivery-9'},Date.now()+1000);
  assert.equal(retry.status,'duplicate');
  await until(async()=>(await runs(s,r.id)).every(x=>x.status==='completed'),'the run to finish');
  await b.close();s=b.open();
  const hook=await s.invoke('automations.webhook.rotate',{id:r.id}) as unknown as Hook;
  assert.equal((await post(hook,{note:'ticket-9'},{'idempotency-key':'delivery-9'},Date.now()+2000)).status,'duplicate','the key is remembered after a restart');
  await settle();
  assert.equal((await runs(s,r.id)).length,1,'one run');
  assert.equal(b.calls.length,1,'one model turn');
  // A delivery with a new key runs.
  assert.equal((await post(hook,{note:'ticket-10'},{'idempotency-key':'delivery-10'},Date.now()+3000)).status,'started');
});

// Spec: MUS-SPEC-14-1316C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1316c)
test('an event accepted while its consumer was asleep is replayed after the next start, once, and a crashed one is not re-run',async t=>{
  const b=await bench(t);let s=b.open();
  const r=await webhookRoutine(s);
  await s.power({state:'suspend'});
  const held=await post(r.hook,{note:'while-asleep'},{'idempotency-key':'sleepy-1'});
  assert.equal(held.status,'queued','accepted and kept, not run');
  await settle();
  assert.equal(b.calls.length,0);
  // Muster quits before it wakes. An event that a crash left half-handled is in the log too.
  await b.close();
  const db=new DatabaseSync(join(b.dataDir,'muster-agent.sqlite'));
  ensureInboundTables(db);
  db.prepare(`INSERT INTO inbound_events (source, key, target, payload, received_at, state) VALUES ('webhook', ?, ?, ?, ?, 'processing')`).run(`${r.id}:half-done`,r.id,JSON.stringify({variables:{note:'half-done'}}),Date.now());
  db.close();
  s=b.open();
  await until(()=>b.calls.length===1,'the held event to run after the start');
  assert.match(b.calls[0]!.prompt,/while-asleep/);
  await until(async()=>(await runs(s,r.id)).every(x=>x.status==='completed'),'the run to finish');
  await b.close();s=b.open();await settle();
  assert.equal(b.calls.length,1,'replayed once; the half-handled event was never run');
  assert.equal((await runs(s,r.id)).length,1);
});

// Spec: MUS-SPEC-14-1316D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1316d)
test('a pull request opened while Muster was closed starts one run after the start, and a second start does not repeat it',async t=>{
  const b=await bench(t);
  const dir=realpathSync(await mkdtemp(join(tmpdir(),'muster-1316-repo-')));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:5}));
  const git=(args:string[])=>new Promise<void>((resolve,reject)=>execFile('git',args,{cwd:dir,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}},error=>error?reject(error):resolve()));
  await git(['init','-q','-b','main']);await git(['config','gc.auto','0']);await git(['remote','add','origin','https://github.com/acme/widgets.git']);await writeFile(join(dir,'a.txt'),'a\n');
  let pulls:unknown[]=[],reads=0;
  setGitHubTransport(async(_cwd,request:GitHubRequest)=>{
    if(/^repos\/acme\/widgets$/.test(request.path))return ok({full_name:'acme/widgets',html_url:'u',default_branch:'main',permissions:{push:true}});
    if(/\/pulls\?state=open/.test(request.path)){reads++;return ok(pulls);}
    if(/\/branches\/main$/.test(request.path))return ok({commit:{sha:'m1'}});
    return {status:404,headers:{},body:{message:'Not Found'}};
  });
  let s=b.open();
  const folder=await s.invoke('folder.add',{path:dir});
  const automation=await s.invoke('automations.create',{name:'Review new PRs',prompt:'Review the new pull request.',target:{kind:'new',folderId:folder.id,mode:'agent'},
    schedule:{kind:'repo',folderId:folder.id,events:['pr-opened']},timezone:'UTC',permissionMode:'workspace',overlap:'skip',catchUp:'none'} as never);
  await until(()=>reads>=2,'the baseline poll');
  assert.equal((await runs(s,automation.id)).length,0,'the first poll starts nothing');
  await b.close();
  // While Muster is closed, a pull request opens.
  pulls=[{number:7,title:'Fix login',head:{sha:'h7'}}];
  reads=0;s=b.open();
  const list=await until(async()=>{const x=await runs(s,automation.id);return x.some(y=>y.status==='completed')?x:false;},'the run for the PR opened during the downtime');
  assert.equal(list.length,1);
  assert.match(list[0]!.reason??'',/PR #7 “Fix login” was opened/);
  await b.close();reads=0;s=b.open();
  await until(()=>reads>=2,'polls after the second start');
  await settle();
  assert.equal((await runs(s,automation.id)).length,1,'not repeated');
});

// Spec: MUS-SPEC-14-1316E (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1316e)
test('an approval answer delivered twice from another surface is applied once; a conflicting second answer is refused',async t=>{
  const decisions:unknown[]=[];
  const b=await bench(t,async input=>{if(/ask:/.test(input.prompt))decisions.push(await input.onRequest('item/commandExecution/requestApproval',{command:'rm -f one.tmp'}));});
  const s=b.open();
  const chat=await s.invoke('chat.create',{});
  await s.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'workspace'});
  await s.invoke('chat.send',{id:chat.id,text:'Tidy. ask:one',requestId:randomUUID()});
  const card=await until(async()=>(await s.invoke('chat.timeline',{id:chat.id})).items.find(i=>i.kind==='approval'&&i.status==='pending'),'the card');
  await s.invoke('approval.respond',{id:card.id,approved:true});
  // The phone did not see the reply and sends the same answer again.
  await s.invoke('approval.respond',{id:card.id,approved:true});
  await assert.rejects(s.invoke('approval.respond',{id:card.id,approved:false}),/already answered|no longer pending/);
  await until(()=>decisions.length===1,'the answer');
  await settle();
  assert.deepEqual(decisions,[{decision:'accept'}],'applied once');
});
