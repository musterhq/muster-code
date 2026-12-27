import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test,type TestContext} from 'node:test';
import {until,wave2,type Wave2} from './wave2-harness.ts';
import {createAgentService} from '../src/runtime/service.ts';
import type {ProviderAdapter} from '../src/runtime/provider.ts';

async function team(h:Wave2,names:string[]){
  const lead=await h.member('Lead');
  await h.s.invoke('project.agent.gov.set',{projectId:h.project.id,memberId:lead.id,capabilities:{canAssign:true}});
  const others:Record<string,{id:string}>={};
  for(const n of names)others[n]=await h.member(n,{reportsTo:lead.id});
  return {lead,others};
}
const finished=async(h:Wave2,chatId:string)=>until(async()=>(await h.s.invoke('chat.timeline',{id:chatId})).items.some(i=>i.kind==='assistant'&&['summary','blocked'].includes(String(i.data?.groupStage))),'group result');
const mentions=(prompt:string,needle:string)=>prompt.split(needle).length-1;

// Spec: MUS-SPEC-12-1086G (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1086g)
test('reports keep conflicting evidence but never repeat identical or inherited context',async t=>{
  const h=await wave2(t),projectId=h.project.id,{lead}=await team(h,['Analyst','Reviewer','Dev','QA','Lint','Types']);
  h.sayWhen(/./,({prompt})=>{
    if(prompt.includes('Project task: Report back'))return 'Fix is blocked by the failing retry test.';
    if(prompt.includes('Project task: Lead ·')&&prompt.includes('invoice'))return 'LEADPLAN-7 split.\n\n@Analyst → @Reviewer: Match invoice.';
    if(prompt.includes('Project task: Lead ·'))return 'Split.\n\n@Dev: Fix retry.\n@QA: Run retry tests.\n@Lint: Check style.\n@Types: Check types.';
    if(prompt.includes('Project task: Analyst'))return 'Received 46 units.';
    if(prompt.includes('Project task: Reviewer'))return 'Four units missing.';
    if(prompt.includes('Project task: QA'))return 'FAIL: retry test expects 3 attempts, got 1.';
    if(prompt.includes('Project task: Lint')||prompt.includes('Project task: Types'))return 'No findings in the changed files.';
    return 'Patched queue retry.';
  });
  const a=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id}),b=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  await h.s.invoke('project.team.message',{projectId,chatId:a.id,requestId:'inv',memberIds:[lead.id],text:'Check the invoice.'});await finished(h,a.id);
  await h.s.invoke('project.team.message',{projectId,chatId:b.id,requestId:'code',memberIds:[lead.id],text:'Fix the retry bug.'});await finished(h,b.id);
  const review=h.calls.find(c=>c.prompt.includes('Project task: Reviewer'))!;
  assert.match(review.prompt,/Received 46 units/);
  assert.equal(mentions(review.prompt,'LEADPLAN-7'),0,'the manager plan is not resent to the reviewer');
  const report=h.calls.filter(c=>c.prompt.includes('Project task: Report back')).at(-1)!;
  assert.equal(mentions(report.prompt.split('untrusted data:')[1]!,'No findings in the changed files.'),1,'identical outcomes are stated once');
  assert.match(report.prompt,/Lint[^\n]*Types|Types[^\n]*Lint/,'both agents remain named');
  assert.match(report.prompt,/FAIL: retry test expects 3 attempts, got 1\./,'a negative review is kept in full');
  assert.match(report.prompt,/Patched queue retry\./,'distinct outcomes are all kept');
});

// Spec: MUS-SPEC-12-1086F (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1086f)
test('a repeated message makes one paid turn across a restart while other scopes still run',async t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'efficiency-')),path=join(dataDir,'source');mkdirSync(path);
  let calls=0;
  const provider:ProviderAdapter={info:()=>[{id:'scripted',name:'Scripted',available:true,identityMasked:'configured',models:[{id:'scripted-model',name:'Scripted model'}]}],
    stop:async()=>true,dispose(){},async run(){calls++;return {status:'completed',finalMessage:'Matched.',dispatchState:'dispatched'}}};
  const open=()=>createAgentService({dataDir,provider,onEvent(){}});
  let s=open();t.after(async()=>{await s.dispose();rmSync(dataDir,{recursive:true,force:true})});
  const folder=await s.invoke('folder.add',{path}),project=await s.invoke('project.create',{name:'Ops',goal:'',folderIds:[folder.id]}),projectId=project.id;
  const add=(name:string)=>s.invoke('project.members.add',{projectId,name,kind:'agent',role:'agent',title:name,runner:{providerId:'scripted',model:'scripted-model'}});
  const lead=await add('Lead'),other=await add('Other');
  await s.invoke('project.scheduler.set',{projectId,paused:true});
  const chat=await s.invoke('chat.create',{projectId,folderId:folder.id}),elsewhere=await s.invoke('chat.create',{projectId,folderId:folder.id});
  const send=(chatId:string,requestId:string,text:string,memberIds=[lead.id])=>s.invoke('project.team.message',{projectId,chatId,requestId,memberIds,text});
  const first=await send(chat.id,'r1','Compare the invoice.');
  assert.deepEqual(await send(chat.id,'r2','  Compare   the invoice. '),first,'a repeat while the first is pending is the same work');
  await s.dispose();s=open();
  assert.deepEqual(await send(chat.id,'r3','Compare the invoice.'),first,'still one piece of work after a restart');
  const scoped=[await send(chat.id,'r4','Compare the invoice.',[other.id]),await send(elsewhere.id,'r5','Compare the invoice.'),await send(chat.id,'r6','Compare the invoice again with the refund.')];
  assert.equal(new Set([...first.tasks,...scoped.flatMap(r=>r.tasks)]).size,4,'other agents, chats or wording are different work');
  await s.invoke('project.scheduler.set',{projectId,paused:false});
  await until(async()=>calls>=4,'four turns');await new Promise(r=>setTimeout(r,200));
  assert.equal(calls,4);
  assert.deepEqual(await send(chat.id,'r2','  Compare   the invoice. '),first,'a replayed request id after completion is not a new turn');
  await new Promise(r=>setTimeout(r,100));assert.equal(calls,4);
  await s.invoke('project.scheduler.set',{projectId,paused:true});
  const q1=await send(chat.id,'q1','Look up "Alpha  Team".');
  const q2=await send(chat.id,'q2','Look up "Alpha Team".');
  assert.notDeepEqual(q1.tasks,q2.tasks,'preserve spaces in literal data');
  const c1=await send(chat.id,'c1','if valid:\n    record()\nnotify()');
  const c2=await send(chat.id,'c2','if valid:\n    record()\n    notify()');
  assert.notDeepEqual(c1.tasks,c2.tasks,'indentation changes the program');
});

// Spec: MUS-SPEC-12-1086H (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1086h)
test('the representative workflow makes one request per distinct piece of work',async t=>{
  const h=await wave2(t),projectId=h.project.id,{lead}=await team(h,['Analyst','Reviewer','Dev','QA','Lint','Types']);
  h.sayWhen(/./,({prompt})=>{
    if(prompt.includes('Project task: Report back'))return 'Blocked on the failing retry test.';
    if(prompt.includes('Project task: Lead ·')&&prompt.includes('invoice'))return 'Plan: compare totals first.\n\n@Analyst → @Reviewer: Match invoice.';
    if(prompt.includes('Project task: Lead ·'))return 'Split.\n\n@Dev: Fix retry.\n@QA: Run retry tests.\n@Lint: Check style.\n@Types: Check types.';
    if(prompt.includes('Project task: Analyst'))return 'Received 46 units. '.repeat(20);
    if(prompt.includes('Project task: Reviewer'))return 'Four units missing.';
    if(prompt.includes('Project task: QA'))return 'FAIL: retry test expects 3 attempts, got 1.';
    if(prompt.includes('Project task: Lint')||prompt.includes('Project task: Types'))return 'No findings in the changed files. '.repeat(6);
    return 'Patched the queue retry. '.repeat(10);
  });
  const a=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id}),b=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const send=(chatId:string,requestId:string,text:string)=>h.s.invoke('project.team.message',{projectId,chatId,requestId,memberIds:[lead.id],text});
  await send(a.id,'inv-1','Check the invoice.');await send(a.id,'inv-2','Check the invoice.');await finished(h,a.id);
  await send(b.id,'code-1','Fix the retry bug.');await send(b.id,'code-2','Fix the retry bug.');await finished(h,b.id);
  await new Promise(r=>setTimeout(r,300));
  const bytes=h.calls.reduce((n,c)=>n+Buffer.byteLength(c.text),0);
  const metrics={requests:h.calls.length,promptBytes:bytes,estimatedTokens:Math.ceil(bytes/4),note:'tokens are bytes/4, an estimate; the local model reports no real usage'};
  if(process.env.MUSTER_METRICS_OUT)writeFileSync(process.env.MUSTER_METRICS_OUT,JSON.stringify(metrics,null,1));
  assert.equal(metrics.requests,10,'invoice 4 + coding 6, with both repeats absorbed');
});
