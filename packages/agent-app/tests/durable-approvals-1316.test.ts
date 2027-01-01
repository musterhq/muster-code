/**
 * #1316: an approval a chat or agent (or a delegated sub-agent) was waiting on is a durable record: its timeline row keeps the
 * chat, the request, when it was raised and when it lapses, and its state. It survives a quit or a crash, is answerable again
 * after the start, and the answer reaches the agent as the continuation of its chat. A card that lapses is expired, the agent is
 * told so with the next message, and nothing is approved or asked again by itself.
 * Local fakes only: a scripted provider and the real service on a scratch data directory, closed (or abandoned, for a crash)
 * and opened again on the same directory. No model or provider CLI is ever called.
 */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createAgentService} from '../src/runtime/service.ts';
import {AgentStore} from '../src/runtime/store.ts';
import {ATTENTION_WINDOW_MS} from '../src/shared/attention-expiry.ts';
import type {ProviderAdapter,ProviderInput} from '../src/runtime/provider.ts';

type Service=ReturnType<typeof createAgentService>;
type Item=Record<string,any>;
const MIN=60_000;

async function until<T>(check:()=>T|Promise<T>,label:string):Promise<Exclude<NonNullable<T>,false>>{
  for(let i=0;i<2000;i++){const v=await check();if(v)return v as Exclude<NonNullable<T>,false>;await new Promise(r=>setTimeout(r,3));}
  assert.fail(`${label} not reached`);
}
const settle=()=>new Promise(r=>setTimeout(r,60));

/**
 * One data directory that outlives several service instances: `open()` is a launch, `close()` a graceful quit and `crash()`
 * drops the instance without disposing it (kill -9: nothing is settled). The provider asks to run `rm -f <name>` the first time
 * it sees a prompt naming `ask:<name>`, and waits on the answer.
 */
async function bench(t:TestContext){
  const dataDir=await mkdtemp(join(tmpdir(),'muster-1316-'));
  const calls:ProviderInput[]=[],decisions:unknown[]=[],asked=new Set<string>();
  const provider:ProviderAdapter={
    info:()=>[{id:'scripted',name:'Scripted',available:true,identityMasked:'configured',models:[{id:'scripted-model',name:'Scripted model'}]}],
    stop:async()=>true,dispose(){},
    async run(input){
      calls.push(input);
      input.onTurnAccepted?.({threadId:`thr-${input.chat.id}`,turnId:`turn-${calls.length}`,dispatchState:'dispatched'});
      const name=/ask:([a-z]+)/.exec(input.prompt)?.[1];
      if(name&&!asked.has(name)){asked.add(name);decisions.push(await input.onRequest('item/commandExecution/requestApproval',{command:`rm -f ${name}.tmp`,threadId:`thr-${input.chat.id}`,turnId:`turn-${calls.length}`}));}
      return {status:'completed',finalMessage:'Done.',dispatchState:'dispatched'};
    },
  };
  const live:Service[]=[];
  let current:Service|undefined;
  const open=()=>{current=createAgentService({dataDir,provider,onEvent(){}});live.push(current);return current;};
  const close=async()=>{const s=current;current=undefined;await s?.dispose();};
  const crash=()=>{current=undefined;};
  t.after(async()=>{await close();await rm(dataDir,{recursive:true,force:true,maxRetries:5});});
  return {dataDir,calls,decisions,open,close,crash};
}
const items=async(s:Service,chatId:string)=>(await s.invoke('chat.timeline',{id:chatId})).items as unknown as Item[];
const cards=async(s:Service,chatId:string)=>(await items(s,chatId)).filter(i=>i.kind==='approval');
const live=async(s:Service)=>(await s.invoke('app.snapshot',undefined) as unknown as {attention:{totalRequests:number}}).attention.totalRequests;
async function askingChat(s:Service,name:string){
  const chat=await s.invoke('chat.create',{});
  await s.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'workspace'});
  await s.invoke('chat.send',{id:chat.id,text:`Tidy up. ask:${name}`,requestId:randomUUID()});
  const card=await until(async()=>(await cards(s,chat.id)).find(i=>i.status==='pending'),'the approval card');
  return {chatId:chat.id,card};
}
const idle=(s:Service,chatId:string)=>until(async()=>{const c=(await s.invoke('app.snapshot',undefined)).chats.find(x=>x.id===chatId);return c&&c.status!=='running'&&c.status!=='stopping';},'the chat to settle');

// Spec: MUS-SPEC-05-1316A (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1316a)
test('a chat approval pending at a quit is the same live card after the start, and approving it continues the chat once',async t=>{
  const b=await bench(t);let s=b.open();
  const {chatId,card}=await askingChat(s,'scratch');
  assert.equal(card.data.method,'item/commandExecution/requestApproval','the record keeps the request');
  assert.equal(card.data.turnId,'turn-1','and the run it came from');
  assert.ok(Date.parse(card.data.expiresAt)>Date.now(),'and when it lapses');
  await b.close();
  s=b.open();
  const restored=(await cards(s,chatId)).find(i=>i.id===card.id);
  assert.equal(restored?.status,'pending','raised again, not unavailable');
  assert.equal(restored?.data.expiresAt,card.data.expiresAt,'on its stored deadline');
  assert.equal(await live(s),1,'a live request for the chat card, the Inbox and notifications');
  assert.equal(b.calls.length,1,'nothing ran while it waited');
  await s.invoke('approval.respond',{id:card.id,approved:true});
  await until(()=>b.calls.length===2,'the chat to continue');
  assert.match(b.calls[1]!.prompt,/approved/i);
  assert.match(b.calls[1]!.prompt,/rm -f scratch\.tmp/);
  await idle(s,chatId);
  assert.deepEqual((await cards(s,chatId)).map(i=>i.status),['approved'],'one card, answered; no second card');
  assert.equal(await live(s),0);
  // The same answer again (a surface retrying) is applied once; a different one is refused.
  await s.invoke('approval.respond',{id:card.id,approved:true});
  await assert.rejects(s.invoke('approval.respond',{id:card.id,approved:false}),/already answered/);
  await b.close();s=b.open();await settle();
  assert.equal(b.calls.length,2,'a second start continues nothing again');
  assert.deepEqual((await cards(s,chatId)).map(i=>i.status),['approved']);
});

// Spec: MUS-SPEC-05-1316B (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1316b)
test('after a crash mid-approval the card is restored, and denying it tells the agent it was declined',async t=>{
  const b=await bench(t);let s=b.open();
  const {chatId,card}=await askingChat(s,'build');
  b.crash();
  s=b.open();
  assert.equal((await cards(s,chatId)).find(i=>i.id===card.id)?.status,'pending');
  assert.equal(await live(s),1);
  await s.invoke('approval.respond',{id:card.id,approved:false});
  await until(()=>b.calls.length===2,'the agent to hear the answer');
  assert.match(b.calls[1]!.prompt,/declined/i);
  assert.match(b.calls[1]!.prompt,/rm -f build\.tmp/);
  assert.deepEqual((await cards(s,chatId)).map(i=>i.status),['declined']);
  assert.ok((await items(s,chatId)).some(i=>i.kind==='notice'&&i.data?.reason==='approval-answer'),'the unconfirmed attempt was the one waiting on this card, and the chat says it continued');
  assert.equal(b.decisions.length,0,'the crashed provider request was never answered as approved');
});

// Spec: MUS-SPEC-05-1316C (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1316c)
test('a restored card lapses as expired, nothing is approved or re-asked, and the agent is told with the next message',async t=>{
  const b=await bench(t);let s=b.open();
  const first=await askingChat(s,'alpha');
  await b.close();
  const realNow=Date.now;
  s=b.open();
  assert.equal((await cards(s,first.chatId))[0]?.status,'pending');
  // The card lapses after the start.
  Date.now=()=>realNow()+ATTENTION_WINDOW_MS+MIN;
  try{
    assert.deepEqual(await s.invoke('attention.sweep',{}),{expired:1});
    await assert.rejects(s.invoke('approval.respond',{id:first.card.id,approved:true}),/no longer pending|timed out/);
  }finally{Date.now=realNow;}
  assert.deepEqual((await cards(s,first.chatId)).map(i=>i.status),['expired']);
  await settle();
  assert.equal(b.calls.length,1,'no turn was started by the expiry');
  assert.equal(await live(s),0);
  await s.invoke('chat.send',{id:first.chatId,text:'What happened?',requestId:randomUUID()});
  await until(()=>b.calls.length===2,'the next message');
  assert.match(b.calls[1]!.prompt,/expired/i);
  assert.match(b.calls[1]!.prompt,/rm -f alpha\.tmp/);
  assert.match(b.calls[1]!.prompt,/not approved/i);
  await idle(s,first.chatId);
  await s.invoke('chat.send',{id:first.chatId,text:'And now?',requestId:randomUUID()});
  await until(()=>b.calls.length===3,'the message after');
  assert.doesNotMatch(b.calls[2]!.prompt,/rm -f alpha\.tmp/,'told once');
  // A card that lapsed while Muster was closed comes back expired at the start, and is told the same way.
  const second=await askingChat(s,'beta');
  await b.close();
  Date.now=()=>realNow()+ATTENTION_WINDOW_MS+MIN;
  try{
    s=b.open();
    assert.deepEqual((await cards(s,second.chatId)).map(i=>i.status),['expired']);
    await settle();
    assert.equal(b.calls.length,4,'no turn at the start');
    await s.invoke('chat.send',{id:second.chatId,text:'Status?',requestId:randomUUID()});
    await until(()=>b.calls.length===5,'the next message in the second chat');
  }finally{Date.now=realNow;}
  assert.match(b.calls[4]!.prompt,/rm -f beta\.tmp/);
  assert.match(b.calls[4]!.prompt,/expired/i);
});

// Spec: MUS-SPEC-05-1316D (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1316d)
test('a sub-agent card mirrored into its parent survives a restart and is answered from the parent copy',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'muster-1316-sub-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true,maxRetries:5}));
  const store=new AgentStore(dataDir);
  const parent=store.createChat({model:'scripted-model',mode:'agent'}),child=store.createChat({model:'scripted-model',mode:'agent'});
  for(const c of [parent,child])store.updateChat(c.id,{providerId:'scripted'});
  const expiresAt=new Date(Date.now()+30*MIN).toISOString();
  const source=store.appendItem(child.id,'approval','rm -f child.tmp','pending',{method:'item/commandExecution/requestApproval',kind:'command',command:'rm -f child.tmp',expiresAt,background:true});
  const mirror=store.appendItem(parent.id,'approval','rm -f child.tmp','pending',{method:'item/commandExecution/requestApproval',kind:'command',command:'rm -f child.tmp',expiresAt,delegated:{chatId:child.id,itemId:source.id,title:'Helper'}});
  store.database().exec('CREATE TABLE IF NOT EXISTS delegated_attention (source_item_id TEXT NOT NULL, mirror_item_id TEXT NOT NULL PRIMARY KEY, chat_id TEXT NOT NULL)');
  store.database().prepare('INSERT INTO delegated_attention (source_item_id, mirror_item_id, chat_id) VALUES (?, ?, ?)').run(source.id,mirror.id,parent.id);
  store.close();
  const prompts:{chatId:string;prompt:string}[]=[];
  const provider:ProviderAdapter={info:()=>[{id:'scripted',name:'Scripted',available:true,identityMasked:'configured',models:[{id:'scripted-model',name:'Scripted model'}]}],stop:async()=>true,dispose(){},
    async run(input){prompts.push({chatId:input.chat.id,prompt:input.prompt});return {status:'completed',finalMessage:'ok',dispatchState:'dispatched'};}};
  const s=createAgentService({dataDir,provider,onEvent(){}});t.after(()=>s.dispose());
  assert.equal((await cards(s,child.id))[0]?.status,'pending','the sub-agent card is live again');
  const copies=await cards(s,parent.id);
  assert.deepEqual(copies.map(i=>[i.id,i.status]),[[mirror.id,'pending']],'the parent keeps its one copy, pending');
  assert.equal(await live(s),1,'counted once');
  await s.invoke('approval.respond',{id:mirror.id,approved:true});
  await until(()=>prompts.length===1,'the sub-agent chat to continue');
  assert.equal(prompts[0]!.chatId,child.id,'the answer goes to the sub-agent that asked');
  assert.match(prompts[0]!.prompt,/approved/i);
  assert.equal((await cards(s,child.id))[0]?.status,'approved');
  assert.equal((await cards(s,parent.id))[0]?.status,'approved','the parent copy follows');
});
