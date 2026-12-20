import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test, type TestContext} from 'node:test';
import {createAgentService} from '../src/runtime/service.ts';
import {AgentStore} from '../src/runtime/store.ts';
import {ProjectTaskStore} from '../src/runtime/project-tasks.ts';
import type {ProviderAdapter} from '../src/runtime/provider.ts';

async function until(ok:()=>boolean) {
  for(let i=0;i<150;i++){if(ok())return;await new Promise(r=>setTimeout(r,20));}
  assert.fail('worker transition timed out');
}
async function fixture(t:TestContext) {
  const dataDir=mkdtempSync(join(tmpdir(),'worker-')), path=join(dataDir,'source');
  mkdirSync(path);
  let calls=0;
  const provider:ProviderAdapter={
    info:()=>[{id:'hybrow',name:'Fixture',available:true,identityMasked:'configured',models:[{id:'fixture',name:'Fixture'}]}],
    stop:async()=>true,dispose(){},async run(){calls++;return {status:'completed',finalMessage:'Invoice matched.'};}
  };
  const start=(dir:string)=>createAgentService({dataDir:dir,provider,onEvent(){}});
  const service=start(dataDir),store=new ProjectTaskStore(dataDir);
  t.after(async()=>{await service.dispose();store.close();rmSync(dataDir,{recursive:true,force:true});});
  const folder=await service.invoke('folder.add',{path});
  const {id:projectId}=await service.invoke('project.create',{name:'Orders',goal:'',folderIds:[folder.id]});
  const task=await service.invoke('project.tasks.add',{projectId,title:'Match invoice',acceptance:'',dependencies:[],owner:{kind:'agent',id:'agent'},permissionMode:'workspace'});
  const tick=()=>service.invoke('project.scheduler.set',{projectId,autoDispatch:true});
  const current=()=>store.getTask(task.id)!;
  const accepted=()=>store.acceptedRevisions(projectId).get(task.id);
  return {dataDir,service,store,projectId,task,current,accepted,tick,start,calls:()=>calls};
}
const send=AgentStore.prototype.recordSend;

// Spec: MUS-SPEC-12-1086A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1086a)
test('receipt follows send and evidence follows completion',async t=>{
  const f=await fixture(t);
  let early:number|undefined,checkpoint:string|undefined;
  t.mock.method(AgentStore.prototype,'recordSend',function(this:AgentStore,...args:Parameters<typeof send>){
    early=f.accepted();checkpoint=f.current().runRequestId;
    return send.apply(this,args);
  });
  await f.tick();await until(()=>f.current().state==='implemented');
  assert.equal(early,undefined);
  assert.equal(checkpoint,f.current().runRequestId);
  assert.equal(f.accepted(),f.task.revision);
  assert.equal(f.calls(),1);
  assert.ok(f.current().evidence.includes(`Chat: ${f.current().runChatId}`));
});

// Spec: MUS-SPEC-12-1086B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1086b)
test('restart reconciles lost acknowledgements without replay',async t=>{
  const f=await fixture(t);
  function snapshot(agent:AgentStore,name:string){
    const dir=join(f.dataDir,name);mkdirSync(dir);
    const ledger=new DatabaseSync(join(f.dataDir,'muster-project-tasks.sqlite'));
    try{
      ledger.prepare('VACUUM INTO ?').run(join(dir,'muster-project-tasks.sqlite'));
      agent.database().prepare('VACUUM INTO ?').run(join(dir,'muster-agent.sqlite'));
    }finally{ledger.close();}
  }
  t.mock.method(AgentStore.prototype,'recordSend',function(this:AgentStore,...args:Parameters<typeof send>){
    snapshot(this,'before');const result=send.apply(this,args);snapshot(this,'after');return result;
  });
  await f.tick();await until(()=>f.current().state==='implemented');
  t.mock.restoreAll();
  for(const name of ['after','before']){
    const dir=join(f.dataDir,name),service=f.start(dir),store=new ProjectTaskStore(dir);
    try{
      await service.invoke('project.scheduler.set',{projectId:f.projectId,autoDispatch:true});
      const task=store.getTask(f.task.id)!;
      assert.equal(store.acceptedRevisions(f.projectId).get(task.id),name==='after'?f.task.revision:undefined);
      assert.equal(task.state,'blocked');assert.match(task.runError!,/review|inspect|check/i);
      await assert.rejects(service.invoke('project.tasks.dispatch',{projectId:f.projectId,id:task.id,revision:task.revision}),/review|resolve/i);
      assert.equal(f.calls(),1);
    }finally{await service.dispose();store.close();}
  }
});

// Spec: MUS-SPEC-12-1086C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1086c)
test('transient refusals back off then escalate',async t=>{
  const f=await fixture(t),ids:string[]=[];
  let at=Date.now();t.mock.method(Date,'now',()=>at);
  t.mock.method(AgentStore.prototype,'recordSend',(_chat:string,id:string)=>{
    ids.push(id);throw Object.assign(Error('busy'),{code:'EAGAIN'});
  });
  await f.tick();
  for(const [i,delay] of [1000,5000,30000,120000].entries()){
    await until(()=>ids.length>=i+1&&!f.store.leasedTasks(f.projectId,at).length);
    assert.equal(f.current().state,'todo');
    at+=delay-1;await f.tick();await new Promise(r=>setTimeout(r,30));
    assert.equal(ids.length,i+1);
    at++;await f.tick();
  }
  await until(()=>f.current().state==='blocked');
  assert.equal(ids.length,5);assert.equal(new Set(ids).size,1);
  assert.match(f.current().runError!,/review/i);assert.equal(f.accepted(),undefined);assert.equal(f.calls(),0);
});

// Spec: MUS-SPEC-12-1086D (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1086d)
test('pause or narrower access during send cancels the start',async t=>{
  for(const patch of [{paused:true},{permissionMode:'read-only' as const}]){
    const f=await fixture(t);
    f.store.setSchedule(f.projectId,{permissionMode:'workspace'});
    t.mock.method(AgentStore.prototype,'recordSend',function(this:AgentStore,...args:Parameters<typeof send>){
      f.store.setSchedule(f.projectId,patch);return send.apply(this,args);
    });
    await f.tick();await until(()=>['blocked','implemented'].includes(f.current().state));
    assert.equal(f.calls(),0);assert.equal(f.accepted(),undefined);
    t.mock.restoreAll();
  }
});
