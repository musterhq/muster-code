/** Wave 1: C12 + S87 per-agent git identity applied to commits. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { envOverrides, validateIdentity } from '../src/runtime/governance/git-identity.ts';
import { envFromOverrides } from '../src/runtime/adapters/shared.ts';
import { wave1 } from './wave1-harness.ts';

const log = (cwd: string) => execFileSync('git', ['-C', cwd, 'log', '-1', '--format=%an <%ae> | %cn <%ce>'], { encoding: 'utf8' }).trim();

test('C12: identities are validated and become run environment that every adapter understands', () => {
  assert.throws(() => validateIdentity({ name: '', email: 'a@b.co' }), /git name/); assert.throws(() => validateIdentity({ name: 'A', email: 'nope' }), /valid git email/);
  const o = envOverrides({ name: 'CTO Agent', email: 'cto@agents.dev' });
  assert.deepEqual(envFromOverrides(o), { GIT_AUTHOR_NAME: 'CTO Agent', GIT_AUTHOR_EMAIL: 'cto@agents.dev', GIT_COMMITTER_NAME: 'CTO Agent', GIT_COMMITTER_EMAIL: 'cto@agents.dev', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'CTO Agent', GIT_CONFIG_KEY_1: 'user.email', GIT_CONFIG_VALUE_1: 'cto@agents.dev' });
  assert.deepEqual(envFromOverrides({ 'shell_environment_policy.set.lower': 'x', 'other.key': 'y' }), {});
});

test('C12: a run in the task’s worktree commits as the agent, not as the founder, whichever way the tool finds the identity', async t => {
  const h = await wave1(t);
  const cto = await h.member('CTO');
  await h.s.invoke('project.agent.gov.set', { projectId: h.project.id, memberId: cto.id, gitIdentity: { name: 'CTO Agent', email: 'cto@agents.dev' } });
  for (const mode of ['W1-COMMIT-ENV', 'W1-COMMIT-CFG']) {
    const job = await h.addTask(`${mode} commit`, { kind: 'agent', id: cto.id });
    const run = await h.s.invoke('paperclip.task.start', { taskId: job.id });
    await h.settled(job.id);
    assert.equal(log(run.worktree), 'CTO Agent <cto@agents.dev> | CTO Agent <cto@agents.dev>', `${mode}: the commit carries the agent identity`);
  }
  assert.equal(execFileSync('git', ['-C', h.repo, 'config', 'user.name'], { encoding: 'utf8' }).trim(), 'Founder', 'the main checkout keeps the founder identity');
  assert.ok(h.calls.some(c => c.overrides['shell_environment_policy.set.GIT_AUTHOR_EMAIL'] === 'cto@agents.dev'), 'the run option carried the environment');
  assert.ok((await h.activity('task.git-identity')).some(a => /commits in this run as CTO Agent <cto@agents.dev>/.test(a.summary)));
});

test('C12: in the main checkout nothing is written either', async t => {
  const h = await wave1(t);
  const cto = await h.member('CTO');
  await h.s.invoke('project.agent.gov.set', { projectId: h.project.id, memberId: cto.id, gitIdentity: { name: 'CTO Agent', email: 'cto@agents.dev' } });
  const job = await h.addTask('Main checkout', { kind: 'agent', id: cto.id }); await h.start(job.id); await h.settled(job.id);
  assert.ok((await h.activity('task.git-identity')).some(a => /your git config is not touched/.test(a.summary)));
  assert.equal(execFileSync('git', ['-C', h.repo, 'config', 'user.email'], { encoding: 'utf8' }).trim(), 'founder@example.com');
  const none = await h.s.invoke('project.agent.gov.set', { projectId: h.project.id, memberId: cto.id, gitIdentity: null }); assert.equal(none.gitIdentity, null);
});

// Spec: MUS-SPEC-12-993A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-993a)
test('one reviewed team plan runs only its assignments and waits for verified evidence', async t => {
  const h = await wave1(t), projectId = h.project.id;
  const lead = await h.member('Lead'), a = await h.member('Analyst'), b = await h.member('Reviewer');
  const other = await h.addTask('Outside plan', {kind:'agent',id:a.id});
  const plan = { projectId, requestId:'plan-1234', title:'Report', leadId:lead.id,
    assignments:[{memberId:a.id,title:'Count orders'},{memberId:b.id,title:'Review invoices'}] };
  await h.s.invoke('project.scheduler.set',{projectId,paused:true,concurrency:1});
  await assert.rejects(h.s.invoke('project.team.launch',{...plan,leadId:a.id}),/distinct/);
  assert.equal((await h.work()).tasks.items.length,1);
  const result = await h.s.invoke('project.team.launch',plan);
  assert.deepEqual(await h.s.invoke('project.team.launch',plan),result);
  assert.equal((await h.work()).tasks.items.length,4);
  assert.equal(h.calls.length,0);
  await h.s.invoke('project.scheduler.set',{projectId,paused:false});
  for(const id of result.children) {
    await h.settled(id,'implemented','review');
    assert.equal(await h.state(result.parent),'todo');
    const task = await h.task(id);
    assert.equal(task.parentId,result.parent);
    await h.s.invoke('project.tasks.verify',{projectId,id,revision:task.revision,kind:'manual',notes:'Checked batch delta 425'});
  }
  await h.settled(result.parent,'implemented','review');
  assert.equal(await h.state(other.id),'todo');
  assert.equal(h.calls.length,3);
  assert.ok(h.calls.every(c=>c.permission==='read-only'));
  assert.match(h.calls[2]!.prompt,/Checked batch delta 425/);
});

// Spec: MUS-SPEC-12-999A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-999a)
test('tag two project agents and get both answers in the original chat',async t=>{
  const h=await wave1(t), projectId=h.project.id;
  const a=await h.member('Alex'), b=await h.member('Robin');
  await h.member('Unaddressed');
  const chat=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const msg={projectId,chatId:chat.id,requestId:'group-one',text:'@Alex @Robin Check totals',memberIds:[a.id,b.id]};
  await assert.rejects(h.s.invoke('project.team.message',{...msg,memberIds:[a.id,'absent']}),/active agents/);
  const result=await h.s.invoke('project.team.message',msg);
  assert.deepEqual(await h.s.invoke('project.team.message',msg),result);
  for(const key of result.tasks)await h.settled(key,'implemented','review');
  const items=(await h.s.invoke('chat.timeline',{id:chat.id})).items;
  assert.equal(items.filter(i=>i.kind==='user'&&i.text===msg.text).length,1);
  const answers=items.filter(i=>i.kind==='assistant');
  assert.deepEqual(answers.map(i=>i.data?.agentName).sort(),['Alex','Robin']);
  assert.ok(answers.every(i=>i.text.trim()&&i.data?.sourceChatId));
  assert.equal(h.calls.length,2);
});

// Spec: MUS-SPEC-12-1007A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1007a)
test('restart repairs a missing group reply without resending or duplicating committed answers',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {join}=await import('node:path');
  const {createAgentService}=await import('../src/runtime/service.ts');
  const h=await wave1(t),projectId=h.project.id;
  const a=await h.member('Alex'),b=await h.member('Robin');
  const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const result=await h.s.invoke('project.team.message',{projectId,chatId:id,requestId:'crash',text:'Count orders',memberIds:[a.id,b.id]});
  for(const key of result.tasks)await h.settled(key,'implemented','review');
  await h.s.dispose();
  const tasks=new DatabaseSync(join(h.dataDir,'muster-project-tasks.sqlite'));
  const chats=new DatabaseSync(join(h.dataDir,'muster-agent.sqlite'));
  try{
    assert.equal(tasks.prepare('UPDATE group_assignments SET delivered=0 WHERE chat_id=?').run(id).changes,2);
    assert.equal(chats.prepare("DELETE FROM timeline WHERE chat_id=? AND json_extract(data,'$.agentName')='Robin'").run(id).changes,1);
  }finally{tasks.close();chats.close();}
  const resumed=createAgentService({dataDir:h.dataDir,provider:h.provider,onEvent(){}});
  try{
    const answers=(await resumed.invoke('chat.timeline',{id})).items.filter(item=>item.kind==='assistant');
    assert.deepEqual(answers.map(item=>item.data?.agentName).sort(),['Alex','Robin']);
    for(const reply of answers){
      const original=await resumed.invoke('chat.timeline',{id:String(reply.data?.sourceChatId)});
      assert.equal(reply.text,original.items.findLast(item=>item.kind==='assistant')?.text);
    }
    assert.equal(h.calls.length,2);
  }finally{await resumed.dispose();}
});

// Spec: MUS-SPEC-12-1010B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1010b)
test('a named assistant remembers its responsibilities without changing ordinary conversations',async t=>{
 const h=await wave1(t);
 const assistant=await h.s.invoke('chat.create',{assistantName:'Mira'});
 const ordinary=await h.s.invoke('chat.create',{});
 const assistantInstructions='Track weekly inventory and flag shortages.';
 await h.s.invoke('chat.update',{id:assistant.id,assistantInstructions});
 await assert.rejects(h.s.invoke('chat.update',{id:ordinary.id,assistantInstructions}),/assistant/i);
 for(const id of [assistant.id,ordinary.id]){
   await h.s.invoke('chat.send',{id,requestId:'scope-'+id,text:'What needs attention?'});
   await h.until(()=>h.calls.some(c=>c.chatId===id),'provider called');
 }
 const sent=h.calls.find(c=>c.chatId===assistant.id)!.text;
 assert.match(sent,/Mira/);assert.ok(sent.includes(assistantInstructions));
 assert.ok(!h.calls.find(c=>c.chatId===ordinary.id)!.text.includes(assistantInstructions));
});

// Spec: MUS-SPEC-12-1063B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1063b)
test('a project reply retains the sender identity after a roster rename',async t=>{
  const h=await wave1(t),projectId=h.project.id,member=await h.member('Design');
  const chat=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const result=await h.s.invoke('project.team.message',{projectId,chatId:chat.id,requestId:'identity',text:'@Design Check layout',memberIds:[member.id]});
  for(const key of result.tasks)await h.settled(key,'implemented','review');
  await h.s.invoke('project.members.update',{projectId,id:member.id,name:'Research'});
  const reply=(await h.s.invoke('chat.timeline',{id:chat.id})).items.find(i=>i.kind==='assistant');
  assert.equal(reply?.data?.agentMemberId,member.id);
  assert.equal(reply?.data?.agentName,'Design');
  assert.ok(reply?.data?.sourceChatId);
});
