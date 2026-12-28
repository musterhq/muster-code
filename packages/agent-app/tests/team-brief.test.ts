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

const checks={include:['Internal preview'],exclude:['Public release']};

// Spec: MUS-SPEC-12-1156A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1156a)
test('a positive status cannot waive an unmet result check',async t=>{
  const h=await team(t),r=await h.room();
  h.provider.steer=async()=>true;
  h.sayWhen(/./,'Done. Internal preview ready. PUBLIC   RELEASE tomorrow.\n@Oli: Send this.',{delayMs:350});
  const {tasks}=await h.send(r);
  await until(()=>h.calls.length===1,'active lead');
  await h.s.invoke('project.team.brief',{...r,...h.revise,checks});
  await until(async()=>(await h.log(r.chatId)).some(i=>i.kind==='assistant'),'lead result');
  const target=(await h.s.invoke('project.team.brief',{...r,action:'read'})).targets[0]!;
  assert.equal(target.verification,'mismatch');
  assert.equal(target.status,'sent');
  assert.match(target.verificationNote!,/excluded/i);
  assert.equal((await h.log(r.chatId)).filter(i=>i.kind==='assistant')[0]?.data?.groupStage,'blocked');
  const task=await h.task(tasks[0]!);
  await assert.rejects(h.s.invoke('project.tasks.verify',{projectId:r.projectId,id:task.id,revision:task.revision,kind:'manual',notes:'Compared both proposed messages against the approved scope'}),/check/i);
  assert.equal(h.calls.length,1);
});

// Spec: MUS-SPEC-12-1156B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1156b)
test('check actual worker output without promoting text checks to ticket verification',async t=>{
  const h=await team(t),r=await h.room();
  h.sayWhen(/./,'Internal  Preview ready for review.');
  const {tasks}=await h.send(r);
  await h.s.invoke('project.team.brief',{...r,...h.revise,checks});
  await until(async()=>(await h.log(r.chatId)).some(i=>i.kind==='assistant'),'reply');
  assert.match(h.calls[0]!.prompt,/Internal preview/);
  const brief=await h.s.invoke('project.team.brief',{...r,action:'read'});
  assert.equal(brief.targets[0]?.verification,'matched');
  assert.equal((await h.task(tasks[0]!)).state,'implemented');
});

// Spec: MUS-SPEC-12-1156C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1156c)
test('revised requirements retain checks across edits and reject replay drift',async t=>{
  const h=await team(t),r=await h.room();
  h.sayWhen(/./,'Internal preview',{delayMs:250});
  await h.send(r);
  const change={...r,...h.revise,checks};
  await h.s.invoke('project.team.brief',change);
  await assert.rejects(h.s.invoke('project.team.brief',{...change,checks:{...checks,include:['Revised']}}),/different/i);
  const next={...r,...h.revise,changeId:'next',version:1,text:'Prepare the corrected draft.'};
  await assert.rejects(h.s.invoke('project.team.brief',{...next,checks:{...checks,include:['public release']}}),/conflict/i);
  assert.deepEqual((await h.s.invoke('project.team.brief',next)).checks,checks);
});

// Spec: MUS-SPEC-12-1156D (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1156d)
test('a late pre-change stream stays separate from the current team result',async t=>{
  const {openAICompatibleAdapter}=await import('../src/runtime/adapters/http-chat.ts');
  const h=await team(t),r=await h.room();
  const gate=Promise.withResolvers<void>();
  let rounds=0,steer:((text:string)=>boolean|{refused:string})|undefined;
  const adapter=openAICompatibleAdapter({endpoint:'https://example.invalid',apiKey:()=>'',label:'Test',tools:false,
    fetch:async(_url,init)=>{
      if(++rounds===1)await gate.promise;
      else assert.match(String(init?.body),/Exclude installation/);
      const content=rounds===1?'Public release':'Internal preview';
      return new Response('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\ndata: [DONE]\n\n');
    }});
  h.provider.run=async input=>adapter.run({...input,chat:input.chat,model:'test',signal:new AbortController().signal,
    permissionMode:'read-only',onSteerable:f=>{steer=f;},onTurnAccepted:()=>{},onThreadReady:()=>{}} as Parameters<typeof adapter.run>[0]);
  h.provider.steer=async(_id,text)=>steer!(text);
  await h.send(r);
  await until(()=>rounds>0,'initial request');
  try{await h.s.invoke('project.team.brief',{...r,...h.revise,checks});}finally{gate.resolve();}
  await until(async()=>(await h.log(r.chatId)).some(i=>i.kind==='assistant'),'revised reply');
  const reply=(await h.log(r.chatId)).find(i=>i.kind==='assistant')!;
  assert.equal(reply.text,'Internal preview');
  assert.equal(rounds,2);
  assert.deepEqual((await h.log(String(reply.data?.sourceChatId))).filter(i=>i.kind==='assistant').map(i=>i.text),['Public release','Internal preview']);
});
