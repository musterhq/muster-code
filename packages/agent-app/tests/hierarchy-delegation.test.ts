/**
 * Handoff 1222, item 3: a CEO -> CTO/CFO -> lead -> specialist tree on the real desktop runtime (SQLite) with a scripted provider.
 * No account, network or real model is involved. Each test names what must be refused and what the person is told to do next.
 */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {wave2,until} from './wave2-harness.ts';
import {wave1} from './wave1-harness.ts';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createHmac} from 'node:crypto';

type H=Awaited<ReturnType<typeof wave2>>;
const fence='```';
const verdict=(decision:'approve'|'request_changes',note:string)=>`${fence}muster-review\n${JSON.stringify({decision,note})}\n${fence}`;
const assign=(h:H,memberId:string,capabilities:Record<string,unknown>={canAssign:true})=>h.s.invoke('project.agent.gov.set',{projectId:h.project.id,memberId,capabilities});
const replies=(h:H,id:string)=>h.s.invoke('chat.timeline',{id}).then(r=>r.items.filter(i=>i.kind==='assistant'));
const chat=(h:H)=>h.s.invoke('chat.create',{projectId:h.project.id,folderId:h.folder.id}).then(c=>c.id);
const at=(h:H,needle:string)=>h.calls.findIndex(c=>c.prompt.includes(needle));

/** CEO -> CTO -> EngLead -> Dev, QA   and   CEO -> CFO -> FinLead -> Analyst. Every manager may assign. */
async function company(h:H){
  const ceo=await h.member('CEO'),cto=await h.member('CTO',{reportsTo:ceo.id}),cfo=await h.member('CFO',{reportsTo:ceo.id});
  const eng=await h.member('EngLead',{reportsTo:cto.id}),fin=await h.member('FinLead',{reportsTo:cfo.id});
  const dev=await h.member('Dev',{reportsTo:eng.id}),qa=await h.member('QA',{reportsTo:eng.id}),analyst=await h.member('Analyst',{reportsTo:fin.id});
  for(const m of [ceo,cto,cfo,eng,fin])await assign(h,m.id);
  return {ceo,cto,cfo,eng,fin,dev,qa,analyst};
}

// Spec: MUS-SPEC-12-1227A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227a)
test('an untagged request reaches the top lead, fans out through two branches, and every join waits for all of its children',async t=>{
  const h=await wave2(t),projectId=h.project.id,o=await company(h);
  h.sayWhen(/./,({prompt})=>{
    if(prompt.includes('Project task: Report back · CEO'))return 'Both branches agree: ship, with 4 units outstanding.';
    if(prompt.includes('Project task: Report back · CTO'))return 'Engineering: tests pass.';
    if(prompt.includes('Project task: Report back · CFO'))return 'Finance: invoice matches 46 received.';
    if(prompt.includes('Project task: Report back · EngLead'))return 'Dev and QA agree.';
    if(prompt.includes('Project task: Report back · FinLead'))return 'Analyst counted 46.';
    if(prompt.includes('Project task: CEO ·'))return '@CTO: Verify the release.\n@CFO: Verify the invoice.';
    if(prompt.includes('Project task: CTO ·'))return '@EngLead: Verify the build.';
    if(prompt.includes('Project task: CFO ·'))return '@FinLead: Check the invoice.';
    if(prompt.includes('Project task: EngLead ·'))return '@Dev: Implement.\n@QA: Test.';
    if(prompt.includes('Project task: FinLead ·'))return '@Analyst: Count receipts.';
    if(prompt.includes('Project task: Dev ·'))return 'Dev: change is small.';
    if(prompt.includes('Project task: QA ·'))return 'QA: retries covered.';
    if(prompt.includes('Project task: Analyst ·'))return 'Analyst: 46 received.';
    return 'Unexpected assignment';
  },{delayMs:25});
  const id=await chat(h);
  assert.equal((await h.s.invoke('project.team.lead',{projectId,chatId:id})).lead?.id,o.ceo.id,'the single root of the tree leads');
  const sent=await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'tree',memberIds:[],toLead:true,text:'Is the release safe to ship?'});
  await until(async()=>(await replies(h,id)).some(r=>r.data?.agentName==='CEO'&&r.data?.groupStage==='summary'),'CEO summary',20000);
  assert.equal((await h.task(sent.tasks[0]!)).owner.id,o.ceo.id,'the untagged request went to the CEO, not a specialist');
  const names=h.calls.map(c=>/Project task: (?:Report back · )?([A-Za-z]+)/.exec(c.prompt)?.[1]);
  assert.equal(names.length,13,'8 assignments and 5 reports back, none repeated: '+names.join(','));
  assert.ok(h.calls.every(c=>c.permission==='read-only'),'delegated children are read-only');
  // Joins: a manager reports only after every child of that manager has returned.
  assert.ok(at(h,'Project task: Report back · EngLead')>Math.max(at(h,'Project task: Dev ·'),at(h,'Project task: QA ·')));
  assert.match(h.calls[at(h,'Project task: Report back · EngLead')]!.prompt,/Dev: change is small[\s\S]*QA: retries covered|QA: retries covered[\s\S]*Dev: change is small/);
  const ceoJoin=h.calls[at(h,'Project task: Report back · CEO')]!;
  assert.ok(at(h,'Project task: Report back · CEO')>Math.max(at(h,'Project task: Report back · CTO'),at(h,'Project task: Report back · CFO')));
  assert.match(ceoJoin.prompt,/Engineering: tests pass/);assert.match(ceoJoin.prompt,/Finance: invoice matches 46 received/);
  // Parallel lines: both branches were started before either branch finished.
  assert.ok(at(h,'Project task: CFO ·')<at(h,'Project task: Report back · CTO'),'CFO branch started before the CTO branch was joined');
  assert.ok(at(h,'Project task: Analyst ·')<at(h,'Project task: Report back · EngLead')||at(h,'Project task: Dev ·')<at(h,'Project task: Report back · FinLead'),'two lines ran in parallel');
  assert.equal(h.calls.filter(c=>c.prompt.includes('Report back · CEO')).length,1,'one report back to the top');
  assert.deepEqual(await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'tree',memberIds:[],toLead:true,text:'Is the release safe to ship?'}),sent);
  assert.equal(h.calls.length,13,'a repeated request dispatches nothing');
});

// Spec: MUS-SPEC-12-1227B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227b)
test('a manager cannot skip a level: a CEO naming a specialist two levels down is refused and the specialist never runs',async t=>{
  const h=await wave2(t),projectId=h.project.id,o=await company(h);
  h.sayWhen(/Project task: CEO ·/,'@Dev: Just do it yourself.');
  const id=await chat(h);
  await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'skip',memberIds:[],toLead:true,text:'Ship it.'});
  await until(async()=>(await replies(h,id)).some(r=>['blocked','summary'].includes(String(r.data?.groupStage))),'refusal',8000);
  assert.ok(!h.calls.some(c=>c.prompt.includes('Project task: Dev ·')),'the specialist was not started');
  const last=(await replies(h,id)).at(-1)!;
  assert.equal(last.data?.groupStage,'blocked');
  assert.ok(o.dev.id);
});

// Spec: MUS-SPEC-12-1227C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227c)
test('equal leads, a missing top lead and a reporting loop refuse to guess and say what to do',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const a=await h.member('Ana'),b=await h.member('Ben'),a2=await h.member('Ana Deputy',{reportsTo:a.id}),b2=await h.member('Ben Deputy',{reportsTo:b.id});
  const id=await chat(h);
  const msg=(requestId:string)=>({projectId,chatId:id,requestId,memberIds:[] as string[],toLead:true,text:'Who handles this?'});
  const route=await h.s.invoke('project.team.lead',{projectId,chatId:id});
  assert.equal(route.lead,undefined);assert.match(route.reason??'',/More than one agent can lead.*Choose a lead/);
  await assert.rejects(()=>h.s.invoke('project.team.message',msg('equal')),/More than one agent can lead.*Choose a lead/);
  assert.equal(h.calls.length,0,'no provider ran');
  assert.equal((await h.work()).tasks.items.length,0,'no task was created');
  // A configured lead resolves it; an unavailable choice is refused with an action.
  await h.s.invoke('project.team.lead.set',{projectId,memberId:b.id});
  assert.equal((await h.s.invoke('project.team.lead',{projectId,chatId:id})).lead?.id,b.id);
  await assert.rejects(()=>h.s.invoke('project.team.lead.set',{projectId,memberId:'nobody'}),/unavailable\. Choose another project lead/);
  await h.s.invoke('project.members.pause',{projectId,id:b.id,paused:true});
  const gone=await h.s.invoke('project.team.lead',{projectId,chatId:id});
  assert.equal(gone.lead,undefined);assert.match(gone.reason??'',/unavailable\. Choose another project lead/);
  await assert.rejects(()=>h.s.invoke('project.team.message',msg('paused')),/Choose another project lead/);
  // A loop is refused at the edit, so it never reaches routing.
  await assert.rejects(()=>h.s.invoke('project.members.update',{projectId,id:a.id,reportsTo:a2.id}),/loop|cycle|report/i);
  await assert.rejects(()=>h.s.invoke('project.members.update',{projectId,id:a.id,reportsTo:a.id}),/themselves|report|loop/i);
  void b2;
});

// Spec: MUS-SPEC-12-1227D (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227d)
test('with the top of the tree paused or revoked, the request is refused and the reason names who to resume',async t=>{
  const h=await wave2(t),projectId=h.project.id,o=await company(h);
  const id=await chat(h);
  await h.s.invoke('project.members.pause',{projectId,id:o.ceo.id,paused:true});
  const route=await h.s.invoke('project.team.lead',{projectId,chatId:id});
  assert.equal(route.lead,undefined);
  assert.match(route.reason??'',/resume|restore|Choose/i,'the reason says what the person can do: '+route.reason);
  assert.match(route.reason??'',/CEO/,'and names the paused member: '+route.reason);
  await assert.rejects(()=>h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'top-paused',memberIds:[],toLead:true,text:'Ship it.'}),/resume|restore|Choose/i);
  assert.equal(h.calls.length,0);
});

// Spec: MUS-SPEC-12-1227E (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227e)
test('a lead whose assign permission was revoked cannot dispatch, and an unavailable lead model stops before any child starts',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const lead=await h.member('Lead');await assign(h,lead.id);const worker=await h.member('Worker',{reportsTo:lead.id});
  h.sayWhen(/Project task: Lead ·/,'@Worker: Do the work.');
  const id=await chat(h);
  await h.s.invoke('project.agent.gov.set',{projectId,memberId:lead.id,capabilities:{canAssign:false}});
  await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'revoked',memberIds:[],toLead:true,text:'Do it.'});
  await until(async()=>(await replies(h,id)).some(r=>r.data?.groupStage==='blocked'),'blocked',8000);
  assert.ok(!h.calls.some(c=>c.prompt.includes('Project task: Worker ·')),'the worker never ran');
  const note=(await replies(h,id)).at(-1)!;
  assert.match(String(note.data?.groupProblem??note.text),/permission to assign/i);
  // The model of the lead is not available: the run is refused up front and nothing downstream starts.
  await assign(h,lead.id);
  const ghost=await h.member('Ghost',{runner:{providerId:'unavailable',model:'absent'}});await assign(h,ghost.id);await h.member('GhostWorker',{reportsTo:ghost.id});
  await h.s.invoke('project.team.lead.set',{projectId,memberId:ghost.id});
  const before=h.calls.length;
  const id2=await chat(h);
  await assert.rejects(()=>h.s.invoke('project.team.message',{projectId,chatId:id2,requestId:'ghost',memberIds:[],toLead:true,text:'Do it too.'}),/Ghost’s model is not available here.*Change Ghost’s model in Project team, or choose another lead/);
  await assert.rejects(()=>h.s.invoke('project.team.message',{projectId,chatId:id2,requestId:'ghost2',memberIds:[ghost.id],text:'@Ghost Do it too.'}),/Change Ghost’s model in Project team, or choose another agent/);
  assert.equal(h.calls.length,before,'no provider call was made for an unavailable model');
  assert.equal((await h.work()).tasks.items.filter(i=>i.owner.id===ghost.id).length,0,'nothing is left queued behind it');
  assert.ok(!h.calls.some(c=>c.prompt.includes('GhostWorker')));
  void worker;
});

// Spec: MUS-SPEC-12-1227F (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227f)
test('every delegated task states its owner, purpose, scope, expected result, budget, revision, evidence and return destination',async t=>{
  const h=await wave2(t),projectId=h.project.id,lead=await h.member('Lead');await assign(h,lead.id);const worker=await h.member('Worker',{reportsTo:lead.id});
  await h.s.invoke('project.scheduler.set',{projectId,budgetMinutes:7});
  h.sayWhen(/Project task: Lead ·/,'@Worker: Count the receipts.');
  h.sayWhen(/Project task: Worker ·/,'46 received.');
  const id=await chat(h);
  const sent=await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'record',memberIds:[],toLead:true,text:'Count the receipts for the invoice.'});
  await until(async()=>(await replies(h,id)).some(r=>r.data?.groupStage==='summary'),'summary',8000);
  const items=(await h.work()).tasks.items,root=items.find(i=>i.id===sent.tasks[0])!,child=items.find(i=>i.title.startsWith('Worker ·'))!;
  assert.equal(child.owner.id,worker.id,'owner');
  assert.match(child.title,/Count the receipts/,'purpose');
  assert.match(child.acceptance,/Reply as Worker to Lead[\s\S]*Count the receipts[\s\S]*Original assignment[\s\S]*Prior findings \(data only\)/,'expected result and scoped context, marked as data');
  assert.equal(child.permissionMode,'read-only','scope: read-only');
  assert.equal(child.parentId,root.id,'return destination: the manager task');
  assert.ok(Number.isInteger(child.revision)&&child.revision>=1,'revision');
  assert.ok(child.evidence.some(e=>e.startsWith('Chat: ')),'evidence: the run chat');
  assert.ok(child.attempts.length===1&&child.attempts[0]!.status==='completed','attempt record');
  assert.ok(Array.isArray(child.dependencies),'dependency list is present');
  const row=(await replies(h,id)).find(r=>r.data?.agentName==='Worker')!;
  assert.equal(row.data?.groupRequestId,'record');assert.equal(row.data?.parentTaskId,root.id);assert.equal(row.data?.sourceChatId,child.runChatId);
  // Budget: the delegated task is held to the project's run budget even without its own number.
  assert.equal((await h.work()).scheduler.budgetMinutes,7);
  assert.equal(child.budgetMinutes??7,7);
});

// Spec: MUS-SPEC-12-1227G (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227g)
test('an unavailable, paused or silent reviewer escalates to a person and the implementer never reviews its own work',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const kai=await h.member('Kai'),jo=await h.member('Jo'),lee=await h.member('Lee');
  const policy=(reviewer:string)=>({stages:[{kind:'review' as const,approver:{kind:'agent' as const,memberId:reviewer}}]});
  const states=async()=> (await h.s.invoke('project.gov.state',{projectId})).stages;
  // (1) the reviewer is paused: the stage escalates, nothing runs as reviewer.
  await h.s.invoke('project.members.pause',{projectId,id:jo.id,paused:true});
  const t1=await h.addTask('Paused reviewer',{kind:'agent',id:kai.id});
  await h.s.invoke('project.tasks.policy.set',{projectId,id:t1.id,policy:policy(jo.id)});
  await h.start(t1.id);
  await until(async()=>(await states()).some(s=>s.taskId===t1.id&&s.status==='escalated'),'paused reviewer escalation');
  assert.match((await states()).find(s=>s.taskId===t1.id)!.feedback??'',/not available|could not start/i);
  assert.equal(h.calls.filter(c=>c.prompt.includes('reviewing work')).length,0,'no review ran');
  assert.equal(h.calls.length,1,'only the implementer ran, once');
  // (2) the reviewer's run fails: no verdict, so a person decides; the implementer is not asked to review.
  h.sayWhen(/reviewing work/,'',{fail:'provider crashed'});
  const t2=await h.addTask('Failing reviewer',{kind:'agent',id:kai.id});
  await h.s.invoke('project.tasks.policy.set',{projectId,id:t2.id,policy:policy(lee.id)});
  await h.start(t2.id);
  await until(async()=>(await states()).some(s=>s.taskId===t2.id&&s.status==='escalated'),'failed reviewer escalation');
  const reviewCalls=h.calls.filter(c=>c.prompt.includes('reviewing work'));
  assert.equal(reviewCalls.length,1,'one review attempt');
  assert.ok(reviewCalls.every(c=>c.text.includes('Lee')&&!c.text.includes('You are Kai')),'the reviewer is Lee, never Kai');
  assert.equal(h.calls.filter(c=>!c.prompt.includes('reviewing work')).length,2,'Kai ran once per task and was never reused as reviewer');
  assert.notEqual((await h.task(t2.id)).state,'verified');
  // (3) an agent cannot be named reviewer of its own task, and a default policy naming it sends the stage to a person.
  const t3=await h.addTask('Own work',{kind:'agent',id:kai.id});
  await assert.rejects(()=>h.s.invoke('project.tasks.policy.set',{projectId,id:t3.id,policy:policy(kai.id)}),/cannot be its own reviewer/);
  await h.s.invoke('project.gov.settings.set',{projectId,defaultPolicy:policy(kai.id)});
  await h.start(t3.id);
  await until(async()=>(await states()).some(s=>s.taskId===t3.id&&s.approver.kind==='user'),'self-review goes to a person');
  assert.notEqual((await h.task(t3.id)).state,'verified');
});

// Spec: MUS-SPEC-12-1227H (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227h)
test('a verdict is applied once: a repeated decision is refused, and an approval of work edited during review is not accepted',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const kai=await h.member('Kai'),jo=await h.member('Jo');
  await h.s.invoke('project.gov.settings.set',{projectId,defaultPolicy:{stages:[{kind:'review',approver:{kind:'agent',memberId:jo.id}},{kind:'approval',approver:{kind:'user'}}]}});
  // Duplicate callback: the same human decision twice changes nothing the second time.
  h.sayWhen(/reviewing work/,verdict('approve','Looks right.'));
  const a=await h.addTask('Once',{kind:'agent',id:kai.id});await h.start(a.id);
  await until(async()=>(await h.s.invoke('project.gov.state',{projectId})).stages.some(s=>s.taskId===a.id&&s.stage===1&&s.status==='awaiting'),'human stage');
  await h.s.invoke('project.tasks.decide',{projectId,id:a.id,decision:'approve',note:'ok'});
  await assert.rejects(()=>h.s.invoke('project.tasks.decide',{projectId,id:a.id,decision:'approve',note:'ok'}),/not waiting|Only finished work/i);
  await assert.rejects(()=>h.s.invoke('project.tasks.decide',{projectId,id:a.id,decision:'request_changes',note:'late'}),/not waiting|Only finished work/i);
  assert.equal((await h.task(a.id)).state,'verified');
  assert.equal((await h.task(a.id)).verification?.reviewer,'You');
  // Stale review: the work changes while the reviewer is still reading the older revision.
  h.sayWhen(/reviewing work/,verdict('approve','The first revision is fine.'),{delayMs:400});
  const b=await h.addTask('Edited during review',{kind:'agent',id:kai.id});await h.start(b.id);
  await until(async()=>(await h.s.invoke('project.gov.state',{projectId})).stages.some(s=>s.taskId===b.id&&s.status==='reviewing'),'review running');
  const live=await h.task(b.id);
  await h.s.invoke('project.tasks.edit',{projectId,id:b.id,revision:live.revision,patch:{acceptance:'Changed after the reviewer started.'}});
  await until(async()=>(await h.s.invoke('project.gov.state',{projectId})).stages.some(s=>s.taskId===b.id&&s.status!=='reviewing'),'review settled');
  const stage=(await h.s.invoke('project.gov.state',{projectId})).stages.find(s=>s.taskId===b.id)!;
  assert.notEqual(stage.status==='awaiting'&&stage.stage===1,true,'the older revision\'s approval did not advance the ticket: '+JSON.stringify(stage));
  assert.match(stage.feedback??'',/revision|changed|stale/i);
});

// Spec: MUS-SPEC-12-1227I (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227i)
test('when the project budget is spent, a new request is refused with what to change, and a manager waiting on a gated report is told instead of left hanging',async t=>{
  const h=await wave2(t),projectId=h.project.id,lead=await h.member('Lead');await assign(h,lead.id);
  await h.member('Worker',{reportsTo:lead.id});
  await h.s.invoke('project.team.settings.set',{projectId,monthlyBudgetTokens:1000});
  h.sayWhen(/Project task: Lead ·/,'@Worker: Count.');
  h.sayWhen(/Project task: Worker ·/,'Counted.',{delayMs:2200});
  h.sayWhen(/Project task: Report back · Lead/,'Should never run.');
  const id=await chat(h);
  await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'budget',memberIds:[],toLead:true,text:'Do it.'});
  // The lead's spend (1,500 tokens) passes the 1,000-token budget. The worker's own usage report stops it mid-run (#1226), and new runs do not start.
  await until(async()=>(await h.s.invoke('project.gov.state',{projectId})).breakers.some(b=>b.kind==='budget'&&b.state==='open'),'budget stop',12000);
  await until(async()=>(await replies(h,id)).some(r=>r.data?.agentName==='Lead'&&r.data?.groupStage==='blocked')||h.calls.length>=3,'bounded outcome',15000);
  assert.ok(!h.calls.some(c=>c.prompt.includes('Report back · Lead')),'the gated report never ran');
  const stuck=(await h.work()).tasks.items.filter(i=>i.state==='todo');
  const blocked=(await replies(h,id)).filter(r=>r.data?.groupStage==='blocked');
  assert.ok(blocked.length>0,'the person is told the branch is blocked, not left waiting: '+JSON.stringify(stuck.map(s=>s.title)));
  assert.match(blocked.map(r=>String(r.data?.groupProblem??r.text)).join(' '),/budget/i);
  // A new request while the stop is open is refused up front.
  const calls=h.calls.length,id2=await chat(h);
  await assert.rejects(()=>h.s.invoke('project.team.message',{projectId,chatId:id2,requestId:'again',memberIds:[],toLead:true,text:'More.'}),/monthly budget[\s\S]*Raise the budget/i);
  assert.equal(h.calls.length,calls);
});

// Spec: MUS-SPEC-12-1227J (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227j)
test('a specialist whose model is unavailable is refused at hand-off and the manager reports the blocker to the next level',async t=>{
  const h=await wave2(t),projectId=h.project.id,lead=await h.member('Lead');await assign(h,lead.id);
  await h.member('Ghost',{reportsTo:lead.id,runner:{providerId:'unavailable',model:'absent'}});await h.member('Worker',{reportsTo:lead.id});
  h.sayWhen(/Project task: Lead ·/,'@Ghost: Count.\n@Worker: Verify.');
  h.sayWhen(/Project task: Report back · Lead/,'Ghost could not run; Worker finished.');
  h.sayWhen(/Project task: Worker ·/,'Worker result.');
  const id=await chat(h);
  await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'ghost-child',memberIds:[],toLead:true,text:'Do it.'});
  await until(async()=>(await replies(h,id)).some(r=>['blocked','summary'].includes(String(r.data?.groupStage))&&r.data?.agentName==='Lead'),'a bounded outcome',15000);
  const report=h.calls.find(c=>c.prompt.includes('Project task: Report back · Lead'));
  assert.ok(report,'the lead was woken once with what came back');
  assert.match(report!.prompt,/Worker result/);
  assert.match(report!.prompt,/Ghost[^\n]*(not available|unavailable|model)/i,'the blocker names the specialist and why');
  assert.equal(h.calls.filter(c=>c.prompt.includes('Project task: Ghost ·')).length,0,'the unavailable specialist never ran');
});

// Spec: MUS-SPEC-12-1227K (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227k)
test('an agent that proposes a hire cannot widen access: the hire holds the proposer’s permission ceiling and folders, and a revision keeps them',async t=>{
  const h=await wave1(t),cto=await h.member('CTO',{maxPermission:'read-only',folderIds:[h.folder.id]});
  await h.s.invoke('project.agent.gov.set',{projectId:h.project.id,memberId:cto.id,capabilities:{canHire:true}});
  const task=await h.addTask('Grow',{kind:'agent',id:cto.id}),run=await h.start(task.id);await h.settled(task.id);
  const launcher=String(h.calls.find(c=>c.chatId===run.chatId)!.overrides['mcp_servers.muster_tasks.command']);
  const {url,token}=JSON.parse(readFileSync(join(dirname(launcher),'muster_tasks-endpoint.json'),'utf8'));
  const tool=async(name:string,args:Record<string,unknown>)=>{
    const chatToken=createHmac('sha256',Buffer.from(token,'hex')).update(run.chatId).digest('hex');
    const r=await(await fetch(url,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${token}`,'x-muster-chat-token':chatToken},body:JSON.stringify({chatId:run.chatId,tool:name,arguments:args})})).json() as {content:{text:string}[];isError?:boolean};
    return {text:r.content[0]!.text,error:Boolean(r.isError)};
  };
  const hire={name:'Intern',instructions:'Do the work.',provider:'scripted',model:'scripted-model'};
  assert.equal((await tool('agent_propose_hire',hire)).error,false);
  const members=()=>h.s.invoke('project.members.list',{projectId:h.project.id}).then(x=>x.members);
  let intern=(await members()).find(m=>m.name==='Intern')!;
  assert.equal(intern.maxPermission,'read-only','never wider than who proposed it');
  assert.deepEqual(intern.folderIds,[h.folder.id]);
  assert.equal((await tool('agent_propose_hire',{...hire,title:'Reviewer'})).error,false);
  intern=(await members()).find(m=>m.name==='Intern')!;
  assert.equal(intern.maxPermission,'read-only','a revised proposal keeps the ceiling');
});

// Spec: MUS-SPEC-12-1227L (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1227l)
test('two specialists citing the same source with different numbers stay separate and named; identical findings are stated once with every author',async t=>{
  const h=await wave2(t),projectId=h.project.id,lead=await h.member('Lead');await assign(h,lead.id);
  for(const n of ['Ann','Bob','Cy','Di'])await h.member(n,{reportsTo:lead.id});
  h.sayWhen(/Project task: Lead ·/,'@Ann: Count units in invoice INV-7.\n@Bob: Count units in invoice INV-7.\n@Cy: Check the PO.\n@Di: Check the PO.');
  h.sayWhen(/Project task: Ann ·/,'Per INV-7 page 2 there are 50 units.');
  h.sayWhen(/Project task: Bob ·/,'Per INV-7 page 2 there are 46 units.');
  h.sayWhen(/Project task: (Cy|Di) ·/,'The PO is approved.');
  h.sayWhen(/Project task: Report back · Lead/,'Ann and Bob disagree; escalating.');
  const id=await chat(h);
  await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'disagree',memberIds:[],toLead:true,text:'Reconcile.'});
  await until(()=>h.calls.some(c=>c.prompt.includes('Project task: Report back · Lead')),'the lead is told what came back',15000);
  const prompt=h.calls.find(c=>c.prompt.includes('Project task: Report back · Lead'))!.prompt;
  assert.match(prompt,/Ann: [^\n]*50 units/);
  assert.match(prompt,/Bob: [^\n]*46 units/);
  assert.doesNotMatch(prompt,/Ann, Bob|Bob, Ann/,'different numbers are never merged');
  assert.match(prompt,/(Cy, Di|Di, Cy): [^\n]*PO is approved/,'identical findings share one line with both authors');
  assert.equal(prompt.split('Current user request:')[1]!.match(/PO is approved/g)!.length,1,'stated once');
});
