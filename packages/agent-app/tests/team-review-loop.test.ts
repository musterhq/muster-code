import assert from 'node:assert/strict';
import {test} from 'node:test';
import {wave2,until} from './wave2-harness.ts';

// Spec: MUS-SPEC-12-1069A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1069a)
test('a project specialist rejects a missed negative path and only the reviewed revision reaches the team',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const owner=await h.member('Kai',{instructions:'Write the smallest implementation.'});
  const reviewer=await h.member('Jo',{instructions:'Independently check retries after a lost response.'});
  await h.s.invoke('project.gov.settings.set',{projectId,defaultPolicy:{stages:[
    {kind:'review',approver:{kind:'agent',memberId:reviewer.id}},
    {kind:'approval',approver:{kind:'user'}}
  ]}});
  let attempts=0,reviews=0;
  h.sayWhen(/./,input=>{
    if(input.prompt.includes('reviewing work')){
      reviews++;
      return reviews===1?'~~~muster-review\n{"decision":"request_changes","note":"Exercise a lost response."}\n~~~'.replaceAll('~',String.fromCharCode(96))
        :'~~~muster-review\n{"decision":"approve","note":"The retry returned the original order."}\n~~~'.replaceAll('~',String.fromCharCode(96));
    }
    attempts++;
    return attempts===1?'First draft, happy flow only.':'Retried safely using the same order key.';
  });
  const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const {tasks:[taskId]}=await h.s.invoke('project.team.message',{projectId,chatId:id,memberIds:[owner.id],requestId:'review-gate',text:'Check order retries.'});
  const timeline=async()=>(await h.s.invoke('chat.timeline',{id})).items;
  await until(async()=>(await h.s.invoke('project.gov.state',{projectId})).stages.some(stage=>stage.taskId===taskId&&stage.stage===1&&stage.status==='awaiting'),'independent review',15000);
  assert.equal(reviews,2);assert.equal(attempts,2);
  assert.equal((await timeline()).filter(row=>row.kind==='assistant').length,0);
  const checks=h.calls.filter(c=>c.prompt.includes('reviewing work'));
  assert.ok(checks.every(c=>c.permission==='read-only'&&c.text.includes('Independently check retries after a lost response.')));
  assert.ok(h.calls.some(c=>!c.prompt.includes('reviewing work')&&c.text.includes('Exercise a lost response.')));
  assert.ok((await timeline()).some(row=>row.kind==='notice'&&row.text.includes('Exercise a lost response.')));
  await h.s.invoke('project.tasks.decide',{projectId,id:taskId!,decision:'approve',note:'Reviewed both cases.'});
  const answers=(await timeline()).filter(row=>row.kind==='assistant');
  assert.deepEqual(answers.map(row=>row.text),['Retried safely using the same order key.']);
  assert.equal(answers[0]!.data?.agentName,'Kai');
  assert.equal((await h.task(taskId!)).state,'verified');
});

// Spec: MUS-SPEC-12-1069B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1069b)
test('a missing reviewer model escalates without substituting the project default',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const owner=await h.member('Kai'),reviewer=await h.member('Review',{runner:{providerId:'unavailable',model:'absent'}});
  const job=await h.addTask('Review these changes',{kind:'agent',id:owner.id});
  await h.s.invoke('project.tasks.policy.set',{projectId,id:job.id,policy:{stages:[{kind:'review',approver:{kind:'agent',memberId:reviewer.id}}]}});
  await h.start(job.id);
  await until(async()=>(await h.s.invoke('project.gov.state',{projectId})).stages.some(s=>s.status==='escalated'),'manual decision');
  assert.equal(h.calls.length,1);
  assert.match((await h.s.invoke('project.gov.state',{projectId})).stages[0]!.feedback??'',/model|provider/i);
});
