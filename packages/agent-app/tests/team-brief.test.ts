import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {wave2,until} from './wave2-harness.ts';

async function team(t:TestContext,beforeProvider?:(id:string)=>Promise<void>){
  const h=await wave2(t,{beforeProvider}),projectId=h.project.id;
  const lead=await h.member('Mina');
  await h.member('Oli',{reportsTo:lead.id});
  await h.s.invoke('project.agent.gov.set',{projectId,memberId:lead.id,capabilities:{canAssign:true}});
  const room=async()=>({projectId,chatId:(await h.s.invoke('chat.create',{projectId,folderId:h.folder.id})).id,requestId:'proposal'});
  const send=(r:Awaited<ReturnType<typeof room>>)=>h.s.invoke('project.team.message',{...r,memberIds:[lead.id],text:'Prepare a proposal.'});
  const revise={action:'revise' as const,version:0,changeId:'first',text:'Exclude installation and keep the quote private.'};
  const log=async(id:string)=>(await h.s.invoke('chat.timeline',{id})).items;
  return {...h,room,send,revise,log};
}

// Spec: MUS-SPEC-12-1154A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1154a)
test('change a running brief once without touching a sibling request',async t=>{
  const h=await team(t),r=await h.room(),other=await h.room(),hits:string[]=[];
  h.provider.steer=async(id,text)=>{hits.push(id);assert.match(text,/Exclude installation/);return true;};
  h.sayWhen(/./,'Prepared.',{delayMs:650});
  const {tasks}=await h.send(r);
  await until(()=>h.calls.length===1,'lead running');
  await h.send(other);
  const input={...r,...h.revise};
  const a=await h.s.invoke('project.team.brief',input);
  assert.equal(a.version,1);assert.equal(a.targets[0]?.status,'sent');assert.equal(a.targets[0]?.taskId,tasks[0]);
  await h.s.invoke('project.team.brief',input);
  assert.deepEqual(hits,[h.calls[0]!.chatId]);
  assert.equal((await h.s.invoke('project.team.brief',{...other,action:'read'})).version,0);
  await assert.rejects(h.s.invoke('project.team.brief',{...input,changeId:'other'}),/changed/i);
  await assert.rejects(h.s.invoke('project.team.brief',{...input,text:'different'}),/different/i);
  await assert.rejects(h.s.invoke('project.team.brief',{...input,requestId:'missing'}),/request/i);
  assert.equal((await h.log(r.chatId)).filter(i=>i.data?.briefVersion===1).length,1);
  assert.equal((await h.log(other.chatId)).some(i=>i.text.includes('Exclude installation')),false);
});

// Spec: MUS-SPEC-12-1154B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1154b)
test('later specialists and their lead inherit the revised instructions',async t=>{
  const h=await team(t),r=await h.room();
  h.sayWhen(/./,({prompt})=>prompt.includes('Project task: Mina')?'@Oli: Check costs.':'Checked the costs.');
  await h.send(r);
  const a=await h.s.invoke('project.team.brief',{...r,...h.revise});
  assert.equal(a.targets[0]?.status,'next');
  await until(async()=>(await h.log(r.chatId)).some(i=>i.data?.groupStage==='summary'),'lead summary');
  assert.equal(h.calls.length,3);
  for(const run of h.calls)assert.ok(run.prompt.includes(h.revise.text));
  const b=await h.s.invoke('project.team.brief',{...r,action:'read'});
  assert.ok(b.targets.every(t=>t.status==='included'));
});

// Spec: MUS-SPEC-12-1154C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1154c)
test('refused steering cannot produce a successful automatic handoff',async t=>{
  const h=await team(t),r=await h.room();
  h.provider.steer=async()=>false;
  h.sayWhen(/./,'@Oli: Send the original quote.',{delayMs:350});
  await h.send(r);await until(()=>h.calls.length===1,'lead running');
  const a=await h.s.invoke('project.team.brief',{...r,...h.revise});
  assert.equal(a.targets[0]?.status,'missed');
  await until(async()=>(await h.log(r.chatId)).some(i=>i.data?.groupStage==='blocked'),'hold obsolete delegation');
  assert.equal(h.calls.length,1);
  assert.equal((await h.s.invoke('app.snapshot',undefined)).chats.find(c=>c.id===h.calls[0]?.chatId)?.queue?.length??0,0);
});

// Spec: MUS-SPEC-12-1154E (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1154e)
test('a change during provider setup reaches the first model call',async t=>{
  const wait=Promise.withResolvers<void>(),started=Promise.withResolvers<void>();
  const h=await team(t,async()=>{started.resolve();await wait.promise;});
  const r=await h.room();
  await h.send(r);await started.promise;
  try{await h.s.invoke('project.team.brief',{...r,...h.revise});}finally{wait.resolve();}
  await until(()=>h.calls.length>0,'worker launch');
  assert.equal(h.calls[0]!.prompt.split(h.revise.text).length,2);
});

// Spec: MUS-SPEC-12-1154F (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1154f)
test('retry only a definite miss and keep uncertain writes out of the retry',async t=>{
  const h=await team(t),r=await h.room(),calls=new Map<string,number>();
  const one=await h.member('Ken'),two=await h.member('Aya');
  h.provider.steer=async id=>{
    const count=(calls.get(id)??0)+1;calls.set(id,count);
    if(id===h.calls[0]!.chatId)throw Error('disconnected');
    return count>1;
  };
  h.sayWhen(/./,'Prepared.',{delayMs:1200});
  await h.s.invoke('project.team.message',{...r,text:'Compare estimates',memberIds:[one.id,two.id]});
  await until(()=>h.calls.length===2,'two workers');
  const a=await h.s.invoke('project.team.brief',{...r,...h.revise});
  assert.deepEqual(a.targets.map(t=>t.status).sort(),['missed','uncertain']);
  for(let i=0;i<2;i++)await h.s.invoke('project.team.brief',{...r,action:'retry',version:1});
  assert.deepEqual([...calls.values()].sort(),[1,2]);
});

// Spec: MUS-SPEC-12-1154G (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1154g)
test('a superseded handoff cannot reach the model',async t=>{
  const wait=Promise.withResolvers<void>(),started=Promise.withResolvers<void>();
  const h=await team(t,async()=>{started.resolve();await wait.promise;});
  const r=await h.room(),{tasks}=await h.send(r);
  await started.promise;
  try{
    await h.s.invoke('project.decisions.add',{projectId:r.projectId,title:'Hold distribution',rationale:'Review required',scope:'release',relatedTaskIds:tasks});
    await h.s.invoke('project.handoff.build',{projectId:r.projectId,taskId:tasks[0]});
  }finally{wait.resolve();}
  await until(async()=>h.calls.length>0||(await h.log(r.chatId)).some(i=>i.data?.groupStage==='blocked'),'run refused');
  assert.equal(h.calls.length,0);
});

// Spec: MUS-SPEC-12-1154H (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1154h)
test('an earlier result needs a version-specific review before verification',async t=>{
  const h=await team(t),r=await h.room(),a=await h.member('Alan'),b=await h.member('Bea');
  h.sayWhen(/Project task: Bea/,'Still working.',{delayMs:1400});
  const {tasks}=await h.s.invoke('project.team.message',{...r,text:'Check scope',memberIds:[a.id,b.id]});
  const id=tasks[0]!;
  await until(async()=>(await h.log(r.chatId)).some(i=>i.data?.taskId===id&&i.kind==='assistant'),'first reply');
  const current=await h.task(id);
  const v=await h.s.invoke('project.team.brief',{...r,...h.revise});
  assert.equal(v.targets.find(t=>t.taskId===id)?.status,'earlier');
  const verify={projectId:r.projectId,id,revision:current.revision,kind:'manual' as const,notes:'Checked against the quote'};
  await assert.rejects(h.s.invoke('project.tasks.verify',verify),/brief/i);
  const review={...r,action:'keep' as const,version:v.version,taskId:id,taskRevision:current.revision};
  await assert.rejects(h.s.invoke('project.team.brief',{...review,version:0}),/changed/i);
  await assert.rejects(h.s.invoke('project.team.brief',{...review,taskId:tasks[1]!}),/review/i);
  const checked=await h.s.invoke('project.team.brief',review);
  assert.equal(checked.targets.find(t=>t.taskId===id)?.status,'reviewed');
  assert.equal((await h.task(id)).state,'implemented');
  await h.s.invoke('project.tasks.verify',verify);
  assert.equal((await h.task(id)).state,'verified');
});
