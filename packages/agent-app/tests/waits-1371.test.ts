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
  assert.match(rows[0]!.text,/Nothing else is running for you\.$/,'the stored row keeps the full text sent to the agent');
  assert.match(fake.turns(chatId)[0]!.prompt,/Nothing else is running for you\./,'the agent is told nothing else runs');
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

// Spec: MUS-SPEC-14-1371D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1371d)
test('#1371 the rendered note drops every line meant for the agent, and keeps what ended, its exit code and its output',async()=>{
  const {musterReport}=await import('../src/shared/domains/waits-protocol.ts');
  const {processContinuationText}=await import('../src/runtime/process-continuations.ts');
  const exit=processContinuationText({chatId:'c',processId:'p',label:'npm test',status:'exited',exitCode:1,signal:null,owner:'agent',output:'FAIL a.test\nNothing else is running for you.\n'} as any);
  assert.match(exit,/Continue the task from here: check the result/,'the agent is still told to carry on');
  const head='Muster: background work you were waiting on ended. This is its report, not a message from the user.';
  const one=musterReport(`${head}\n\n${exit}\n\nNothing else is running for you.`);
  assert.equal(one.title,'Background work ended');
  assert.equal(one.body,'Background process "npm test" exited (exit code 1) after your last turn ended.\n\nLast 40 lines of its output:\n```\nFAIL a.test\nNothing else is running for you.\n```','the output block is shown as printed, even a line that reads like an instruction');
  // Several waits, with what the chat still waits on.
  const many=musterReport('Muster: 2 things you were waiting on ended or need an answer. These are their reports, not a message from the user.\n\nBackground command "build" finished.\n\nPull request #7 "Fix it" (+1 −2): its checks failed. Read the failing checks before you fix them.\n\nStill waiting on: npm run dev (command), #8 (pr-watch). Muster wakes you again when they end.');
  assert.equal(many.title,'2 background results');
  assert.equal(many.body,'Background command "build" finished.\n\nPull request #7 "Fix it" (+1 −2): its checks failed.');
  // A sub-agent's approval and question.
  const approval=musterReport('Muster: background work you are waiting on needs an answer. This is a report, not a message from the user.\n\nSub-agent "Deploy" (chat-1) waits for the user\'s approval: run deploy.sh. Only the user can approve it, from their Inbox or this chat; you cannot approve it for them. Carry on with other work, or tell the user what it needs.\n\nSub-agent "Docs" (chat-2) asks: which tone?. It waits until the user answers in their Inbox or this chat. If you know the answer, tell the user; once it continues you can reach it with message_task.\n\nNothing else is running for you.');
  assert.equal(approval.title,'Background work needs an answer');
  assert.equal(approval.body,'Sub-agent "Deploy" (chat-1) waits for the user\'s approval: run deploy.sh.\n\nSub-agent "Docs" (chat-2) asks: which tone?. It waits until the user answers in their Inbox or this chat.');
  // A command lost to a restart, and a delegated chat's follow-up hint.
  assert.equal(musterReport('Muster: background work you were waiting on ended. This is its report, not a message from the user.\n\nBackground command "dev" stopped when Muster restarted; it was not started again. Start it again if it is still needed.\n\nNothing else is running for you.').body,'Background command "dev" stopped when Muster restarted; it was not started again.');
  assert.equal(musterReport('Muster: a chat you delegated finished. This is its report, not a message from the user.\n\nTask "Docs" finished.\nIts report is long: use read_task with id chat-2 to read it.\n\nUse read_task or message_task with id chat-2 to follow up.').body,'Task "Docs" finished.');
});
