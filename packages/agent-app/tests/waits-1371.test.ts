// #1371: a wake from background work the chat waited on is Muster's report, not the user's message: its transcript row
// carries origin 'muster-report' (so it renders as a note) and it never names the chat.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {deferred,idle,send,setup,timeline,until,chatOf} from './fixtures/delegation-harness.ts';

const waitSeams=async(value?:{batchMs?:number})=>{const mod=await import('../src/runtime/domains/waits.ts') as {setWaitSeamsForTests:(value?:{batchMs?:number})=>void};mod.setWaitSeamsForTests(value);};

// Spec: MUS-SPEC-14-1371A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1371a)
test('#1371 a wake is sent as Muster\'s report, queued or steered, and never names the chat',async t=>{
  await waitSeams({batchMs:40});t.after(()=>waitSeams());
  const hold=deferred(),steerHold=deferred();t.after(()=>{hold.resolve();steerHold.resolve();});
  const {service,fake}=await setup(t);
  // A chat nobody renamed: it still has the default name.
  const created=await service.invoke('chat.create',{folderId:(await service.invoke('app.snapshot',undefined)).folders[0]!.id});
  await service.invoke('chat.selectProvider',{id:created.id,providerId:'alpha',model:'alpha-1'});
  const chatId=created.id;
  fake.script=async input=>{
    if(/background work you were waiting on ended/.test(input.prompt)){await hold.promise;return 'The build passed.';}
    if(/Keep working/.test(input.prompt)){await steerHold.promise;return 'Docs done.';}
    return 'ok';
  };
  const before=(await chatOf(service,chatId))!;
  assert.equal(before.title,'New chat');
  await service.invoke('waits.register',{chatId,kind:'command',sourceId:'process:build-1',name:'npm run build',task:'npm run build'});
  await service.invoke('waits.settle',{chatId,sourceId:'process:build-1',state:'finished',text:'Background process "npm run build" exited (exit code 0) after your last turn ended.\n\nLast 40 lines of its output:\n```\nbuild ok\n```',wake:true,requestId:'process-exit-build-1'});
  await until(()=>fake.turns(chatId).length===1,'the wake turn');
  assert.equal((await chatOf(service,chatId))!.title,'New chat','the report gives no provisional name while its turn runs');
  const rows=(await timeline(service,chatId)).filter(item=>item.kind==='user');
  assert.equal(rows.length,1);
  assert.equal(rows[0]!.data?.origin,'muster-report','the wake row says it is Muster\'s report');
  assert.match(rows[0]!.text,/^Muster: background work you were waiting on ended\./);
  hold.resolve();
  await until(()=>idle(service,chatId),'wake turn done');
  const after=(await chatOf(service,chatId))!;
  assert.equal(after.title,'New chat','the report never names the chat');
  assert.equal(after.titleSource,'default','the chat can still be named by the user\'s first message');

  // The user's own message names it; a result that arrives while that turn runs is steered in, still as Muster's report.
  await send(service,chatId,'Keep working on the docs.');
  await until(()=>fake.turns(chatId).length===2,'user turn running');
  const named=(await chatOf(service,chatId))!.title;
  assert.notEqual(named,'New chat');
  assert.doesNotMatch(named,/background|muster/i);
  await service.invoke('waits.register',{chatId,kind:'command',sourceId:'process:test-1',name:'npm test',task:'npm test'});
  await service.invoke('waits.settle',{chatId,sourceId:'process:test-1',state:'failed',text:'Background process "npm test" exited (exit code 1).',wake:true,requestId:'process-exit-test-1'});
  await until(()=>fake.steers.some(steer=>steer.chatId===chatId),'the result is steered');
  await until(async()=>(await timeline(service,chatId)).filter(item=>item.kind==='user').length===3,'the steered row');
  const users=(await timeline(service,chatId)).filter(item=>item.kind==='user');
  assert.deepEqual(users.map(item=>item.data?.origin??'user'),['muster-report','user','muster-report']);
  steerHold.resolve();
  await until(()=>idle(service,chatId),'user turn done');
  assert.equal((await chatOf(service,chatId))!.title,named,'the user\'s message, not a report, names the chat');
});
