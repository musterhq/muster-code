import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wave2,until} from './wave2-harness.ts';

// Spec: MUS-SPEC-12-1081E (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1081e)
test('a repeated invoice handoff keeps one independent review',async t=>{
 const h=await wave2(t),projectId=h.project.id;
 const lead=await h.member('Lead');
 await h.s.invoke('project.agent.gov.set',{projectId,memberId:lead.id,capabilities:{canAssign:true}});
 await h.member('Analyst',{reportsTo:lead.id});
 await h.member('Reviewer',{reportsTo:lead.id});
 h.sayWhen(/./,({prompt})=>{
   if(prompt.includes('Project task: Report back'))return 'Hold four units for review.';
   if(prompt.includes('Project task: Lead ·'))return '@Analyst → @Reviewer: Match invoice.\n@Analyst → @Reviewer: Match invoice.';
   if(prompt.includes('Project task: Analyst ·'))return 'Received 46 units.';
   return 'Four units missing.';
 });
 const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 const message={projectId,chatId:id,requestId:'invoice',memberIds:[lead.id],text:'Compare the invoice.'};
 const first=await h.s.invoke('project.team.message',message);
 const replies=async()=> (await h.s.invoke('chat.timeline',{id})).items.filter(i=>i.kind==='assistant');
 await until(async()=>(await replies()).some(i=>['blocked','summary'].includes(String(i.data?.groupStage))),'invoice decision');
 assert.deepEqual(await h.s.invoke('project.team.message',message),first);
 assert.deepEqual((await replies()).map(i=>i.data?.agentName),['Lead','Analyst','Reviewer','Lead']);
 assert.equal(h.calls.length,4);
 assert.match(h.calls[2]!.prompt,/Received 46 units/);
 assert.match(h.calls[3]!.prompt,/Four units missing/);
});

// Spec: MUS-SPEC-12-1064C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064c)
test('a manager delegates through a lead, joins parallel work and gets a single report back',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const cto=await h.member('CTO'),lead=await h.member('Lead',{reportsTo:cto.id});
  for(const memberId of [cto.id,lead.id])await h.s.invoke('project.agent.gov.set',{projectId,memberId,capabilities:{canAssign:true}});
  await h.member('Analyst',{reportsTo:lead.id,instructions:'Count only, never review.'});
  await h.member('QA',{reportsTo:lead.id,instructions:'Exercise failed retries and cancellation.'});
  await h.member('Finance');
  h.sayWhen(/./,input=>{
    const prompt=input.prompt;
    if(prompt.includes('Project task: Report back · CTO'))return 'Final result: 42, checked.';
    if(prompt.includes('Project task: Report back · Lead'))return 'Both checks agree on 42.';
    if(prompt.includes('Project task: CTO'))return 'I will coordinate.\n\n@Lead: Verify the release.';
    if(prompt.includes('Project task: Lead'))return 'Splitting the review.\n\n@Analyst: Count results.\n@QA: Check evidence.';
    if(prompt.includes('Project task: Analyst'))return 'Counted 42 items.';
    if(prompt.includes('Project task: QA'))return 'Checked all records.';
    return 'Unexpected assignment';
  },{delayMs:35});
  const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const message={projectId,chatId:id,memberIds:[cto.id],requestId:'review',text:'@CTO Verify this release.'};
  const first=await h.s.invoke('project.team.message',message);
  const replies=async()=> (await h.s.invoke('chat.timeline',{id})).items.filter(i=>i.kind==='assistant');
  await until(async()=>(await replies()).length===6,'all reports',5500);
  const answers=await replies();
  assert.deepEqual(answers.slice(-2).map(r=>r.data?.agentName),['Lead','CTO']);
  assert.ok(answers.every(r=>r.data?.groupRequestId==='review'&&r.data?.sourceChatId));
  assert.equal(answers.at(-1)?.data?.groupStage,'summary');
  assert.match(h.calls.at(-2)!.prompt,/Counted 42 items/);
  assert.match(h.calls.at(-2)!.prompt,/Checked all records/);
  assert.match(h.calls.at(-1)!.prompt,/Both checks agree on 42/);
  assert.match(h.calls.find(c=>c.prompt.includes('Project task: QA ·'))!.text,/Exercise failed retries and cancellation/);
  assert.doesNotMatch(h.calls.find(c=>c.prompt.includes('Project task: Analyst ·'))!.text,/Exercise failed retries and cancellation/);
  assert.ok(h.calls.every(c=>c.permission==='read-only'));
  assert.deepEqual(await h.s.invoke('project.team.message',message),first);
  assert.equal(h.calls.length,6);
});

// Spec: MUS-SPEC-12-1064D (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064d)
test('an agent without assignment rights cannot use a chat mention to dispatch a report',async t=>{
 const h=await wave2(t),projectId=h.project.id;
 const lead=await h.member('Lead');await h.member('Private',{reportsTo:lead.id});
 const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 h.sayWhen(/./,'@Private: Inspect this request.');
 const result=await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'denied',text:'@Lead Check results',memberIds:[lead.id]});
 await h.settled(result.tasks[0]!,'implemented','review');
 const answer=(await h.s.invoke('chat.timeline',{id})).items.find(i=>i.kind==='assistant');
 assert.equal(answer?.data?.groupStage,'blocked');
 assert.equal((await h.work()).tasks.items.length,1);
});

// Spec: MUS-SPEC-12-1064E (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064e)
test('a sequential review starts after the source result and returns to the lead',async t=>{
 const h=await wave2(t),projectId=h.project.id;
 const lead=await h.member('Lead');
 await h.s.invoke('project.agent.gov.set',{projectId,memberId:lead.id,capabilities:{canAssign:true}});
 await h.member('Research',{reportsTo:lead.id});
 await h.member('Reviewer',{reportsTo:lead.id,instructions:'Challenge success with timeout and retry tests.'});
 const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 h.sayWhen(/./,input=>{
   if(input.prompt.includes('Project task: Report back'))return 'Hold the release until retry is safe.';
   if(input.prompt.includes('Project task: Lead ·'))return '@Research → @Reviewer: Check the new retry behavior.';
   if(input.prompt.includes('Project task: Research ·'))return 'Two calls returned distinct receipts A and B.';
   return 'Retry created two orders. Negative path failed.';
 });
 await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'order',text:'@Lead Check the release',memberIds:[lead.id]});
 await until(async()=>(await h.s.invoke('chat.timeline',{id})).items.some(x=>x.data?.groupStage==='summary'),'lead summary');
 assert.equal(h.calls.length,4);
 assert.match(h.calls[2]!.text,/Challenge success with timeout and retry tests/);
 assert.match(h.calls[2]!.prompt,/distinct receipts A and B/);
 assert.match(h.calls[3]!.prompt,/Negative path failed/);
});

// Spec: MUS-SPEC-12-1064F (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064f)
test('a failed worker prevents dependent review and reports a blocker to the manager',async t=>{
 const h=await wave2(t),projectId=h.project.id,lead=await h.member('Lead');
 await h.s.invoke('project.agent.gov.set',{projectId,memberId:lead.id,capabilities:{canAssign:true}});
 await h.member('Worker',{reportsTo:lead.id});await h.member('Reviewer',{reportsTo:lead.id});
 const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 h.sayWhen(/Project task: Lead ·/,'@Worker → @Reviewer: Prepare the report.');
 h.sayWhen(/Project task: Worker ·/,'',{fail:'No source files available'});
 await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'failed',text:'@Lead Handle report',memberIds:[lead.id]});
 await until(async()=>(await h.s.invoke('chat.timeline',{id})).items.some(x=>x.data?.groupStage==='summary'),'reported blocker');
 assert.equal(h.calls.length,3);
 assert.match(h.calls.at(-1)!.prompt,/Blocked/);
 assert.ok(!h.calls.some(c=>c.prompt.includes('Project task: Reviewer ·')));
});

// Spec: MUS-SPEC-12-1225A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1225a)
test('a team message with no named agent is refused and creates no task',async t=>{
 const h=await wave2(t),projectId=h.project.id;
 const owner=await h.member('Aiko');await h.member('Lucía',{reportsTo:owner.id});
 const {id:chatId}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 const msg={projectId,chatId,requestId:'untagged',text:'Review the launch plan',memberIds:[] as string[]};
 await assert.rejects(()=>h.s.invoke('project.team.message',msg),/Name an agent/);
 assert.equal((await h.work()).tasks.items.length,0);
 assert.equal(h.calls.length,0);
 assert.ok(!(await h.s.invoke('chat.timeline',{id:chatId})).items.some(i=>i.data?.groupRequestId==='untagged'));
 // Explicit intent still reaches the lead.
 const handed=await h.s.invoke('project.team.message',{...msg,requestId:'to-lead',toLead:true});
 assert.equal((await h.task(handed.tasks[0]!)).owner.id,owner.id);
});

// Spec: MUS-SPEC-12-1066C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1066c)
// Changed by #1225: an untagged message used to go to the lead by itself. Now only an explicit `toLead` hand-off does.
test('an explicit lead hand-off routes to its lead while untagged messages, direct mentions and child runs stay independent',async t=>{
 const h=await wave2(t),projectId=h.project.id;
 const owner=await h.member('Aiko'),child=await h.member('Lucía',{reportsTo:owner.id});
 const {id:chatId}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 const lead=await h.s.invoke('project.team.lead',{projectId,chatId});
 assert.equal(lead.lead?.id,owner.id);
 await assert.rejects(()=>h.s.invoke('project.team.message',{projectId,chatId,requestId:'untagged',text:'Review the launch plan',memberIds:[]}),/Name an agent/);
 const msg={projectId,chatId,requestId:'to-lead',text:'Review the launch plan',memberIds:[] as string[],toLead:true};
 const result=await h.s.invoke('project.team.message',msg);
 await h.settled(result.tasks[0]!,'implemented','review');
 const assigned=await h.task(result.tasks[0]!);
 assert.equal(assigned.owner.id,owner.id);
 assert.equal((await h.s.invoke('project.team.lead',{projectId,chatId:assigned.runChatId!})).group,false);
 await assert.rejects(()=>h.s.invoke('project.team.message',{...msg,requestId:'both',memberIds:[child.id]}),/not both/);
 const direct=await h.s.invoke('project.team.message',{projectId,chatId,requestId:'direct',memberIds:[child.id],text:'@Lucía Check the copy'});
 await h.settled(direct.tasks[0]!,'implemented','review');
 assert.equal((await h.task(direct.tasks[0]!)).owner.id,child.id);
 await h.s.invoke('project.team.lead.set',{projectId,memberId:child.id});
 assert.equal((await h.s.invoke('project.team.lead',{projectId,chatId})).lead?.id,child.id);
 assert.deepEqual(await h.s.invoke('project.team.message',msg),result);
 assert.equal((await h.work()).tasks.items.length,2);
});

test('a project without a roster preserves ordinary conversation routing',async t=>{
 const h=await wave2(t),projectId=h.project.id;
 const {id:chatId}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 assert.equal((await h.s.invoke('project.team.lead',{projectId,chatId})).group,false);
});

// Spec: MUS-SPEC-12-1068A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1068a)
test('a paused lead returns all parallel findings and one blocker to the next manager',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const chief=await h.member('Chief'),lead=await h.member('Lead',{reportsTo:chief.id});
  for(const memberId of [chief.id,lead.id])await h.s.invoke('project.agent.gov.set',{projectId,memberId,capabilities:{canAssign:true}});
  await h.member('Research',{reportsTo:lead.id});
  await h.member('QA',{reportsTo:lead.id});
  h.sayWhen(/Project task: Chief ·/,'@Lead: Check both findings.');
  h.sayWhen(/Project task: Lead ·/,'@Research: Check A.\n@QA: Check B.');
  h.sayWhen(/Project task: Research ·/,'Finding one.',{delayMs:320});
  h.sayWhen(/Project task: QA ·/,'Finding two.',{delayMs:650});
  h.sayWhen(/Project task: Report back · Chief/,'The lead is unavailable. Holding release.');
  const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const message={projectId,chatId:id,memberIds:[chief.id],requestId:'paused-lead',text:'Check the release.'};
  const sent=await h.s.invoke('project.team.message',message);
  await until(()=>h.calls.length===4,'both workers started');
  await h.s.invoke('project.members.pause',{projectId,id:lead.id,paused:true});
  const replies=async()=>(await h.s.invoke('chat.timeline',{id})).items.filter(i=>i.kind==='assistant');
  await until(async()=> (await replies()).length>=5,'all workers and manager reported');
  const reports=h.calls.filter(c=>c.prompt.includes('Project task: Report back · Chief'));
  assert.equal(reports.length,1);
  assert.match(reports[0]!.prompt,/Finding one/);
  assert.match(reports[0]!.prompt,/Finding two/);
  assert.match(reports[0]!.prompt,/manager is no longer available/);
  assert.deepEqual(await h.s.invoke('project.team.message',message),sent);
  assert.equal(h.calls.length,5);
});

// Spec: MUS-SPEC-12-1068B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1068b)
test('recovering a team after the summary commits restores missing replies without dispatching any agent twice',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {join}=await import('node:path');
  const {createAgentService}=await import('../src/runtime/service.ts');
  const h=await wave2(t),projectId=h.project.id;
  const lead=await h.member('Lead');
  await h.s.invoke('project.agent.gov.set',{projectId,memberId:lead.id,capabilities:{canAssign:true}});
  await h.member('QA',{reportsTo:lead.id});
  h.sayWhen(/Project task: Lead ·/,'@QA: Verify this scenario.');
  h.sayWhen(/Project task: QA ·/,'The negative path passed.');
  h.sayWhen(/Project task: Report back · Lead/,'The independent check passed.');
  const {id:chatId}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const message={projectId,chatId,memberIds:[],toLead:true,requestId:'recovery',text:'Verify the release.'};
  const original=await h.s.invoke('project.team.message',message);
  await until(async()=>(await h.s.invoke('chat.timeline',{id:chatId})).items.some(r=>r.data?.groupStage==='summary'),'manager response');
  await h.s.dispose();
  const ledger=new DatabaseSync(join(h.dataDir,'muster-project-tasks.sqlite'));
  const chats=new DatabaseSync(join(h.dataDir,'muster-agent.sqlite'));
  try{
    assert.equal(ledger.prepare('UPDATE group_assignments SET delivered=0 WHERE chat_id=?').run(chatId).changes,3);
    assert.equal(chats.prepare("DELETE FROM timeline WHERE chat_id=? AND kind='assistant' AND json_extract(data,'$.groupStage')='summary'").run(chatId).changes,1);
  }finally{ledger.close();chats.close();}
  const restarted=createAgentService({dataDir:h.dataDir,provider:h.provider,onEvent(){}});
  try{
    assert.deepEqual(await restarted.invoke('project.team.message',message),original);
    const replies=(await restarted.invoke('chat.timeline',{id:chatId})).items.filter(item=>item.kind==='assistant');
    assert.deepEqual(replies.map(item=>item.data?.groupStage),['delegate','answer','summary']);
    assert.equal(replies.at(-1)?.text,'The independent check passed.');
    assert.equal((await restarted.invoke('project.work',{projectId})).tasks.items.length,3);
    assert.equal(h.calls.length,3);
  }finally{await restarted.dispose();}
});

// Spec: MUS-SPEC-12-1140A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1140a)
test('a long project brief reaches the lead intact and delegates once',async t=>{
 const h=await wave2(t),projectId=h.project.id;
 const lead=await h.member('Lead');
 await h.s.invoke('project.agent.gov.set',{projectId,memberId:lead.id,capabilities:{canAssign:true}});
 await h.member('Writer',{reportsTo:lead.id});
 h.sayWhen(/./,({prompt})=>prompt.includes('Project task: Lead ·')?'@Writer: Prepare the caption.':'Reviewed.');
 const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 const text='Review this release brief.\n'+'Keep this example intact.\n'.repeat(165)+'Final instruction: draft only.';
 const msg={projectId,chatId:id,requestId:'long-brief',memberIds:[],toLead:true,text};
 const result=await h.s.invoke('project.team.message',msg);
 assert.deepEqual(await h.s.invoke('project.team.message',msg),result);
 await until(async()=> (await h.s.invoke('chat.timeline',{id})).items.some(i=>i.data?.groupStage==='summary'),'summary for long brief');
 assert.ok(h.calls[0]!.prompt.includes(text));
 assert.equal(h.calls.length,3);
 assert.equal(h.calls[0]!.permission,'read-only');
 const count=(await h.work()).tasks.items.length;
 await assert.rejects(h.s.invoke('project.team.message',{...msg,memberIds:[lead.id],requestId:'too-big',text:'X'.repeat(32769)}),/32,768/);
 assert.equal((await h.work()).tasks.items.length,count);
});

// Spec: MUS-SPEC-12-1143A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1143a)
test('workspace consent applies only to the intended team turn and eligible workers',async t=>{
 const h=await wave2(t),projectId=h.project.id;
 const lead=await h.member('Lead',{maxPermission:'read-only'});
 await h.s.invoke('project.agent.gov.set',{projectId,memberId:lead.id,capabilities:{canAssign:true}});
 const writer=await h.member('Writer',{reportsTo:lead.id,folderIds:[h.folder.id],maxPermission:'workspace'});
 await h.member('Review',{reportsTo:lead.id,maxPermission:'read-only'});
 const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 await h.s.invoke('chat.setPermissionMode',{id,permissionMode:'workspace'});
 h.sayWhen(/./,({prompt})=>prompt.includes('Project task: Lead ·')?'@Writer: Prepare notes.\n@Review: Read the acceptance cases.':'Ready for review.');
 const request={projectId,chatId:id,text:'Prepare a release note',memberIds:[],toLead:true,requestId:'work-turn',allowEdits:true};
 const first=await h.s.invoke('project.team.message',request);
 assert.deepEqual(await h.s.invoke('project.team.message',request),first);
 await until(async()=> (await h.s.invoke('chat.timeline',{id})).items.some(e=>e.data?.groupStage==='summary'),'team report');
 const writable=h.calls.filter(c=>c.permission!=='read-only');
 assert.equal(writable.length,1);
 assert.equal(writable[0]!.permission,'workspace');
 assert.match(writable[0]!.prompt,/Project task: Writer/);
 assert.notEqual(writable[0]!.cwd,h.calls[0]!.cwd);
 await assert.rejects(h.s.invoke('project.team.message',{...request,allowEdits:false}),/already sent/);
 const next=await h.s.invoke('project.team.message',{projectId,chatId:id,text:'Comment only',memberIds:[writer.id],requestId:'discuss'});
 await h.settled(next.tasks[0]!);
 assert.equal(h.calls.at(-1)!.permission,'read-only');
 await h.s.invoke('chat.setPermissionMode',{id,permissionMode:'read-only'});
 await assert.rejects(h.s.invoke('project.team.message',{...request,requestId:'revoked'}),/workspace access/i);
});

// Spec: MUS-SPEC-12-1148A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1148a)
test('a manager cannot erase an unresolved descendant in a polished summary',async t=>{
 const h=await wave2(t),projectId=h.project.id;
 const lead=await h.member('Ira');
 const manager=await h.member('Dev',{reportsTo:lead.id});
 await h.member('Kai',{reportsTo:manager.id});
 for(const memberId of [lead.id,manager.id])await h.s.invoke('project.agent.gov.set',{projectId,memberId,capabilities:{canAssign:true}});
 const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 h.sayWhen(/./,({prompt})=>{
   if(prompt.includes('Project task: Report back'))return 'All checks passed.';
   if(prompt.includes('Project task: Ira ·'))return '@Dev: Audit the data.';
   if(prompt.includes('Project task: Dev ·'))return '@Kai: Check the source.';
   return '@Unknown: Finish it for me.';
 });
 await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'handoff',memberIds:[],toLead:true,text:'Check the release.'});
 const rows=async()=> (await h.s.invoke('chat.timeline',{id})).items.filter(i=>i.kind==='assistant'&&i.data?.groupStage==='summary');
 await until(async()=> (await rows()).length===2,'both manager summaries');
 const summaries=await rows();
 for(const s of summaries)assert.match(String(s.data?.groupProblem),/Kai/);
 assert.match(h.calls.at(-1)!.prompt,/Kai/);
 assert.equal(h.calls.length,5);
});
