/**
 * Item 4 (handoff 1222): wake routing, consent, the reversible watch list, bounded catch-up and agent teardown for personal agents.
 * Local fakes only: a scripted provider, an in-memory secret store and the real service on a scratch data directory.
 * These prove the rules hold in code; they are not proof against a real Gmail, WhatsApp or Mattermost account.
 */
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {test} from 'node:test';
import type {TestContext} from 'node:test';
import {wave2,until,type Wave2} from './wave2-harness.ts';
import {automationTiming} from '../src/runtime/domains/automations.ts';
import {signWebhook} from '../src/runtime/automations/webhook.ts';
import {AssistantInbox} from '../src/runtime/automations/assistant-inbox.ts';

const memorySecrets=()=>{const m=new Map<string,string>();return {secureStorage:()=>true,set:(id:string,v:unknown)=>{m.set(id,String(v));},get:(id:string)=>m.get(id),clear:(id:string)=>{m.delete(id);}};};
const setup=async(t:TestContext)=>{
  automationTiming.webhookPort=0;const secrets=memorySecrets();automationTiming.secrets=()=>secrets as never;
  t.after(()=>{automationTiming.now=()=>Date.now();automationTiming.tickMs=30_000;automationTiming.firstTickMs=1_000;});
  return wave2(t);
};
type Hook={url:string|null;secret:string|null;automationId:string};
const agent=async(h:Wave2,name:string)=>{
  const chat=await h.s.invoke('chat.create',{assistantName:name});
  const on=await h.s.invoke('automations.assistant.enable',{chatId:chat.id}) as Hook;
  return {chat,on};
};
const signedPost=async(url:string,secret:string,body:string)=>{
  const ts=String(Math.floor(Date.now()/1000));
  return fetch(url,{method:'POST',body,headers:{'content-type':'application/json','x-muster-timestamp':ts,'x-muster-signature':signWebhook(secret,ts,body)}});
};
const beat=async(on:Hook,fields:Record<string,unknown>)=>(await signedPost(on.url!,on.secret!,JSON.stringify({monitoring:'heartbeat',...fields}))).status;
const connect=(on:Hook,source='gmail',account='work')=>beat(on,{source,account,state:'connected',queue_depth:0,last_success_at:new Date().toISOString()});
const inboxFor=(h:Wave2,name:string,on:Hook)=>new AssistantInbox({file:join(h.dataDir,name+'.sqlite'),url:on.url!,secret:on.secret!});
/** The listener refuses an identical signed request inside one second (replay), so a held event retried at once would be ambiguous. Wait for the next second like a real poll does. */
const paced=(inbox:AssistantInbox)=>{let last=0;return async()=>{if(Math.floor(Date.now()/1000)===last)await new Promise(r=>setTimeout(r,1010-Date.now()%1000));last=Math.floor(Date.now()/1000);return inbox.deliver();};};
const gates=async(h:Wave2)=>(await h.s.invoke('automations.gate.list',{})).items as Array<{id:string;automationId:string}>;
const status=(h:Wave2,chatId:string)=>h.s.invoke('automations.assistant.status',{chatId});
const mail=(id:string,from='boss@example.test')=>({id,snippet:'Please check invoice '+id,payload:{headers:[{name:'From',value:from}]}});

// Spec: MUS-SPEC-14-1228A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1228a)
test('an event for one agent never starts or queues work for another agent, a project chat or an ordinary routine',async t=>{
  const h=await setup(t);
  const mira=await agent(h,'Mira'),robin=await agent(h,'Robin');
  await connect(mira.on);await connect(robin.on);
  const project=await h.s.invoke('chat.create',{});
  const routine=await h.s.invoke('automations.create',{name:'Project routine',prompt:'Summarize {{source}} {{excerpt}}',timezone:'UTC',schedule:{kind:'once',at:'2099-01-01T00:00'},
    permissionMode:'workspace',overlap:'queue',catchUp:'none',target:{kind:'chat',chatId:project.id},
    ext:{variables:[{name:'source'},{name:'excerpt'}],approval:true,activityGate:false,webhook:true}} as never);
  const hook=await h.s.invoke('automations.webhook.rotate',{id:routine.id}) as Hook;
  const inbox=inboxFor(h,'mira',mira.on);t.after(()=>inbox.close());
  assert.equal(inbox.gmail(mail('m1'),['*'],'work'),1);
  assert.equal(await inbox.deliver(),1);
  const waiting=await gates(h);
  assert.deepEqual(waiting.map(g=>g.automationId),[mira.on.automationId],'the one waiting approval belongs to Mira’s own inbox routine');
  assert.equal((await h.s.invoke('automations.runs',{id:robin.on.automationId})).length,0,'another agent gets nothing');
  assert.equal((await h.s.invoke('automations.runs',{id:routine.id})).length,0,'an ordinary routine on a project chat gets nothing');
  assert.equal(h.calls.length,0,'no turn started anywhere before the approval');
  // The signature is per agent: Mira's secret does nothing on Robin's hook.
  const wrong=await signedPost(robin.on.url!,mira.on.secret!,JSON.stringify({event_id:'gmail:["work","x"]',source:'gmail',account:'work',sender:'a@b.test',excerpt:'hi'}));
  assert.equal(wrong.status,401);
  // An event body cannot choose its destination.
  const steer=await signedPost(mira.on.url!,mira.on.secret!,JSON.stringify({event_id:'gmail:["work","m2"]',source:'gmail',account:'work',sender:'a@b.test',excerpt:'hi',chatId:robin.chat.id,target:robin.chat.id}));
  assert.equal(steer.status,202);
  assert.equal((await h.s.invoke('automations.runs',{id:mira.on.automationId})).length,2,'both events became Mira’s own runs (one waiting, one queued behind it)');
  assert.deepEqual((await gates(h)).map(g=>g.automationId),[mira.on.automationId]);
  // An inbox-shaped event cannot be posted into an ordinary routine, even with that routine's own valid signature.
  const forged=await signedPost(hook.url!,hook.secret!,JSON.stringify({event_id:'gmail:["work","m3"]',source:'gmail',account:'work',excerpt:'hi'}));
  assert.equal(forged.status,422);
  assert.equal((await h.s.invoke('automations.runs',{id:routine.id})).length,0);
  assert.equal((await h.s.invoke('automations.runs',{id:robin.on.automationId})).length,0);
});

// Spec: MUS-SPEC-14-1228B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1228b)
test('an agent only wakes for accounts it was given: nothing connected, disconnected or revoked-and-restored is woken until its watcher reports in',async t=>{
  const h=await setup(t);
  const mira=await agent(h,'Mira'),robin=await agent(h,'Robin');
  const a=inboxFor(h,'a',mira.on),b=inboxFor(h,'b',robin.on);t.after(()=>{a.close();b.close();});
  const da=paced(a),db=paced(b);
  // Consent: nothing was connected yet, so the event is held (kept for later), never woken and never dropped.
  assert.equal(a.gmail(mail('m1'),['*'],'work'),1);
  assert.equal(await da(),0);
  assert.equal(a.pending(),1,'held, not lost');
  assert.equal((await gates(h)).length,0);
  assert.equal((await h.s.invoke('automations.runs',{id:mira.on.automationId})).length,0);
  // Account binding: Robin's account is not Mira's. A heartbeat for Robin's own account does not open Mira's door.
  await connect(robin.on,'gmail','home');
  assert.equal(a.gmail(mail('m2'),['*'],'home'),1);
  assert.equal(await da(),0,'Mira never connected "home"');
  assert.equal(b.gmail(mail('m2'),['*'],'home'),1);
  assert.equal(await db(),1,'Robin did');
  assert.deepEqual((await gates(h)).map(g=>g.automationId),[robin.on.automationId]);
  // Connecting makes the held event deliverable, once.
  assert.equal(await connect(mira.on,'gmail','work'),202);
  assert.equal(await da(),1);
  assert.equal(await da(),0);
  assert.equal((await gates(h)).filter(g=>g.automationId===mira.on.automationId).length,1);
  // Disconnect: a watcher that says it lost the account stops delivery at once; its events wait.
  assert.equal(await beat(mira.on,{source:'gmail',account:'work',state:'disconnected',queue_depth:0}),202);
  assert.equal(a.gmail(mail('m3'),['*'],'work'),1);
  assert.equal(await da(),0);
  assert.equal(a.pending(),2,'m3 and Mira’s still-unconnected "home" event both wait');
  assert.equal((await status(h,mira.chat.id)).canReceive,false);
  await connect(mira.on,'gmail','work');
  assert.equal(await da()+await da(),1,'reconnecting resumes delivery, and the held "home" event does not block it');
  // Clear what is waiting so the bounded queue (one approval, one queued) has room again.
  for(let i=0;i<4;i++)for(const g of await gates(h))if(g.automationId===mira.on.automationId)await h.s.invoke('automations.gate.decide',{id:g.id,approve:false});
  // Revoke stops it for good; restoring the connection does not wake anything until the watcher reports in again.
  await h.s.invoke('automations.assistant.connection',{chatId:mira.chat.id,source:'gmail',account:'work',revoked:true});
  assert.equal(a.gmail(mail('m4'),['*'],'work'),1);
  assert.equal(await da(),0);
  assert.equal(a.deliveryState().revoked,1,'a revoked event is dropped');
  await h.s.invoke('automations.assistant.connection',{chatId:mira.chat.id,source:'gmail',account:'work',revoked:false});
  assert.equal(a.gmail(mail('m5'),['*'],'work'),1);
  assert.equal(await da()+await da(),0,'restored but not yet reconnected: m5 and the "home" event both wait');
  assert.equal(a.pending(),2);
  await connect(mira.on,'gmail','work');
  assert.equal(await da()+await da(),1,'once the watcher reports in again m5 goes; "home" still waits');
  assert.equal(a.pending(),1);
});

// Spec: MUS-SPEC-14-1228C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1228c)
test('pause really stops wakes and resume gives a bounded catch-up: one approval waiting, one queued, the rest kept, never a flood',async t=>{
  const h=await setup(t),{chat,on}=await agent(h,'Mira');
  await connect(on);
  const inbox=inboxFor(h,'mira',on);t.after(()=>inbox.close());
  const deliver=paced(inbox);
  await h.s.invoke('automations.assistant.pause',{chatId:chat.id});
  for(let i=0;i<60;i++)assert.equal(inbox.gmail(mail('p'+i),['*'],'work'),1);
  assert.equal(await deliver(),0,'paused: nothing is delivered');
  assert.equal(inbox.pending(),60);
  assert.equal((await h.s.invoke('automations.runs',{id:on.automationId})).length,0);
  assert.equal((await h.s.invoke('automations.assistant.status',{chatId:chat.id})).canReceive,false);
  await h.s.invoke('automations.assistant.resume',{chatId:chat.id});
  let delivered=0;
  for(let i=0;i<80;i++){const n=await deliver().catch(()=>0);delivered+=n;if(!n)break;}
  assert.equal(delivered,2,'one waits for approval and one queues behind it');
  assert.equal((await gates(h)).length,1);
  const active=async()=>(await h.s.invoke('automations.runs',{id:on.automationId}) as Array<{status:string}>).filter(r=>['awaiting','queued','running'].includes(r.status)).length;
  assert.equal(await active(),2);
  assert.equal(inbox.pending(),58,'the rest is kept in the watcher, neither dropped nor turned into more work');
  assert.equal(h.calls.length,0,'no turn started without approval');
  // Deciding one promotes the queued run to the next approval; the watcher then makes room for exactly one more.
  await h.s.invoke('automations.gate.decide',{id:(await gates(h))[0]!.id,approve:false});
  assert.equal((await gates(h)).length,1);
  assert.equal(await deliver(),1);
  assert.equal(inbox.pending(),57);
  // Pausing again closes everything that was waiting and stops delivery at once.
  await h.s.invoke('automations.assistant.pause',{chatId:chat.id});
  assert.equal((await gates(h)).length,0);
  assert.equal(await deliver(),0);
  assert.equal(h.calls.length,0);
});

// Spec: MUS-SPEC-14-1228D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1228d)
test('deleting an agent removes its inbox routine, secret, connection records and browser profile, and its old hook wakes nothing',async t=>{
  const h=await setup(t);
  const cleared:string[]=[];
  const {registerAgentBrowserHost}=await import('../src/runtime/agent-browser-registry.ts');
  registerAgentBrowserHost({clearProfile:async id=>{cleared.push(id);}});
  t.after(()=>registerAgentBrowserHost(undefined));
  const mira=await agent(h,'Mira'),robin=await agent(h,'Robin');
  await connect(mira.on);await connect(robin.on);
  const ordinary=await h.s.invoke('chat.create',{});
  const url=mira.on.url!,secret=mira.on.secret!;
  await h.s.invoke('chat.delete',{id:ordinary.id});
  assert.deepEqual(cleared,[],'an ordinary chat has no agent profile to remove');
  await h.s.invoke('chat.delete',{id:mira.chat.id});
  assert.deepEqual(cleared,['assistant-'+mira.chat.id]);
  const autos=(await h.s.invoke('automations.list',undefined)) as Array<{id:string}>;
  assert.ok(!autos.some(a=>a.id===mira.on.automationId),'the inbox routine is gone');
  assert.ok(autos.some(a=>a.id===robin.on.automationId),'the other agent keeps its routine');
  const res=await signedPost(url,secret,JSON.stringify({event_id:'gmail:["work","z"]',source:'gmail',account:'work',sender:'a@b.test',excerpt:'hi'})).catch(()=>null);
  assert.ok(!res||res.status>=400,'the old hook is not accepted any more');
  assert.equal((await gates(h)).length,0);
  assert.equal(h.calls.length,0);
  assert.equal((await status(h,robin.chat.id)).canReceive,true);
  await until(async()=>true,'settle');
});
