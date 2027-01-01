// #1280: a chat keeps a wait list of the background work it waits on (sub-agents, commands, monitors, pull request
// watches), persisted across a restart.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as delegation from '../src/runtime/domains/delegation.ts';
import {createSettleTracker} from '../src/main/chat-notifications.ts';
import {NO_PROMISE_RULE,runInstructions} from '../src/runtime/provider.ts';
import {classifyRun} from '../src/runtime/governance/liveness.ts';
import type {AgentEvent} from '../src/shared/protocol.ts';
import {deferred,idIn,idle,restart,send,setup,until,type Service} from './fixtures/delegation-harness.ts';

type PullRequest={number:number;title:string;url?:string;state:'open'|'closed'|'merged';additions:number;deletions:number;checks:'pending'|'passing'|'failing'|'none'};
type WaitSeams={pullRequest?:(folderPath:string,number:number)=>Promise<PullRequest>;pollMs?:number;batchMs?:number};
type Entry={id:string;chatId:string;kind:string;name:string;task:string;state:string;startedAt:string;childChatId?:string;pullRequest?:PullRequest};
/** Absent before #1280: the tests then fail on their assertions, not on a missing module. */
const waitSeams=async(value?:WaitSeams)=>{const mod=await import('../src/runtime/domains/waits.ts').catch(()=>undefined) as {setWaitSeamsForTests?:(value?:WaitSeams)=>void}|undefined;mod?.setWaitSeamsForTests?.(value);};
const calm={pressure:()=>({level:'ok' as const})};
const list=async(service:Service,chatId:string):Promise<Entry[]>=>{try{return await (service.invoke as (command:string,input:unknown)=>Promise<Entry[]>)('waits.list',{chatId});}catch{return [];}};
const invoke=(service:Service,command:string,input:Record<string,unknown>)=>(service.invoke as (command:string,input:unknown)=>Promise<unknown>)(command,input);
const pr=(checks:PullRequest['checks'],state:PullRequest['state']='open'):PullRequest=>({number:7,title:'Add search',url:'https://example.test/pull/7',state,additions:120,deletions:8,checks});

// Spec: MUS-SPEC-14-1280A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1280a)
test('#1280 a chat\'s wait list holds its sub-agents, commands, monitors and pull request watches, and survives a restart',async t=>{
  let checks:PullRequest['checks']='pending';
  delegation.setDelegationSeamsForTests({...calm,maxActive:1});t.after(()=>delegation.setDelegationSeamsForTests());
  await waitSeams({pullRequest:async()=>pr(checks),pollMs:40});t.after(()=>waitSeams());
  const gates=[deferred(),deferred(),deferred()];t.after(()=>{for(const gate of gates)gate.resolve();});
  const {dataDir,service,fake,chat,events,folder}=await setup(t);
  const parent=await chat('Lead');
  const ids:string[]=[];let watch={text:'',isError:true};
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id&&/Start/.test(input.prompt)){
      ids.push(idIn((await tools.call('delegate_task',{prompt:'Audit the API.\nCheck every route.',title:'Audit API'})).text));
      ids.push(idIn((await tools.call('delegate_task',{prompt:'Audit the UI.',title:'Audit UI'})).text));
      watch=await tools.call('watch_pull_request',{number:7});
      // A provider's own sub-agent, still running inside this turn.
      input.onEvent('item/started',{item:{id:'collab-1',type:'collabAgentToolCall',tool:'spawnAgent',status:'inProgress',receiverThreadIds:['thread-scan'],receiverAgents:[{threadId:'thread-scan',agentNickname:'Scout'}],agentsStates:{'thread-scan':{status:'running'}},prompt:'Scan the logs for errors.'}});
      await gates[0]!.promise;return 'Started.';
    }
    if(/Audit the API/.test(input.prompt)){await gates[1]!.promise;return 'API audited.';}
    return 'ok';
  };
  await send(service,parent.id,'Start the audits.');
  await until(()=>ids.length===2&&watch.text!=='','delegate and watch calls');
  assert.equal(watch.isError,false,watch.text);
  assert.match(watch.text,/^Watching #7/);
  await until(async()=>(await list(service,parent.id)).some(entry=>entry.kind==='sub-agent'&&!entry.childChatId),'the provider\'s own sub-agent is listed');
  const scout=(await list(service,parent.id)).find(entry=>entry.kind==='sub-agent'&&!entry.childChatId)!;
  assert.equal(scout.name,'Scout');assert.equal(scout.task,'Scan the logs for errors.');
  gates[0]!.resolve();
  await until(()=>idle(service,parent.id),'parent turn done');
  // What main registers when the agent starts a background command and a monitor.
  await invoke(service,'waits.register',{chatId:parent.id,kind:'command',sourceId:'process:build-1',name:'build',task:'npm run build'});
  await invoke(service,'waits.register',{chatId:parent.id,kind:'monitor',sourceId:'process:health-1',name:'health watch',task:'until curl -sf https://example.test/health; do sleep 5; done'});
  const entries=await list(service,parent.id);
  assert.deepEqual(entries.map(entry=>[entry.kind,entry.name,entry.task,entry.state]),[
    ['sub-agent','Audit API','Audit the API.','waiting'],
    ['sub-agent','Audit UI','Audit the UI.','waiting'],
    ['pr-watch','#7 Add search',`Checks on pull request #7 in ${folder.name}`,'waiting'],
    ['command','build','npm run build','waiting'],
    ['monitor','health watch','until curl -sf https://example.test/health; do sleep 5; done','waiting'],
  ]);
  assert.equal(entries[0]!.childChatId,ids[0]);
  assert.deepEqual(entries[2]!.pullRequest,{number:7,title:'Add search',url:'https://example.test/pull/7',state:'open',additions:120,deletions:8,checks:'pending'});
  for(const entry of entries)assert.ok(Number.isFinite(Date.parse(entry.startedAt)),'a start time');
  const changes=events.filter((event):event is Extract<AgentEvent,{type:'waitsChanged'}>=>event.type==='waitsChanged'&&event.chatId===parent.id);
  assert.ok(changes.length>0,'changes are published');
  assert.deepEqual(changes.at(-1)!.entries.map(entry=>entry.kind),['sub-agent','sub-agent','pr-watch','command','monitor']);
  service.dispose();

  // Muster starts again: the queued child and the pull request watch are still waited on; a command cannot survive.
  const again=restart(t,dataDir);
  again.fake.script=async input=>{if(/Audit the UI/.test(input.prompt)){await gates[2]!.promise;return 'UI audited.';}return 'ok';};
  await until(async()=>{const now=await list(again.service,parent.id);return now.some(entry=>entry.childChatId===ids[1])&&now.some(entry=>entry.kind==='pr-watch')&&!now.some(entry=>entry.kind==='command'||entry.kind==='monitor');},'the list after the restart');
  checks='passing';
  await until(async()=>!(await list(again.service,parent.id)).some(entry=>entry.kind==='pr-watch'),'the watch resumed and ended when the checks passed');
  gates[2]!.resolve();
  await until(async()=>(await list(again.service,parent.id)).length===0,'nothing left to wait on');
});

// Spec: MUS-SPEC-14-1280B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1280b)
test('#1280 entries that end close together wake the chat once with their results, a result steers into a running turn, and a report a restart cut off is delivered once',async t=>{
  let checks:PullRequest['checks']='pending';
  await waitSeams({pullRequest:async()=>pr(checks),pollMs:40,batchMs:200});t.after(()=>waitSeams());
  const hold=deferred();t.after(()=>hold.resolve());
  const {dataDir,service,fake,chat}=await setup(t);
  const parent=await chat('Lead');
  fake.script=async input=>{if(/Keep working/.test(input.prompt)){await hold.promise;return 'Done.';}return 'Noted.';};
  await invoke(service,'waits.watchPullRequest',{chatId:parent.id,number:7});
  for(const [sourceId,kind,name] of [['process:build-1','command','build'],['process:health-1','monitor','health watch']] as const)
    await invoke(service,'waits.register',{chatId:parent.id,kind,sourceId,name,task:`run ${name}`});
  // Main reports both exits a moment apart.
  await invoke(service,'waits.settle',{chatId:parent.id,sourceId:'process:build-1',state:'finished',text:'Background process "build" exited (exit code 0) after your last turn ended.',wake:true,requestId:'process-exit-build-1'});
  await new Promise(resolve=>setTimeout(resolve,40));
  await invoke(service,'waits.settle',{chatId:parent.id,sourceId:'process:health-1',state:'failed',text:'Background process "health watch" exited (exit code 1) after your last turn ended.',wake:true,requestId:'process-exit-health-1'});
  await until(()=>fake.turns(parent.id).length===1,'one wake');
  const wake=fake.turns(parent.id)[0]!.prompt;
  assert.match(wake,/Muster: 2 things you were waiting on ended or need an answer\. These are their reports, not a message from the user\./);
  assert.match(wake,/"build" exited \(exit code 0\)/);assert.match(wake,/"health watch" exited \(exit code 1\)/);
  assert.match(wake,/Still waiting on: #7 Add search \(pr-watch\)\./);
  await until(()=>idle(service,parent.id),'wake turn done');await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(fake.turns(parent.id).length,1,'woken once for both');
  // The watch fails while the chat works: the result joins the running turn.
  await send(service,parent.id,'Keep working on the docs.');
  await until(()=>fake.turns(parent.id).length===2,'second turn running');
  checks='failing';
  await until(()=>fake.steers.some(steer=>steer.chatId===parent.id),'the result is steered');
  assert.match(fake.steers.at(-1)!.text,/Pull request #7 "Add search" \(\+120 −8\): its checks failed\./);
  assert.match(fake.steers.at(-1)!.text,/Nothing else is running for you\./);
  hold.resolve();
  await until(()=>idle(service,parent.id),'turn done');await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(fake.turns(parent.id).length,2,'a steered result adds no turn');
  // A report that was counted but not sent when Muster closed.
  await waitSeams({batchMs:60_000});
  await invoke(service,'waits.register',{chatId:parent.id,kind:'command',sourceId:'process:tests-1',name:'tests',task:'npm test'});
  await invoke(service,'waits.settle',{chatId:parent.id,sourceId:'process:tests-1',state:'finished',text:'Background process "tests" exited (exit code 0): 212 passed.',wake:true,requestId:'process-exit-tests-1'});
  service.dispose();
  await waitSeams({batchMs:200});
  const again=restart(t,dataDir);
  again.fake.script=()=>'Read it.';
  await until(()=>again.fake.turns(parent.id).length===1,'resumed with the report');
  assert.match(again.fake.turns(parent.id)[0]!.prompt,/"tests" exited \(exit code 0\): 212 passed\./);
  await until(()=>idle(again.service,parent.id),'resume done');await new Promise(resolve=>setTimeout(resolve,400));
  assert.equal(again.fake.turns(parent.id).length,1,'delivered once');
});

// Spec: MUS-SPEC-14-1280C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1280c)
test('#1280 a sub-agent\'s question or approval wakes its parent, only the user may approve, and a wake waits while the queue is paused',async t=>{
  delegation.setDelegationSeamsForTests(calm);t.after(()=>delegation.setDelegationSeamsForTests());
  let checks:PullRequest['checks']='pending';
  await waitSeams({pullRequest:async()=>pr(checks),pollMs:40,batchMs:50});t.after(()=>waitSeams());
  const {service,fake,chat}=await setup(t);
  const parent=await chat('Lead');
  let childId='';const answers:unknown[]=[];
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id&&/Start/.test(input.prompt)){childId=idIn((await tools.call('delegate_task',{prompt:'Deploy the site.',title:'Deploy'})).text);return 'Started.';}
    if(/Deploy the site/.test(input.prompt)){
      answers.push(await input.onRequest('item/tool/requestUserInput',{itemId:'ask-1',questions:[{id:'region',header:'Region',question:'Which region should I deploy to?',options:[{label:'eu'},{label:'us'}]}]}));
      answers.push(await input.onRequest('item/commandExecution/requestApproval',{command:'terraform apply',cwd:'/tmp',reason:'Deploy'}));
      return 'Deployed.';
    }
    if(/Fail now/.test(input.prompt))return {status:'failed',finalMessage:'',dispatchState:'dispatched',recovery:{kind:'failed',retryable:false,reason:'Provider error.'}};
    return 'Noted.';
  };
  await send(service,parent.id,'Start the deploy.');
  await until(()=>fake.turns(parent.id).length===2,'the parent wakes for the question');
  assert.match(fake.turns(parent.id)[1]!.prompt,/Muster: background work you are waiting on needs an answer\./);
  assert.match(fake.turns(parent.id)[1]!.prompt,/Sub-agent "Deploy" \(dlg-[a-f0-9]+\) asks: Which region should I deploy to\?/);
  assert.equal((await list(service,parent.id)).find(entry=>entry.childChatId===childId)?.state,'question','the entry is asking');
  const question=(await (service.invoke as (command:string,input:unknown)=>Promise<{chats:{chatId:string}[]}>)('app.snapshot',undefined)) as unknown as {attention?:{chats:{chatId:string;questionCount:number}[]}};
  assert.equal(question.attention?.chats.find(entry=>entry.chatId===childId)?.questionCount,1,'the question is in the Inbox');
  await until(()=>idle(service,parent.id),'wake turn done');
  const card=(await service.invoke('chat.timeline',{id:childId})).items.find(item=>item.kind==='question'&&item.status==='pending')!;
  await (service.invoke as (command:string,input:unknown)=>Promise<unknown>)('question.respond',{id:card.id,answers:{region:{answers:['eu']}}});
  await until(()=>fake.turns(parent.id).length===3,'the parent wakes for the approval');
  const approval=fake.turns(parent.id)[2]!.prompt;
  assert.match(approval,/Sub-agent "Deploy" \(dlg-[a-f0-9]+\) waits for the user's approval: .*terraform apply.*Only the user can approve it/);
  await until(()=>idle(service,parent.id),'approval wake done');
  const pendingApproval=(await service.invoke('chat.timeline',{id:childId})).items.find(item=>item.kind==='approval'&&item.status==='pending');
  assert.ok(pendingApproval,'the approval still waits for the user');
  await service.invoke('approval.respond',{id:pendingApproval!.id,approved:true});
  await until(async()=>(await list(service,parent.id)).length===0,'child done');
  // A turn that did not finish pauses the queue: a wake waits there until the user resumes it.
  await until(()=>fake.turns(parent.id).length===4,'the child\'s result');await until(()=>idle(service,parent.id),'result read');
  await invoke(service,'waits.watchPullRequest',{chatId:parent.id,number:7});
  await send(service,parent.id,'Fail now.');
  await until(async()=>(await (service.invoke as (command:string,input:unknown)=>Promise<{chats:{id:string;status:string}[]}>)('app.snapshot',undefined)).chats.find(entry=>entry.id===parent.id)?.status==='failed','the turn failed');
  const before=fake.turns(parent.id).length;
  checks='passing';
  await until(async()=>(await (service.invoke as (command:string,input:unknown)=>Promise<{chats:{id:string;queue?:unknown[];queuePaused?:string}[]}>)('app.snapshot',undefined)).chats.find(entry=>entry.id===parent.id)?.queue?.length===1,'the wake is queued');
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(fake.turns(parent.id).length,before,'no turn while the queue is paused');
  await service.invoke('chat.queue.resume',{id:parent.id});
  await until(()=>fake.turns(parent.id).length===before+1,'resumed');
  assert.match(fake.turns(parent.id).at(-1)!.prompt,/its checks passed\./);
  assert.equal(answers.length,2);
});

// Spec: MUS-SPEC-14-1280D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1280d)
test('#1280 stopping one entry leaves the chat waiting on the rest; Stop on the chat stops every entry and nothing wakes it',async t=>{
  delegation.setDelegationSeamsForTests(calm);t.after(()=>delegation.setDelegationSeamsForTests());
  await waitSeams({pullRequest:async()=>pr('pending'),pollMs:40,batchMs:50});t.after(()=>waitSeams());
  const gates=new Map<string,ReturnType<typeof deferred<void>>>();t.after(()=>{for(const gate of gates.values())gate.resolve();});
  const {service,fake,chat,events}=await setup(t);
  const parent=await chat('Lead');
  const ids:string[]=[];
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id&&/Start/.test(input.prompt)){for(const name of ['Lint','Types','Docs'])ids.push(idIn((await tools.call('delegate_task',{prompt:`Run ${name}.`,title:name})).text));return 'Started.';}
    if(/Run \w+\./.test(input.prompt)){const gate=deferred();gates.set(input.chat.id,gate);await gate.promise;return 'Clean.';}
    return 'ok';
  };
  await send(service,parent.id,'Start the checks.');
  await until(()=>ids.length===3&&ids.every(id=>gates.has(id)),'three children working');
  await until(()=>idle(service,parent.id),'parent turn done');
  await invoke(service,'waits.watchPullRequest',{chatId:parent.id,number:7});
  for(const [sourceId,kind,name] of [['process:build-1','command','build'],['process:health-1','monitor','health watch']] as const)
    await invoke(service,'waits.register',{chatId:parent.id,kind,sourceId,name,task:`run ${name}`});
  let entries=await list(service,parent.id);
  assert.equal(entries.length,6);
  const turns=fake.turns(parent.id).length;
  // One command and one sub-agent are stopped: the rest keep running and the chat keeps waiting on them.
  const build=entries.find(entry=>entry.name==='build')!,lint=entries.find(entry=>entry.name==='Lint')!;
  assert.deepEqual(await invoke(service,'waits.stop',{chatId:parent.id,id:build.id}),{stopped:1});
  assert.ok(events.some(event=>event.type==='waitStop'&&event.chatId===parent.id&&event.sourceId==='process:build-1'),'main is told to stop the process');
  assert.deepEqual(await invoke(service,'waits.stop',{chatId:parent.id,id:lint.id}),{stopped:1});
  assert.ok(fake.stops.includes(ids[0]!),'the child was stopped');
  await until(async()=>(await list(service,parent.id)).length===4,'two entries left the list');
  entries=await list(service,parent.id);
  assert.deepEqual(entries.map(entry=>entry.name).sort(),['#7 Add search','Docs','Types','health watch']);
  // Stop on the chat itself, with no turn running: every entry stops.
  await service.invoke('chat.stop',{id:parent.id});
  assert.ok(fake.stops.includes(ids[1]!)&&fake.stops.includes(ids[2]!),'every child was stopped');
  assert.ok(events.some(event=>event.type==='waitStop'&&event.sourceId==='process:health-1'),'the monitor was stopped');
  await until(async()=>(await list(service,parent.id)).length===0,'nothing left to wait on');
  await new Promise(resolve=>setTimeout(resolve,400));
  assert.equal(fake.turns(parent.id).length,turns,'stopped entries do not wake the chat');
});

// Spec: MUS-SPEC-14-1280E (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1280e)
test('#1280 a chat with a non-empty wait list is working, not done, and a failed entry reaches the Inbox until the chat is opened',async t=>{
  await waitSeams({batchMs:50});t.after(()=>waitSeams());
  // Registered before the service, so a turn still held is released before it is disposed.
  const release=deferred();t.after(()=>release.resolve());
  const {service,fake,chat}=await setup(t);
  const parent=await chat('Lead'),other=await chat('Notes');
  type Snap={chats:{id:string;status:string;waits?:{count:number;kinds:Record<string,number>}}[];attention?:{chats:{chatId:string;questionCount:number;requests:{itemId:string;sourceLabel:string}[]}[]}};
  const snap=async()=>await (service.invoke as (command:string,input:unknown)=>Promise<Snap>)('app.snapshot',undefined);
  const tracker=createSettleTracker();
  fake.script=async input=>{if(/Build it/.test(input.prompt)){await release.promise;return 'Started the build.';}return 'Read it.';};
  await send(service,parent.id,'Build it.');
  await until(async()=>(await snap()).chats.find(c=>c.id===parent.id)?.status==='running','running');
  tracker((await snap()) as never,false);
  await invoke(service,'waits.register',{chatId:parent.id,kind:'command',sourceId:'process:build-1',name:'build',task:'npm run build'});
  release.resolve();
  await until(()=>idle(service,parent.id),'turn done');
  const waiting=(await snap()).chats.find(c=>c.id===parent.id)!;
  assert.equal(waiting.status,'completed');
  assert.deepEqual(waiting.waits,{count:1,kinds:{command:1}},'the snapshot says what it waits on');
  assert.deepEqual(tracker((await snap()) as never,false),[],'no "Finished" notice while it still waits');
  // The build fails: the chat wakes, and the failure is in the Inbox until the chat is opened.
  await service.invoke('chat.select',{id:other.id});
  await invoke(service,'waits.settle',{chatId:parent.id,sourceId:'process:build-1',state:'failed',text:'Background process "build" exited (exit code 2).',wake:true,requestId:'process-exit-build-1'});
  await until(()=>fake.turns(parent.id).length===2,'woken with the failure');
  await until(()=>idle(service,parent.id),'wake turn done');
  const after=await snap();
  assert.equal(after.chats.find(c=>c.id===parent.id)!.waits,undefined,'nothing left to wait on');
  const inbox=after.attention?.chats.find(c=>c.chatId===parent.id);
  assert.deepEqual(inbox?.requests.map(request=>request.sourceLabel),['Background work failed']);
  assert.equal(inbox?.questionCount,1);
  await service.invoke('chat.select',{id:parent.id});
  assert.equal((await snap()).attention?.chats.find(c=>c.chatId===parent.id),undefined,'opening the chat clears it');
});

// Spec: MUS-SPEC-14-1280F (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1280f)
test('#1280 agent mode tells the agent to register what it waits on, or wait in the turn when it cannot; a promise nothing keeps is still not a finished run',()=>{
  assert.match(NO_PROMISE_RULE,/Before you end a turn waiting on something, register it so Muster wakes you with the result/);
  for(const tool of ['delegate_task','run_background','watch_pull_request'])assert.ok(NO_PROMISE_RULE.includes(tool),`names ${tool}`);
  assert.match(NO_PROMISE_RULE,/monitor: true/);
  assert.match(NO_PROMISE_RULE,/your next turn starts with the result, so do not poll/);
  // #472: what cannot be registered is waited for inside the turn, and a bare promise is not a finished run.
  assert.match(NO_PROMISE_RULE,/If what you are waiting on cannot be registered .* wait for it in this turn with a tool call/);
  assert.match(NO_PROMISE_RULE,/^Never end a turn promising future work that nothing will wake you for/);
  assert.ok(!/Never end a turn promising future work \("/.test(NO_PROMISE_RULE),'no longer forbids ending a turn while waiting');
  assert.ok(runInstructions('agent')!.includes(NO_PROMISE_RULE));
  assert.ok(!(runInstructions('ask')??'').includes(NO_PROMISE_RULE));assert.ok(!(runInstructions('plan')??'').includes(NO_PROMISE_RULE));
  assert.equal(classifyRun({status:'completed',assistantText:'Started the build. I\'ll report back when it finishes.',toolCalls:1,fileChanges:0}),'advanced');
});
