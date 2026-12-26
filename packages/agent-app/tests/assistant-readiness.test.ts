import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import type {TestContext} from 'node:test';
import {wave2,until,type Wave2} from './wave2-harness.ts';
import {automationTiming} from '../src/runtime/domains/automations.ts';
import {signWebhook} from '../src/runtime/automations/webhook.ts';
import {AssistantInbox} from '../src/runtime/automations/assistant-inbox.ts';
import {createAgentService} from '../src/runtime/service.ts';

const memorySecrets=()=>{const m=new Map<string,string>();return {secureStorage:()=>true,set:(id:string,v:unknown)=>{m.set(id,String(v));},get:(id:string)=>m.get(id),clear:(id:string)=>{m.delete(id);}};};
const setup=async(t:TestContext)=>{
  automationTiming.webhookPort=0;const secrets=memorySecrets();automationTiming.secrets=()=>secrets as never;
  t.after(()=>{automationTiming.now=()=>Date.now();automationTiming.tickMs=30_000;automationTiming.firstTickMs=1_000;});
  return wave2(t);
};
const agent=async(h:Wave2,name:string)=>{
  const chat=await h.s.invoke('chat.create',{assistantName:name});
  const on=await h.s.invoke('automations.assistant.enable',{chatId:chat.id});
  return {chat,on};
};
const beat=async(on:{url:string|null;secret:string|null},fields:Record<string,unknown>)=>{
  const body=JSON.stringify({monitoring:'heartbeat',...fields}),ts=String(Math.floor(Date.now()/1000));
  return (await fetch(on.url!,{method:'POST',body,headers:{'x-muster-timestamp':ts,'x-muster-signature':signWebhook(on.secret!,ts,body)}})).status;
};
const connected=(on:never,account='team')=>beat(on,{source:'mattermost',account,state:'connected',queue_depth:0,last_success_at:new Date().toISOString()});
const inboxFor=(h:Wave2,name:string,on:{url:string|null;secret:string|null})=>new AssistantInbox({file:join(h.dataDir,name+'.sqlite'),url:on.url!,secret:on.secret!});
const gates=async(h:Wave2)=>(await h.s.invoke('automations.gate.list',{})).items;
const status=(h:Wave2,chatId:string)=>h.s.invoke('automations.assistant.status',{chatId});

// Spec: MUS-SPEC-14-1084A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1084a)
test('an agent is ready only with a fresh connection and reading its status starts no run',async t=>{
  const h=await setup(t),{chat,on}=await agent(h,'Mira');
  assert.equal((await status(h,(await h.s.invoke('chat.create',{assistantName:'Robin'})).id)).state,'needs-setup');
  let st=await status(h,chat.id);
  assert.equal(st.state,'needs-connection');assert.equal(st.canReceive,false);assert.match(st.nextStep,/connect/i);
  assert.equal(await connected(on as never),202);
  st=await status(h,chat.id);
  assert.equal(st.state,'working');assert.equal(st.canReceive,true);assert.equal(st.sources[0]?.label,'Mattermost');
  for(let i=0;i<5;i++)await status(h,chat.id);
  assert.equal((await h.s.invoke('automations.runs',{id:on.automationId})).length,0,'status reads never start a run');
  assert.equal(h.calls.length,0);
  automationTiming.now=()=>Date.now()+10*60_000;
  st=await status(h,chat.id);
  assert.equal(st.state,'attention');assert.equal(st.canReceive,false,'a stale connection is not online');
  automationTiming.now=()=>Date.now();
  await beat(on,{source:'mattermost',account:'team',state:'error'});
  st=await status(h,chat.id);
  assert.equal(st.state,'attention');assert.equal(st.canReceive,false);
  assert.doesNotMatch(JSON.stringify(st),/secret|token|password/i);
});

// Spec: MUS-SPEC-14-1084B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1084b)
test('pausing an agent stops wakes for waiting and new events, resume delivers once, and a restart stays paused',async t=>{
  const h=await setup(t),{chat,on}=await agent(h,'Mira');
  await connected(on as never);
  const inbox=inboxFor(h,'mira',on);t.after(()=>{try{inbox.close();}catch{/* closed */}});
  assert.equal(inbox.external('mattermost','team','p1','alice','Please check the invoice','ops'),1);
  assert.equal(await inbox.deliver(),1);
  const waiting=(await gates(h))[0]!;assert.ok(waiting);
  const paused=await h.s.invoke('automations.assistant.pause',{chatId:chat.id});
  assert.equal(paused.state,'paused');assert.equal(paused.canReceive,false);
  assert.equal((await gates(h)).length,0,'an approval waiting at pause time is closed');
  await assert.rejects(h.s.invoke('automations.gate.decide',{id:waiting.id,approve:true}),/already decided|paused/i);
  assert.equal(inbox.external('mattermost','team','p2','bob','Second request','ops'),1);
  assert.equal(await inbox.deliver(),0);
  assert.equal(inbox.pending(),1,'the event is kept, not sent and not lost');
  assert.deepEqual(inbox.deliveryState(),{sent:1,pending:1});
  assert.equal(h.calls.length,0);
  const resumed=await h.s.invoke('automations.assistant.resume',{chatId:chat.id});
  assert.notEqual(resumed.state,'paused');
  await until(async()=>{try{return await inbox.deliver()===1||undefined;}catch{return undefined;}},'the kept event to deliver after resume');
  assert.equal((await gates(h)).length,1);assert.equal(h.calls.length,0,'delivery waits for approval, as before');
  assert.equal(await inbox.deliver(),0);assert.equal((await gates(h)).length,1,'once only');
  await h.s.invoke('automations.assistant.pause',{chatId:chat.id});
  assert.equal(inbox.external('mattermost','team','p3','cy','Third request','ops'),1);
  automationTiming.tickMs=40;automationTiming.firstTickMs=20;
  await h.s.dispose();
  const again=createAgentService({dataDir:h.dataDir,provider:h.provider,onEvent:()=>{}});
  t.after(()=>again.dispose());
  await new Promise(r=>setTimeout(r,400));
  const st=await again.invoke('automations.assistant.status',{chatId:chat.id});
  assert.equal(st.state,'paused');assert.equal(h.calls.length,0,'a restart wakes nothing while paused');
  assert.equal((await again.invoke('automations.runs',{id:on.automationId})).filter(r=>r.status==='running').length,0);
  assert.equal(inbox.pending(),1,'input queued while paused survives the restart');
});

// Spec: MUS-SPEC-14-1084C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1084c)
test('two agents keep their own connections, a duplicate event wakes once and revoking one connection stops only that agent',async t=>{
  const h=await setup(t);
  const mira=await agent(h,'Mira'),robin=await agent(h,'Robin');
  await connected(mira.on as never);await connected(robin.on as never);
  const a=inboxFor(h,'a',mira.on),b=inboxFor(h,'b',robin.on);t.after(()=>{a.close();b.close();});
  assert.equal(a.external('mattermost','team','e1','alice','Invoice question','ops'),1);
  assert.equal(a.external('mattermost','team','e1','alice','Invoice question','ops'),0,'the inbox drops a duplicate');
  assert.equal(b.external('mattermost','team','e1','alice','Invoice question','ops'),1);
  assert.equal(await a.deliver(),1);assert.equal(await a.deliver(),0);assert.equal(await b.deliver(),1);
  assert.equal((await gates(h)).length,2,'one approval per agent');
  const revoked=await h.s.invoke('automations.assistant.connection',{chatId:mira.chat.id,source:'mattermost',account:'team',revoked:true});
  assert.equal(revoked.canReceive,false);assert.equal(revoked.sources[0]?.state,'revoked');
  assert.equal((await status(h,robin.chat.id)).canReceive,true,'the other agent is untouched');
  assert.equal(a.external('mattermost','team','e2','alice','After revoke','ops'),1);
  assert.equal(await a.deliver(),0);
  assert.deepEqual(a.deliveryState(),{sent:1,revoked:1},'a revoked event is dropped, not queued');
  assert.equal((await gates(h)).length,2);
  assert.equal(await beat(mira.on,{source:'mattermost',account:'team',state:'connected',last_success_at:new Date().toISOString()}),202);
  assert.equal((await status(h,mira.chat.id)).canReceive,false,'a heartbeat cannot undo a revoke');
  assert.equal(b.external('mattermost','team','e2','alice','After revoke','ops'),1);assert.equal(await b.deliver(),1);
  assert.equal((await h.s.invoke('automations.runs',{id:robin.on.automationId})).length,2,'the other agent still accepts work, behind its waiting approval');
  assert.equal((await h.s.invoke('automations.runs',{id:mira.on.automationId})).length,1,'the revoked event never became a run');
  await h.s.invoke('automations.assistant.connection',{chatId:mira.chat.id,source:'mattermost',account:'team',revoked:false});
  assert.equal((await status(h,mira.chat.id)).canReceive,false,'restoring needs a fresh heartbeat');
  await connected(mira.on as never);
  assert.equal((await status(h,mira.chat.id)).canReceive,true);
});
