import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import type {ProviderInput} from '../src/runtime/provider.ts';
import {wave2,until} from './wave2-harness.ts';

async function team(t:TestContext) {
  const h=await wave2(t),projectId=h.project.id;
  const member=await h.member('Mina');
  const chatId=(await h.s.invoke('chat.create',{projectId,folderId:h.folder.id})).id;
  const scope={projectId,chatId,requestId:'proposal'};
  const send=()=>h.s.invoke('project.team.message',{...scope,memberIds:[member.id],text:'Compare freight rates.'});
  const revise=(version:number,text:string)=>h.s.invoke('project.team.brief',{...scope,action:'revise',version,changeId:'v'+version,text});
  const log=async(id:string)=>(await h.s.invoke('chat.timeline',{id})).items;
  return {...h,send,revise,log};
}

// Spec: MUS-SPEC-02-1156R (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1156r)
test('a temporary refusal recovers once on the same team run',async t=>{
  const h=await team(t),attempts:string[]=[];
  const done=Promise.withResolvers<void>();
  const original=h.provider.run;
  h.provider.run=async input=>{const result=await original(input);await done.promise;return result;};
  h.provider.steer=async(id,text)=>{
    attempts.push(id);
    if(attempts.length===2 && text.includes('Rail only'))return true;
    return {refused:'Input is opening.',retryable:true};
  };
  await h.send();
  try {
    await until(()=>h.calls.length===1,'live team member');
    const id=h.calls[0]!.chatId;
    assert.equal((await h.revise(0,'Rail only')).targets[0]?.status,'sent');
    assert.equal((await h.revise(1,'Ferries only')).targets[0]?.status,'missed');
    assert.deepEqual(attempts,Array(5).fill(id));
    const messages=(await h.log(id)).filter(item=>item.data?.steered);
    assert.equal(messages.length,1);
    assert.match(messages[0]!.text,/Rail only/);
    assert.equal((await h.s.invoke('app.snapshot',undefined)).chats.find(c=>c.id===id)?.queue?.length??0,0);
  } finally {done.resolve();}
});

// Spec: MUS-SPEC-02-1156T (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1156t)
test('a brief revised during recovery reaches only the continuation',async t=>{
  const h=await team(t),attempts:ProviderInput[]=[];
  let steers=0;
  h.provider.steer=async()=>{steers++;return false;};
  h.provider.run=async input=>{
    attempts.push(input);
    input.onTurnAccepted?.({threadId:'saved',turnId:'turn-'+attempts.length,dispatchState:'dispatched'});
    if(attempts.length>1)return {status:'completed',finalMessage:'Rates checked.',dispatchState:'dispatched'};
    input.onDelta('Checking rates.');
    input.onEvent('item/completed',{threadId:'saved',item:{id:'tool',type:'commandExecution',command:'echo checked',exitCode:0}});
    return {status:'failed',finalMessage:'',dispatchState:'dispatched',threadId:'saved',
      failure:{kind:'rpc-rejected',statusCode:503,retryAfterMs:1000},recovery:{kind:'failed',reason:'HTTP 503',retryable:false}};
  };
  await h.send();
  await until(async()=>attempts.length>0&&(await h.log(attempts[0]!.chat.id)).some(i=>i.data?.kind==='turn-retry'),'waiting for continuation');
  await h.revise(0,'Rail only');
  await h.revise(1,'Ferries only');
  await until(()=>attempts.length>=2,'same-thread continuation');
  assert.equal(steers,0);
  const [first,next]=attempts as [ProviderInput,ProviderInput];
  assert.equal(next.chat.providerThreadId,'saved');
  for(const field of ['id','providerId','providerBindingId','model','permissionMode'] as const)assert.equal(next.chat[field],first.chat[field]);
  assert.equal(next.prompt.split('Ferries only').length,2);
  assert.doesNotMatch(next.prompt,/Rail only|Compare freight rates/);
});
