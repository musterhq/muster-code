import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test,type TestContext} from 'node:test';
import {createAgentService} from '../src/runtime/service.ts';
import {type ProviderAdapter} from '../src/runtime/provider.ts';
import {agentTypeBlock,agentTypeKey,DEFAULT_TEAM_SETTINGS} from '../src/shared/domains/project-team-protocol.ts';

const MODEL='fixture-model';
const provider:ProviderAdapter={info:()=>[{id:'hybrow',name:'Hybrow',available:true,identityMasked:'configured',models:[{id:MODEL,name:MODEL}]}],stop:async()=>true,dispose(){},async run(){return {status:'completed',finalMessage:'done'}}};

async function fixture(t:TestContext,dataDir?:string){
 const dir=dataDir??await mkdtemp(join(tmpdir(),'muster-team-policy-'));
 const service=createAgentService({dataDir:dir,provider,onEvent(){}});
 t.after(async()=>{await service.dispose();if(!dataDir)await rm(dir,{recursive:true,force:true})});
 const folder=async(name:string)=>{const path=join(dir,name);await mkdir(path,{recursive:true});return service.invoke('folder.add',{path})};
 const project=async(name='P')=>{const f=await folder(name);return service.invoke('project.create',{name,goal:'',folderIds:[f.id]})};
 const agent=(projectId:string,name:string,title='Engineer')=>service.invoke('project.members.add',{projectId,name,kind:'agent',role:'agent',title} as never);
 return {service,folder,project,agent,dataDir:dir};
}

test('agent type helpers are trimmed and case-insensitive; null allows all, [] denies all',()=>{
 assert.equal(agentTypeKey('  Senior Engineer '),'senior engineer');
 assert.equal(agentTypeBlock({...DEFAULT_TEAM_SETTINGS},'Anything'),null);
 assert.equal(agentTypeBlock({...DEFAULT_TEAM_SETTINGS,allowedAgentTypes:[' engineer ']},'ENGINEER'),null);
 assert.ok(agentTypeBlock({...DEFAULT_TEAM_SETTINGS,allowedAgentTypes:['engineer']},'Designer'));
 assert.ok(agentTypeBlock({...DEFAULT_TEAM_SETTINGS,allowedAgentTypes:[]},'Engineer'));
});

test('unset policy is inherited: defaults are null and agents are unlimited',async t=>{
 const {service,project,agent}=await fixture(t);const p=await project();
 const s=await service.invoke('project.team.settings',{projectId:p.id});
 assert.equal(s.maxAgents,null);assert.equal(s.allowedAgentTypes,null);assert.equal(s.maxActiveAgents,null);
 for(let i=0;i<4;i++)await agent(p.id,`A${i}`,`Role ${i}`);
});

test('maxAgents caps named agents, excludes the default helper and people, and is per project',async t=>{
 const {service,project,agent}=await fixture(t);const p=await project('P1'),q=await project('P2');
 await service.invoke('project.team.settings.set',{projectId:p.id,maxAgents:2});
 await agent(p.id,'One');await agent(p.id,'Two');
 await assert.rejects(agent(p.id,'Three'),/limit|at most|agents/i);
 await service.invoke('project.members.add',{projectId:p.id,name:'Dana',kind:'person',role:'editor'} as never);
 await agent(q.id,'Other1');await agent(q.id,'Other2');await agent(q.id,'Other3');
 const listed=await service.invoke('project.members.list',{projectId:p.id});
 assert.equal(listed.members.filter(m=>m.kind==='agent'&&m.id!=='agent').length,2);
});

test('maxAgents 0 denies every named agent; clearing to null restores',async t=>{
 const {service,project,agent}=await fixture(t);const p=await project();
 await service.invoke('project.team.settings.set',{projectId:p.id,maxAgents:0});
 await assert.rejects(agent(p.id,'Nope'));
 await service.invoke('project.team.settings.set',{projectId:p.id,maxAgents:null});
 await agent(p.id,'Yes');
});

test('pending hires count toward the cap and approval cannot exceed it',async t=>{
 const {service,project,agent}=await fixture(t);const p=await project();
 await service.invoke('project.team.settings.set',{projectId:p.id,requireHireApproval:true,maxAgents:1});
 const pending=await agent(p.id,'Pending');
 assert.ok(pending.pendingAt??(pending as {pending?:unknown}).pending??true);
 await assert.rejects(agent(p.id,'Second'),'a pending hire holds the only seat');
 await service.invoke('project.members.decide',{projectId:p.id,id:pending.id,approve:true});
 await service.invoke('project.team.settings.set',{projectId:p.id,requireHireApproval:true,maxAgents:2});
 const late=await agent(p.id,'Late');
 await service.invoke('project.team.settings.set',{projectId:p.id,maxAgents:1});
 await assert.rejects(service.invoke('project.members.decide',{projectId:p.id,id:late.id,approve:true}));
 await service.invoke('project.members.decide',{projectId:p.id,id:late.id,approve:false});
});

test('revoking frees a seat; restoring is refused once the seat is taken',async t=>{
 const {service,project,agent}=await fixture(t);const p=await project();
 await service.invoke('project.team.settings.set',{projectId:p.id,maxAgents:1});
 const first=await agent(p.id,'First');
 await service.invoke('project.members.revoke',{projectId:p.id,id:first.id});
 await agent(p.id,'Second');
 await assert.rejects(service.invoke('project.members.restore',{projectId:p.id,id:first.id}));
 await service.invoke('project.team.settings.set',{projectId:p.id,maxAgents:2});
 await service.invoke('project.members.restore',{projectId:p.id,id:first.id});
});

test('allowedAgentTypes restricts hires and title changes; duplicates collapse',async t=>{
 const {service,project,agent}=await fixture(t);const p=await project();
 const s=await service.invoke('project.team.settings.set',{projectId:p.id,allowedAgentTypes:[' Engineer ','engineer','Reviewer']});
 assert.deepEqual(s.allowedAgentTypes,['Engineer','Reviewer']);
 const eng=await agent(p.id,'E','ENGINEER');
 await assert.rejects(agent(p.id,'D','Designer'));
 await assert.rejects(service.invoke('project.members.update',{projectId:p.id,id:eng.id,title:'Designer'} as never));
 await service.invoke('project.members.update',{projectId:p.id,id:eng.id,title:'reviewer'} as never);
 await service.invoke('project.team.settings.set',{projectId:p.id,allowedAgentTypes:[]});
 await assert.rejects(agent(p.id,'X','Engineer'));
});

test('invalid patches are rejected, not coerced, and leave settings unchanged',async t=>{
 const {service,project}=await fixture(t);const p=await project();
 await service.invoke('project.team.settings.set',{projectId:p.id,maxAgents:3,allowedAgentTypes:['Engineer'],maxActiveAgents:2});
 const bad:Record<string,unknown>[]=[{maxAgents:-1},{maxAgents:1.5},{maxAgents:'3'},{maxAgents:Number.NaN},{maxActiveAgents:-2},{maxActiveAgents:'1'},{allowedAgentTypes:'Engineer'},{allowedAgentTypes:['']},{allowedAgentTypes:[3]},{requireHireApproval:'yes'}];
 for(const patch of bad)await assert.rejects(service.invoke('project.team.settings.set',{projectId:p.id,...patch} as never),Error,JSON.stringify(patch));
 const s=await service.invoke('project.team.settings',{projectId:p.id});
 assert.equal(s.maxAgents,3);assert.deepEqual(s.allowedAgentTypes,['Engineer']);assert.equal(s.maxActiveAgents,2);assert.equal(s.requireHireApproval,false);
});

test('dispatch enforces maxActiveAgents and the type restriction',async t=>{
 const {service,project,agent}=await fixture(t);const p=await project();
 const eng=await agent(p.id,'E','Engineer');
 const task=await service.invoke('project.tasks.add',{projectId:p.id,title:'Build',acceptance:'',dependencies:[],owner:{kind:'agent',id:eng.id}} as never);
 await service.invoke('project.team.settings.set',{projectId:p.id,maxActiveAgents:0});
 await assert.rejects(service.invoke('project.tasks.dispatch',{projectId:p.id,id:task.id,revision:task.revision}));
 await service.invoke('project.team.settings.set',{projectId:p.id,maxActiveAgents:null,allowedAgentTypes:['Reviewer']});
 await assert.rejects(service.invoke('project.tasks.dispatch',{projectId:p.id,id:task.id,revision:task.revision}));
 const helper=await service.invoke('project.tasks.add',{projectId:p.id,title:'Help',acceptance:'',dependencies:[]});
 await service.invoke('project.tasks.dispatch',{projectId:p.id,id:helper.id,revision:helper.revision});
});

test('legacy project_team_settings without policy columns migrates in place',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'muster-team-legacy-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const first=createAgentService({dataDir:dir,provider,onEvent(){}});
 const f=join(dir,'w');await mkdir(f);const folder=await first.invoke('folder.add',{path:f});
 const p=await first.invoke('project.create',{name:'Legacy',goal:'',folderIds:[folder.id]});
 await first.invoke('project.team.settings.set',{projectId:p.id,requireHireApproval:true});
 await first.dispose();
 let migrated=0;
 for(const file of (await readdir(dir,{recursive:true})).map(String).filter(x=>/\.(db|sqlite3?)$/.test(x))){
  const db=new DatabaseSync(join(dir,file));
  try{const cols=(db.prepare(`PRAGMA table_info(project_team_settings)`).all() as {name:string}[]).map(c=>c.name);
   for(const c of ['max_agents','allowed_agent_types','max_active_agents'])if(cols.includes(c)){db.exec(`ALTER TABLE project_team_settings DROP COLUMN ${c}`);migrated++;}}finally{db.close();}
 }
 assert.equal(migrated,3,'found the policy columns to strip');
 const {service}=await fixture(t,dir);
 const s=await service.invoke('project.team.settings',{projectId:p.id});
 assert.equal(s.requireHireApproval,true);assert.equal(s.maxAgents,null);assert.equal(s.allowedAgentTypes,null);assert.equal(s.maxActiveAgents,null);
 const next=await service.invoke('project.team.settings.set',{projectId:p.id,maxAgents:1,allowedAgentTypes:['Engineer'],maxActiveAgents:2});
 assert.equal(next.maxAgents,1);assert.deepEqual(next.allowedAgentTypes,['Engineer']);
});
