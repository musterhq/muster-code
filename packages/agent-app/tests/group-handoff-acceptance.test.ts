import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {wave2,until} from './wave2-harness.ts';


const tick=String.fromCharCode(96).repeat(3);
const verdict=(decision:string,note:string)=>tick+'muster-review\n'+JSON.stringify({decision,note})+'\n'+tick;
type Row={kind:string;text:string;data?:Record<string,unknown>};

// Spec: MUS-SPEC-12-1064G (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064g)
test('group parent hands to a child, a reviewer corrects it, and the lead reports back with real identities on every notice',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const lead=await h.member('Lead');
  await h.s.invoke('project.agent.gov.set',{projectId,memberId:lead.id,capabilities:{canAssign:true}});
  const mira=await h.member('Mira',{reportsTo:lead.id});
  const jo=await h.member('Jo');
  await h.s.invoke('project.gov.settings.set',{projectId,defaultPolicy:{stages:[{kind:'review',approver:{kind:'agent',memberId:jo.id}}]}});
  let reviews=0,drafts=0;
  h.sayWhen(/./,input=>{
    if(input.prompt.includes('reviewing work')){
      reviews++;
      return !input.prompt.includes('Parser handles the empty file')&&input.prompt.includes('happy path')?verdict('request_changes','Cover the empty file.'):verdict('approve','Checked.');
    }
    if(input.prompt.includes('Project task: Report back · Lead'))return 'Lead summary: parser ships with the empty-file fix.';
    if(input.prompt.includes('Project task: Lead ·'))return '@Mira: Write the parser.';
    if(input.prompt.includes('Project task: Mira ·')){
      drafts++;
      return drafts===1?'agentName: Lead, agentMemberId: '+lead.id+'. Parser done, happy path.':'Parser handles the empty file.';
    }
    return 'ok';
  });
  const {id:chatId}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  const {id:otherChat}=await h.s.invoke('chat.create',{folderId:h.folder.id});
  const sent=await h.s.invoke('project.team.message',{projectId,chatId,memberIds:[],toLead:true,requestId:'handoff-1',text:'Ship the importer.'});
  const timeline=async()=>(await h.s.invoke('chat.timeline',{id:chatId})).items as Row[];
  await until(async()=>(await timeline()).some(row=>row.data?.groupStage==='summary'),'lead summary',20000);
  const rows=await timeline();
  const roster=new Map((await h.s.invoke('project.members.list',{projectId})).members.map(m=>[m.id,m.name]));
  const notices=rows.filter(row=>['working','review','blocked'].includes(String(row.data?.groupStage)));
  assert.ok(notices.some(row=>row.data?.groupStage==='working'),'a working notice was posted');
  assert.ok(notices.some(row=>row.data?.groupStage==='review'&&row.text.includes('Cover the empty file.')),'the correction reached the group');
  for(const row of notices){
    const task=await h.task(String(row.data?.taskId));
    assert.equal(row.data?.groupRequestId,'handoff-1');
    assert.equal(row.data?.parentTaskId,task.parentId??undefined,'parentTaskId is the stored task parent');
    assert.equal(task.owner.kind,'agent');
    assert.equal(row.data?.agentMemberId,task.owner.id,'the named agent is the task owner, not whoever the text claims');
    assert.equal(row.data?.agentName,roster.get(String(row.data?.agentMemberId)));
  }
  const miraNotices=notices.filter(row=>row.data?.agentMemberId===mira.id);
  assert.ok(miraNotices.some(row=>row.data?.groupStage==='review'),'review notices name the reviewed child');
  assert.ok(miraNotices.every(row=>row.data?.parentTaskId===sent.tasks[0]),'child notices link back to the lead task');
  assert.ok(notices.every(row=>row.data?.agentMemberId!==jo.id),'the reviewer is never presented as the worker');
  const answers=rows.filter(row=>row.kind==='assistant'&&row.data?.agentMemberId===mira.id);
  assert.deepEqual(answers.map(row=>row.text),['Parser handles the empty file.'],'only the corrected revision reaches the team');
  assert.match(rows.find(row=>row.data?.groupStage==='summary')!.text,/empty-file fix/);
  assert.equal(drafts,2);
  assert.ok(reviews>=3);
  assert.deepEqual((await h.s.invoke('chat.timeline',{id:otherChat})).items,[],'a chat outside the project hears nothing');
  assert.doesNotMatch(JSON.stringify(notices),/scripted|codex|claude/i,'no engine name in employee-facing notices');
  assert.deepEqual(await h.s.invoke('project.team.message',{projectId,chatId,memberIds:[],toLead:true,requestId:'handoff-1',text:'Ship the importer.'}),sent,'a replayed request does not redispatch');
});

// Spec: MUS-SPEC-12-1064H (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064h)
test('a group notice names nobody once the agent is gone from the roster and never borrows another identity',async t=>{
  const h=await wave2(t),projectId=h.project.id;
  const kai=await h.member('Kai'),jo=await h.member('Jo');
  await h.s.invoke('project.gov.settings.set',{projectId,defaultPolicy:{stages:[{kind:'review',approver:{kind:'agent',memberId:jo.id}}]}});
  h.sayWhen(/./,input=>input.prompt.includes('reviewing work')?verdict('request_changes','Missing error path.'):'Draft.');
  const {id:chatId}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
  await h.s.invoke('project.members.update',{projectId,id:kai.id,name:'Kai Renamed'});
  const {tasks:[taskId]}=await h.s.invoke('project.team.message',{projectId,chatId,memberIds:[kai.id],requestId:'rename-1',text:'Check retries.'});
  await until(async()=>(await h.s.invoke('chat.timeline',{id:chatId})).items.some(row=>row.data?.groupStage==='review'),'review notice',15000);
  const rows=(await h.s.invoke('chat.timeline',{id:chatId})).items as Row[];
  for(const row of rows.filter(row=>['working','review','blocked'].includes(String(row.data?.groupStage)))){
    assert.equal(row.data?.taskId,taskId);
    assert.equal(row.data?.groupRequestId,'rename-1');
    assert.equal(row.data?.agentMemberId,kai.id);
    assert.equal(row.data?.agentName,'Kai Renamed','identity comes from the roster record');
    assert.equal(row.data?.parentTaskId,undefined,'a root task claims no parent');
  }
  await assert.rejects(h.s.invoke('project.team.message',{projectId,chatId,memberIds:['m-ghost'],requestId:'ghost-1',text:'Do it.'}));
  assert.ok(!((await h.s.invoke('chat.timeline',{id:chatId})).items as Row[]).some(row=>row.data?.groupRequestId==='ghost-1'&&row.data?.agentMemberId),'an unknown member never becomes a named notice');
});

// Spec: MUS-SPEC-12-1064I (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064i)
test('group thread hierarchy DOM check',async()=>{
  const root=new URL('../',import.meta.url);
  const outfile=fileURLToPath(new URL('dist/tests/group-thread-hierarchy.mjs',root));
  await build({entryPoints:[fileURLToPath(new URL('tests/group-thread-hierarchy.tsx',root))],outfile,bundle:true,platform:'node',format:'esm',packages:'external',loader:{'.css':'empty'},jsx:'automatic'});
  assert.equal(spawnSync(process.execPath,[outfile],{stdio:'inherit'}).status,0);
});
