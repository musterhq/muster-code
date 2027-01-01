import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wave2,until} from './wave2-harness.ts';

const LEAK=/<context source=|<\/context>|Current user request:|blocks above are background/;

// Spec: MUS-SPEC-12-1254A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1254a)
test('a team reply that quotes its prompt reaches the team chat without Muster context',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const designer=await h.member('Designer');
  // A model that repeats the turn it was given, as the synthetic test server does.
  h.sayWhen(/Project task: Designer/,({prompt})=>'You said:\n'+prompt+'\n\nHere is a sun mark in two colours.');
  const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const {tasks}=await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'logo',memberIds:[designer.id],text:'Draft a logo idea.'});
  await h.settled(tasks[0]!);
  const reply=await until(async()=>(await h.s.invoke('chat.timeline',{id})).items.find(i=>i.kind==='assistant'&&i.data?.taskId===tasks[0]),'team reply');
  assert.match(reply.text,/Here is a sun mark in two colours\./);
  assert.doesNotMatch(reply.text,LEAK,'the team chat never shows the context Muster sent');
  assert.doesNotMatch(reply.text,/Shared goal: Ship the release/,'the project packet stays out of the reply');
  // At the source: the project packet travels framed like the other context blocks, and the turn says not to repeat it.
  const prompt=h.calls.find(c=>c.prompt.includes('Project task: Designer'))!.prompt;
  assert.match(prompt,/<context source="project">\nProject: OSSMANAGER\nShared goal: Ship the release\n<\/context>/);
  assert.match(prompt,/never quote or repeat them in your reply\.\n\nCurrent user request:\n/);
});

// Spec: MUS-SPEC-12-1254B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1254b)
test('the project context label keeps its closing bracket when the summary is long',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  let rules=0;
  for(let n=1;n<=10;n++){
    await h.s.invoke('project.decisions.add',{projectId,title:'Decision '+n,rationale:'',scope:'',relatedTaskIds:[]});
    await h.s.invoke('project.sources.save',{projectId,kind:'doc',title:'Source '+n,ref:'',text:'Background '+n});
    rules=(await h.s.invoke('project.instructions.set',{projectId,text:'Rule '+n,baseVersion:rules})).version;
  }
  h.sayWhen(/Plan the week/,'Noted.');
  const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  await h.s.invoke('chat.send',{id,text:'Plan the week.',requestId:'week'});
  const notice=await until(async()=>(await h.s.invoke('chat.timeline',{id})).items.find(i=>i.data?.kind==='context-sources'),'context notice');
  const label=(notice.data!.sources as string[])[0]!;
  assert.ok(label.length<=64,label);
  assert.match(label,/^Project context v\d+ \(goal v1, 10 decisions, .*\)$/,label);
  assert.ok(h.calls.at(-1)!.prompt.includes(`<context source="${label}">`),'the prompt names the same, well-formed label');
});

// Spec: MUS-SPEC-12-1254C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1254c)
test('a read-only team reply that reads like a plan is delivered once and is not blocked',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const designer=await h.member('Designer');
  // Every turn answers the same way, as a model that has nothing more to do would.
  h.sayWhen(/./,'Here is one idea: a sun over a calendar grid.\n\nLet me know if you want another.');
  const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const {tasks}=await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'logo',memberIds:[designer.id],text:'@Designer draft a logo idea'});
  await h.settled(tasks[0]!);
  // A follow-up turn, if one were scheduled, starts within a second; watch for three.
  for(let i=0;i<15&&h.calls.length===1;i++)await new Promise(r=>setTimeout(r,200));
  const task=await h.settled(tasks[0]!).then(()=>h.task(tasks[0]!));
  assert.notEqual(task.state,'blocked','a reply is the deliverable, not a plan to carry out');
  assert.equal(h.calls.filter(c=>c.prompt.includes('only described a plan')).length,0,'no push to carry out a plan');
  assert.equal(h.calls.length,1,'one provider turn');
  const replies=(await h.s.invoke('chat.timeline',{id})).items.filter(i=>i.kind==='assistant');
  assert.equal(replies.length,1);
  assert.equal(replies[0]!.data?.groupStage,'answer');
});

// Spec: MUS-SPEC-12-1254D (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1254d)
test('a blocked ticket carries the reason it was blocked',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const task=await h.addTask('Draw the mark',{kind:'user',id:'local'});
  await h.s.invoke('project.tasks.setState',{projectId,id:task.id,revision:task.revision,state:'blocked',reason:'Waiting for the brand colours.'});
  const ticket=async()=>(await h.s.invoke('paperclip.snapshot',{})).tasks.find(x=>x.id===task.id)!;
  assert.equal((await ticket()).status,'blocked');
  assert.equal((await ticket()).blockedReason,'Waiting for the brand colours.');
  const blocked=await h.task(task.id);
  await h.s.invoke('project.tasks.setState',{projectId,id:task.id,revision:blocked.revision,state:'todo'});
  assert.equal((await ticket()).blockedReason,undefined,'an open ticket has no blocked reason');
});

// Spec: MUS-SPEC-12-1254E (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1254e)
test('a team message ticket names its agent once',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const designer=await h.member('Designer'),writer=await h.member('Copy Writer');
  h.sayWhen(/./,'A sun mark.');
  const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const one=await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'one',memberIds:[designer.id],text:'@Designer draft a logo idea'});
  assert.equal((await h.task(one.tasks[0]!)).title,'Designer · draft a logo idea');
  const two=await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'two',memberIds:[designer.id,writer.id],text:'@Designer, @Copy Writer: name the mark for @Designer'});
  assert.deepEqual(await Promise.all(two.tasks.map(async x=>(await h.task(x)).title)),['Designer · name the mark for @Designer','Copy Writer · name the mark for @Designer']);
  const bare=await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'bare',memberIds:[designer.id],text:'@Designer'});
  assert.equal((await h.task(bare.tasks[0]!)).title,'Designer · @Designer','a message that is only a mention keeps it');
  const brief=await until(async()=>h.calls.find(c=>c.prompt.includes('Project task: Designer · draft a logo idea')),'Designer turn');
  assert.match(brief.prompt,/\n@Designer draft a logo idea\n/,'the brief keeps the message as sent');
});
