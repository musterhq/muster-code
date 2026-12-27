import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createAgentService} from '../src/runtime/service.ts';
import {type ProviderAdapter} from '../src/runtime/provider.ts';
/** A fixture model id: tests never depend on a particular provider's catalog. */
const MODEL='fixture-model';

// Exercises the richer project.tasks.dispatch path (used by both the "Run in agent chat" button and the
// scheduler), as distinct from the legacy project.tasks.start covered in project-task-run.test.ts.
test('project.tasks.dispatch never exceeds the Project scheduler permission mode (PRJ-13)',async t=>{
 const dataDir=await mkdtemp(join(tmpdir(),'muster-project-dispatch-')),folderPath=join(dataDir,'source');await mkdir(folderPath);
 const provider:ProviderAdapter={info:()=>[{id:'hybrow',name:'Hybrow',available:true,identityMasked:'configured',models:[{id:MODEL,name:MODEL}]}],stop:async()=>true,dispose(){},async run(){return {status:'completed',finalMessage:'done'}}};
 const service=createAgentService({dataDir,provider,onEvent(){}});
 t.after(async()=>{await service.dispose();await rm(dataDir,{recursive:true,force:true})});
 const folder=await service.invoke('folder.add',{path:folderPath});
 const project=await service.invoke('project.create',{name:'Clamp',goal:'',folderIds:[folder.id]});
 await service.invoke('project.scheduler.set',{projectId:project.id,permissionMode:'read-only'});

 // A task asking for more access than the Project allows is clamped down to the Project's mode.
 const overreaching=await service.invoke('project.tasks.add',{projectId:project.id,title:'Wants full access',acceptance:'',dependencies:[],permissionMode:'full'});
 const dispatchedOverreaching=await service.invoke('project.tasks.dispatch',{projectId:project.id,id:overreaching.id,revision:overreaching.revision});
 const chatOverreaching=(await service.invoke('app.snapshot',undefined)).chats.find(c=>c.id===dispatchedOverreaching.chatId)!;
 assert.equal(chatOverreaching.permissionMode,'read-only','a task-level override is clamped to the Project scheduler mode');

 // A task with a stricter override than the Project keeps its own, narrower mode.
 const stricter=await service.invoke('project.tasks.add',{projectId:project.id,title:'Prefers read-only',acceptance:'',dependencies:[],permissionMode:'read-only'});
 await service.invoke('project.scheduler.set',{projectId:project.id,permissionMode:'full',acknowledgeFullAccess:true});
 const dispatchedStricter=await service.invoke('project.tasks.dispatch',{projectId:project.id,id:stricter.id,revision:stricter.revision});
 const chatStricter=(await service.invoke('app.snapshot',undefined)).chats.find(c=>c.id===dispatchedStricter.chatId)!;
 assert.equal(chatStricter.permissionMode,'read-only','a stricter task-level override is never loosened by the Project mode');
});

// Spec: MUS-SPEC-12-982B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-982b)
test('a reviewed task cannot start after its owner changed',async t=>{
  const {wave1}=await import('./wave1-harness.ts');
  const h=await wave1(t), first=await h.member('Editor'), second=await h.member('Reviewer');
  const task=await h.addTask('Check release notes',{kind:'agent',id:first.id});
  const changed=await h.s.invoke('project.tasks.edit',{projectId:h.project.id,id:task.id,revision:task.revision,patch:{owner:{kind:'agent',id:second.id}}});
  await assert.rejects(h.s.invoke('paperclip.task.start',{taskId:task.id,reviewedRevision:task.revision}),/changed/i);
  assert.equal(h.calls.length,0);
  const run=await h.s.invoke('paperclip.task.start',{taskId:task.id,reviewedRevision:changed.revision});
  await h.settled(task.id);
  assert.notEqual(run.worktree,h.repo);
  assert.equal(h.calls.length,1);
  assert.equal((await h.task(task.id)).runChatId,run.chatId);
});

// Spec: MUS-SPEC-12-984A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-984a)
test('a task approval has one live identity from Inbox to decision and becomes a review',async t=>{
  const {wave1}=await import('./wave1-harness.ts');
  const {buildActivity}=await import('../src/renderer/inboxModel.ts');
  const h=await wave1(t), agent=await h.member('Reviewer');
  const task=await h.addTask('W1-APPROVE: echo check',{kind:'agent',id:agent.id});
  const run=await h.start(task.id);
  const timeline=async()=> (await h.s.invoke('chat.timeline',{id:run.chatId})).items;
  const request=await h.until(async()=> (await timeline()).find(i=>i.kind==='approval'&&i.status==='pending'),'approval');
  const snapshot=await h.s.invoke('paperclip.snapshot',{refresh:true});
  const row=snapshot.inbox.find(i=>i.taskId===task.id)!;
  assert.equal(row.kind,'approval');
  assert.equal(row.requestId,request.id);
  assert.equal(row.approvalId,undefined,'local decisions never use the server approval action');
  const activity=buildActivity(await h.s.invoke('app.snapshot',undefined),snapshot).filter(i=>i.taskId===task.id||i.action.kind==='chat'&&i.action.chatId===run.chatId);
  assert.equal(activity.length,1);
  assert.deepEqual(activity[0].action,{kind:'task',taskId:task.id,requestId:request.id});
  const get=()=>h.s.invoke('project.tasks.get',{projectId:h.project.id,id:task.id});
  assert.equal((await get()).waitingChatId,run.chatId);
  const card=(await h.s.invoke('paperclip.task',{id:task.id})).cards.find(c=>c.kind==='needs'&&c.pending?.id===request.id);
  assert.ok(card && card.id==='needs:'+request.id);
  await h.s.invoke('approval.respond',{id:request.id,approved:true});
  await h.settled(task.id);
  assert.equal((await get()).waitingChatId,null);
  const after=(await h.s.invoke('paperclip.snapshot',{refresh:true})).inbox.filter(i=>i.taskId===task.id);
  assert.equal(after.length,1);
  assert.equal(after[0].kind,'review');
  assert.equal(after[0].requestId,undefined);
  assert.equal((await timeline()).filter(i=>i.kind==='approval'&&i.status==='pending').length,0);
});

// Spec: MUS-SPEC-12-1140B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1140b)
test('a source-scoped agent starts only its own delegated task worktree',async t=>{
 const {wave2}=await import('./wave2-harness.ts');
 const h=await wave2(t),projectId=h.project.id;
 const m=await h.member('Writer',{folderIds:[h.folder.id],maxPermission:'workspace'});
 const task=await h.addTask('Draft release notes',{kind:'agent',id:m.id});
 const run=await h.s.invoke('paperclip.task.start',{taskId:task.id,reviewedRevision:task.revision});
 await h.settled(task.id);
 assert.notEqual(run.worktree,h.repo);
 assert.equal(h.calls[0]!.cwd,run.worktree);
 const other=await h.addTask('Different task',{kind:'agent',id:m.id});
 const folderId=(await h.s.invoke('app.snapshot',undefined)).chats.find(c=>c.id===run.chatId)!.folderId!;
 await assert.rejects(h.s.invoke('project.tasks.dispatch',{projectId,id:other.id,revision:other.revision,folderId}),/no access/);
 await h.s.invoke('project.members.update',{projectId,id:m.id,folderIds:[]});
 await assert.rejects(h.s.invoke('paperclip.task.start',{taskId:other.id,reviewedRevision:other.revision}),/no access/);
 assert.equal(h.calls.length,1);
});

// Spec: MUS-SPEC-12-1140C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1140c)
test('automatic project work uses a separate checkout for each agent ticket',async t=>{
 const {wave2,until}=await import('./wave2-harness.ts');
 const h=await wave2(t),projectId=h.project.id;
 const m=await h.member('Editor',{folderIds:[h.folder.id],maxPermission:'workspace'});
 await h.s.invoke('project.team.settings.set',{projectId,maxActiveAgents:2});
 await h.s.invoke('project.scheduler.set',{projectId,autoDispatch:true,concurrency:2,permissionMode:'workspace'});
 const mine=await h.addTask('Wait for owner',{kind:'user',id:'local'});
 const a=await h.addTask('Write A',{kind:'agent',id:m.id});
 const b=await h.addTask('Write B',{kind:'agent',id:m.id});
 await until(()=>h.calls.length>=2,'two assigned tickets',12000);
 await h.settled(a.id);await h.settled(b.id);
 assert.equal((await h.task(mine.id)).state,'todo');
 assert.equal(h.calls.length,2);
 assert.ok(h.calls.every(c=>c.cwd!==h.repo));
 assert.equal(new Set(h.calls.map(c=>c.cwd)).size,2);
});
