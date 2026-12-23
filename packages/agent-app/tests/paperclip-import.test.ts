/** Import from Paperclip (#115, #117) against a recorded, redacted capture of a real company (RagnarDataOps: 2 projects,
 *  18 agents, 16 issues, 80 comments), through the real agent service: GET-only, idempotent, faithful mapping, pending
 *  decisions in the Inbox, nothing running until started, and a started task running in its own worktree. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {test,type TestContext} from 'node:test';
import {createAgentService} from '../src/runtime/service.ts';
import {gitIdentity,runnerFor,SqliteImportStore} from '../src/runtime/paperclip-import.ts';
import type {ProviderAdapter} from '../src/runtime/provider.ts';

const COMPANY='0436ce61-f1eb-44c3-96a9-eb171b93a49a';
type Json=Record<string,any>;

async function fixture(t:TestContext){
  const raw=JSON.parse(await readFile(new URL('./fixtures/paperclip-rag/company.json',import.meta.url),'utf8')) as Json;
  const dataDir=await mkdtemp(join(tmpdir(),'muster-pc-import-'));
  // The OSS Manager checkout, stood in for by a real git repository with a `dev` branch.
  const repo=join(dataDir,'redis-automation');
  execFileSync('git',['init','-q','-b','dev',repo]);execFileSync('git',['-C',repo,'config','user.email','t@t']);execFileSync('git',['-C',repo,'config','user.name','t']);
  await writeFile(join(repo,'README.md'),'oss manager\n');execFileSync('git',['-C',repo,'add','.']);execFileSync('git',['-C',repo,'commit','-qm','init']);
  for(const p of raw.projects)if(p.codebase?.localFolder)p.codebase.localFolder=repo;
  const calls:{method:string;path:string}[]=[];
  const realFetch=globalThis.fetch;
  globalThis.fetch=(async(input:string|URL,init:RequestInit={})=>{
    const url=new URL(String(input)),path=url.pathname.replace(/^\/api/,''),method=init.method??'GET';
    calls.push({method,path:path+url.search});
    if(method!=='GET')return new Response('{"error":"writes are not allowed in this test"}',{status:405});
    const body=route(raw,path,url.searchParams);
    return body===undefined?new Response('{"error":"not found"}',{status:404}):new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json',etag:`W/"${path}"`}});
  }) as typeof fetch;
  const prompts:{cwd:string;prompt:string}[]=[];
  const provider:ProviderAdapter={info:()=>[{id:'hybrow',name:'Hybrow',available:true,identityMasked:'configured',models:[{id:'m',name:'m'}]}],stop:async()=>true,dispose(){},async run(input){prompts.push({cwd:input.cwd,prompt:input.prompt});return {status:'completed',finalMessage:'done'};}};
  const service=createAgentService({dataDir,provider,onEvent(){}});
  t.after(async()=>{globalThis.fetch=realFetch;await service.dispose();await rm(dataDir,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
  return {raw,service,calls,repo,prompts};
}
function route(raw:Json,path:string,q:URLSearchParams):unknown{
  if(path==='/companies')return raw.companies;
  const base=`/companies/${COMPANY}`;
  if(path===`${base}/projects`)return raw.projects;
  if(path===`${base}/agents`)return raw.agents;
  // Like Paperclip: blockers come back as `blockedBy: [{id,…}]`, and only when asked for.
  if(path===`${base}/issues`)return q.get('includeBlockedBy')==='true'?raw.issues.map((i:Json)=>({...i,blockedBy:(raw.blockers?.[i.identifier]??[]).map((key:string)=>{const b=raw.issues.find((x:Json)=>x.identifier===key);return {id:b.id,identifier:key,title:b.title,status:b.status};})})):raw.issues;
  if(path===`${base}/goals`)return raw.goals;
  if(path===`${base}/approvals`)return raw.approvals;
  // Paperclip's instruction bundle: an entry file and notes, read file by file.
  const bundle=/^\/agents\/([^/]+)\/instructions-bundle(\/file)?$/.exec(path);
  if(bundle&&raw.bundle){const files:Json=raw.bundle;return bundle[2]?(files[q.get('path')??'']===undefined?undefined:{path:q.get('path'),content:files[q.get('path')??'']}):{entryFile:'AGENTS.md',files:Object.keys(files).map(f=>({path:f}))};}
  const m=/^\/issues\/([^/]+)\/(comments|interactions|approvals)$/.exec(path);
  if(m)return raw.perIssue[decodeURIComponent(m[1])]?.[m[2]]??[];
  void q;return undefined;
}

test('blockers survive the import: includeBlockedBy and blockedBy[].id (S79)',async t=>{
  const {raw,service,calls}=await fixture(t);
  raw.blockers={'RAG-16':['RAG-15'],'RAG-5':['RAG-4','RAG-6']};
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  assert.ok(calls.some(c=>/\/issues\?.*includeBlockedBy=true/.test(c.path)),'blockers are asked for');
  await service.invoke('paperclip.config.set',{mode:'off'});
  const ws=await service.invoke('paperclip.snapshot',{});
  const mine=(key:string)=>ws.tasks.find(x=>x.key===key)!;
  assert.deepEqual(mine('RAG-16').blockedByIds,[mine('RAG-15').id],'the imported task keeps its blocker');
  assert.deepEqual(mine('RAG-5').blockedByIds.sort(),[mine('RAG-4').id,mine('RAG-6').id].sort());
});

test('runner and git identity mapping: Claude Code keeps its model, Codex keeps its provider and model',()=>{
  assert.deepEqual(runnerFor({adapterType:'claude_local',adapterConfig:{model:'claude-opus-5-5'}}),{runtime:'Claude Code',providerId:'claude-code',model:'claude-opus-5-5',modelProvider:null});
  assert.deepEqual(runnerFor({adapterType:'codex_local',adapterConfig:{model:'x'}},()=>({provider:'hybrow',model:'intelligent-planner'})),{runtime:'Codex',providerId:'codex',model:'intelligent-planner',modelProvider:'hybrow'});
  assert.deepEqual(gitIdentity('Implementer A','RagnarDataOps'),{name:'Implementer A (RagnarDataOps agent)',email:'implementer-a@agents.ragnardataops.local'});
});

test('importing a real company: GET only, projects, roster, tasks with keys, parents and threads, decisions; nothing runs',async t=>{
  const {raw,service,calls}=await fixture(t);
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const report=await service.invoke('paperclip.import',{companyId:COMPANY});
  assert.ok(calls.every(c=>c.method==='GET'),'the importer never writes to Paperclip');
  assert.equal(report.company,'RagnarDataOps');
  assert.deepEqual(report.projects,{created:2,updated:0});
  assert.equal(report.tasks.created,raw.issues.filter((i:Json)=>i.projectId).length);
  const comments=Object.values(raw.perIssue as Json).reduce((n:number,x:any)=>n+(x.comments??[]).filter((c:Json)=>!c.deletedAt).length,0);
  assert.equal(report.comments>=comments,true,'every comment is carried over');
  const projects=await service.invoke('project.list',undefined);
  assert.deepEqual(projects.map(p=>p.name).sort(),['Muster','OSS Manager']);
  const oss=projects.find(p=>p.name==='OSS Manager')!;
  assert.equal(oss.folderIds.length,1,'the OSS Manager folder is linked');
  const sources=await service.invoke('project.sources.list',{projectId:oss.id});
  assert.equal(sources.sources[0].ref,'https://github.com/hybrowlabs/OSS-Manager');
  // Nothing starts on its own.
  const snapshot=await service.invoke('app.snapshot',undefined);
  assert.equal(snapshot.chats.length,0,'no chats and no runs were started');
  const scheduler=(await service.invoke('project.work',{projectId:oss.id})).scheduler;
  assert.equal(scheduler.autoDispatch,false);
  // The merged workspace: keys, parents, owners, statuses, the Roster, the thread.
  await service.invoke('paperclip.config.set',{mode:'off'});
  const ws=await service.invoke('paperclip.snapshot',{});
  const rag15=ws.tasks.find(x=>x.key==='RAG-15')!, rag1=ws.tasks.find(x=>x.key==='RAG-1')!;
  assert.ok(rag15&&rag1);
  assert.equal(rag15.parentId,rag1.id,'RAG-15 is a child of RAG-1');
  assert.ok((await service.invoke('paperclip.task',{id:rag1.id})).subtasks.includes(rag15.id),'the imported parent lists its subtasks (S22)');
  assert.equal(rag15.assigneeLabel,'CTO');assert.equal(rag15.priority,'critical');
  assert.equal(ws.tasks.find(x=>x.key==='RAG-8')!.status,'done','done issues arrive verified');
  assert.equal(ws.tasks.find(x=>x.key==='RAG-11')!.status,'todo','backlog becomes todo');
  const roster=ws.agents.filter(a=>a.id.startsWith('member:')&&ws.tasks.some(x=>x.projectId===oss.id));
  const cto=roster.find(a=>a.name==='CTO')!, ceo=roster.find(a=>a.name==='CEO')!;
  assert.equal(cto.title,'Chief Technology Officer');assert.equal(cto.model,'claude-opus-5-5');assert.equal(cto.adapter,'Claude Code');
  assert.ok(roster.some(a=>a.reportsTo===ceo.id),'reporting lines survive');
  const detail=await service.invoke('paperclip.task',{id:rag15.id});
  const sourceComments=(raw.perIssue[raw.issues.find((i:Json)=>i.identifier==='RAG-15').id].comments as Json[]).filter(c=>!c.deletedAt);
  const imported=detail.comments.filter(c=>c.id.startsWith('pc:'));
  assert.equal(imported.length,sourceComments.length);
  assert.deepEqual(imported.map(c=>c.createdAt),sourceComments.map(c=>c.createdAt),'in order, with their times');
  assert.equal(imported[0].author.label,sourceComments[0].authorAgentId?raw.agents.find((a:Json)=>a.id===sourceComments[0].authorAgentId).name:'You');
  // Decisions: answered ones are history; pending human-only ones are Needs you and stay unresolved.
  const pendingSource=Object.values(raw.perIssue as Json).flatMap((x:any)=>x.interactions??[]).filter((i:Json)=>i.status==='pending').length+Object.values(raw.perIssue as Json).flatMap((x:any)=>x.approvals??[]).filter((a:Json)=>a.status==='pending').length;
  assert.equal(report.needsYou,pendingSource);
  assert.equal(ws.inbox.filter(i=>i.id.startsWith('import:')).length,pendingSource);
  // Idempotent: a second run updates, never duplicates.
  const membersBefore=(await service.invoke('project.members.list',{projectId:oss.id})).members.filter(m=>!m.revokedAt).length;
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const again=await service.invoke('paperclip.import',{companyId:COMPANY});
  assert.deepEqual(again.projects,{created:0,updated:2});
  assert.equal(again.tasks.created,0);assert.equal(again.comments,0,'comments already carried over are not added twice');
  assert.equal((await service.invoke('project.list',undefined)).length,2);
  const members=(await service.invoke('project.members.list',{projectId:oss.id})).members.filter(m=>!m.revokedAt);
  assert.equal(members.length,membersBefore,'no duplicate roster members');
  assert.ok(raw.agents.filter((a:Json)=>a.status!=='terminated').every((a:Json)=>members.some(m=>m.name===a.name)),'every active agent is on the Roster');
});

test('a started task runs in its own worktree of the project folder, never the checkout itself',async t=>{
  const {service,repo}=await fixture(t);
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  await service.invoke('paperclip.config.set',{mode:'off'});
  const ws=await service.invoke('paperclip.snapshot',{});
  const rag15=ws.tasks.find(x=>x.key==='RAG-15')!;
  // RAG-8 is done, so its dispatch is refused: Start fails, and takes back the worktree and folder it made.
  const rag8=ws.tasks.find(x=>x.key==='RAG-8')!;
  const foldersBefore=(await service.invoke('app.snapshot',undefined)).folders.length;
  await assert.rejects(()=>service.invoke('paperclip.task.start',{taskId:rag8.id}));
  assert.doesNotMatch(execFileSync('git',['-C',repo,'worktree','list'],{encoding:'utf8'}),/muster\/rag-8/,'a failed Start leaves no worktree behind');
  assert.equal((await service.invoke('app.snapshot',undefined)).folders.length,foldersBefore,'nor a linked folder');
  // RAG-15 is blocked in Paperclip; the founder moves it back to todo before starting it.
  await service.invoke('paperclip.task.update',{taskId:rag15.id,status:'todo'});
  // C18: CTO's imported runner (Claude Code, claude-opus-5-5) does not exist on this machine. Start stops and asks for a model for CTO
  // instead of quietly running on the project default; nothing is left behind.
  await assert.rejects(()=>service.invoke('paperclip.task.start',{taskId:rag15.id}),/Choose a model for CTO/);
  assert.doesNotMatch(execFileSync('git',['-C',repo,'worktree','list'],{encoding:'utf8'}),/muster\/rag-15/,'a blocked Start leaves no worktree behind');
  assert.equal((await service.invoke('app.snapshot',undefined)).chats.filter(c=>!c.archived).length,0,'and no live chat');
  const project=(await service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  const cto=(await service.invoke('project.members.list',{projectId:project.id})).members.find(m=>m.name==='CTO')!;
  await service.invoke('project.members.update',{projectId:project.id,id:cto.id,runner:{providerId:'hybrow',model:'m'}});
  const started=await service.invoke('paperclip.task.start',{taskId:rag15.id});
  assert.equal(started.branch,'muster/rag-15');
  assert.notEqual(started.worktree,repo,'not the checkout');
  const chat=(await service.invoke('app.snapshot',undefined)).chats.find(c=>c.id===started.chatId)!;
  const folder=(await service.invoke('app.snapshot',undefined)).folders.find(f=>f.id===chat.folderId)!;
  assert.equal(folder.path,started.worktree,'the run works in the worktree');
  const branches=execFileSync('git',['-C',repo,'worktree','list'],{encoding:'utf8'});
  assert.match(branches,/muster\/rag-15/);
  // Starting again reuses the task's worktree instead of failing on the checked-out branch; the dispatch refusal is what surfaces.
  await assert.rejects(()=>service.invoke('paperclip.task.start',{taskId:rag15.id}),(e:Error)=>!/already checked out/.test(e.message));
  assert.match(execFileSync('git',['-C',repo,'worktree','list'],{encoding:'utf8'}),/muster\/rag-15/,'a reused worktree is kept when a Start fails');
});

test('#183 the scheduler runs an imported project\u2019s task in a worktree, never in the checkout',async t=>{
  const {service,repo}=await fixture(t);
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  await service.invoke('paperclip.config.set',{mode:'off'});
  const ws=await service.invoke('paperclip.snapshot',{});
  const rag15=ws.tasks.find(x=>x.key==='RAG-15')!;
  const project=(await service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  const cto=(await service.invoke('project.members.list',{projectId:project.id})).members.find(m=>m.name==='CTO')!;
  await service.invoke('project.members.update',{projectId:project.id,id:cto.id,runner:{providerId:'hybrow',model:'m'}});
  await service.invoke('paperclip.task.update',{taskId:rag15.id,status:'todo'});
  await service.invoke('project.scheduler.set',{projectId:project.id,autoDispatch:true});
  const until=async(check:()=>Promise<boolean>)=>{for(let n=0;n<100;n++){if(await check())return true;await new Promise(r=>setTimeout(r,50));}return false;};
  const started=await until(async()=>(await service.invoke('app.snapshot',undefined)).chats.some(c=>c.projectId===project.id));
  assert.ok(started,'the scheduler started a run');
  assert.match(execFileSync('git',['-C',repo,'worktree','list'],{encoding:'utf8'}),/muster\/rag-\d+/,'in a worktree made for the task');
  await service.invoke('project.scheduler.set',{projectId:project.id,autoDispatch:false});
  await until(async()=>(await service.invoke('app.snapshot',undefined)).chats.every(c=>c.status!=='running'&&c.status!=='stopping'));
  await new Promise(r=>setTimeout(r,300));
  const snap=await service.invoke('app.snapshot',undefined);
  const checkout=snap.folders.find(f=>f.id===project.primaryFolderId)!;
  assert.ok(checkout);
  assert.ok(snap.chats.filter(c=>c.projectId===project.id).every(c=>c.folderId!==checkout.id),'no scheduled run works in the checkout');
  assert.ok(snap.chats.some(c=>c.projectId===project.id&&/muster-rag-\d+$/.test(snap.folders.find(f=>f.id===c.folderId)?.path??'')),'the run is in a task\u2019s worktree');
  // #434: the scheduled run's worktree carries the task's history too.
  const runPath=snap.folders.find(f=>f.id===snap.chats.find(c=>c.projectId===project.id&&c.folderId!==checkout.id)?.folderId)!.path;
  assert.match(await readFile(join(runPath,'.muster','task','THREAD.md'),'utf8'),/oldest first/,'the scheduled run starts with the task\u2019s history');
});

test('#434 Start and the scheduler bring an imported task\u2019s history: the whole thread and the documents in .muster/task of its worktree, and a brief that points at them',async t=>{
  const {raw,service,prompts}=await fixture(t);
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  await service.invoke('paperclip.config.set',{mode:'off'});
  const ws=await service.invoke('paperclip.snapshot',{});
  const rag15=ws.tasks.find(x=>x.key==='RAG-15')!;
  const project=(await service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  const cto=(await service.invoke('project.members.list',{projectId:project.id})).members.find(m=>m.name==='CTO')!;
  await service.invoke('project.members.update',{projectId:project.id,id:cto.id,runner:{providerId:'hybrow',model:'m'}});
  await service.invoke('paperclip.task.update',{taskId:rag15.id,status:'todo'});
  const started=await service.invoke('paperclip.task.start',{taskId:rag15.id});
  const dir=join(started.worktree,'.muster','task');
  const source=(raw.perIssue[raw.issues.find((i:Json)=>i.identifier==='RAG-15').id].comments as Json[]).filter(c=>!c.deletedAt);
  const thread=await readFile(join(dir,'THREAD.md'),'utf8');
  assert.ok(source.length>0);
  assert.match(thread,new RegExp(`${source.length} comments?, oldest first`),'every imported comment is on disk');
  assert.equal((await readFile(join(dir,'.gitignore'),'utf8')),'*\n');
  assert.match(await readFile(join(dir,'TASK.md'),'utf8'),/# RAG-15 · /);
  assert.ok(execFileSync('git',['-C',started.worktree,'status','--porcelain'],{encoding:'utf8'}).split('\n').every(l=>!l.includes('.muster')),'never part of the work');
  const until=async(check:()=>boolean)=>{for(let n=0;n<100&&!check();n++)await new Promise(r=>setTimeout(r,50));return check();};
  assert.ok(await until(()=>prompts.some(p=>p.cwd===started.worktree)),'the run started');
  const prompt=prompts.find(p=>p.cwd===started.worktree)!.prompt;
  assert.ok(prompt.includes(`read ${dir}/TASK.md, THREAD.md (the whole thread, ${source.length} comment`),'the first turn is pointed at the history');
  assert.match(prompt,/This task came from Muster Server/);
});

test('#183 when the scheduler cannot make a worktree for an imported project\u2019s task, nothing runs in the checkout instead',async t=>{
  const {service,repo}=await fixture(t);
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  await service.invoke('paperclip.config.set',{mode:'off'});
  const ws=await service.invoke('paperclip.snapshot',{});
  const project=(await service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  const cto=(await service.invoke('project.members.list',{projectId:project.id})).members.find(m=>m.name==='CTO')!;
  await service.invoke('project.members.update',{projectId:project.id,id:cto.id,runner:{providerId:'hybrow',model:'m'}});
  await service.invoke('paperclip.task.update',{taskId:ws.tasks.find(x=>x.key==='RAG-15')!.id,status:'todo'});
  await rm(join(repo,'.git'),{recursive:true,force:true}); // the checkout is no longer a git repository: no worktree can be made
  await service.invoke('project.scheduler.set',{projectId:project.id,autoDispatch:true});
  await new Promise(r=>setTimeout(r,1200));
  await service.invoke('project.scheduler.set',{projectId:project.id,autoDispatch:false});
  const snap=await service.invoke('app.snapshot',undefined);
  assert.equal(snap.chats.filter(c=>c.projectId===project.id).length,0,'no run started in the checkout');
  const activity=(await service.invoke('project.work',{projectId:project.id,activityLimit:60})).activity.items;
  assert.ok(activity.some((a:any)=>a.kind==='scheduler.worktree'&&/worktree/.test(a.summary)),'and the project says why');
});

test('#248 a task you deleted in Muster is not made again by the next import; Restore brings it back',async t=>{
  const {service}=await fixture(t);
  const importAgain=async()=>{await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});const r=await service.invoke('paperclip.import',{companyId:COMPANY});await service.invoke('paperclip.config.set',{mode:'off'});return r;};
  await importAgain();
  const oss=(await service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  const find=async()=>(await service.invoke('paperclip.snapshot',{})).tasks.filter(x=>x.key==='RAG-15');
  const [before]=await find();assert.ok(before);
  const tasksBefore=(await service.invoke('project.work',{projectId:oss.id,activityLimit:1})).tasks.items.length;
  const full=await service.invoke('project.tasks.get',{projectId:oss.id,id:before!.id});
  await service.invoke('project.tasks.delete',{projectId:oss.id,id:before!.id,revision:full.revision});
  assert.equal((await find()).length,0,'deleted here');
  const again=await importAgain();
  assert.equal((await find()).length,0,'the import does not make it again');
  assert.deepEqual(again.deleted.map(d=>[d.kind,d.key]),[['task','RAG-15']],'and the report says what it left out');
  assert.match(again.notes.join('\n'),/you deleted here was left out \(RAG-15\)/);
  assert.equal((await service.invoke('project.work',{projectId:oss.id,activityLimit:1})).tasks.items.length,tasksBefore-1);
  await importAgain();assert.equal((await find()).length,0,'still deleted on every later import');
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const plan=await service.invoke('paperclip.import.plan',{companyId:COMPANY});
  assert.deepEqual(plan.deleted?.map(d=>[d.kind,d.key]),[['task','RAG-15']],'the import list offers it for restore');
  const source=plan.deleted![0]!.id;
  await service.invoke('paperclip.config.set',{mode:'off'});
  assert.deepEqual(await service.invoke('paperclip.import.restore',{kind:'task',id:source}),{restored:true});
  const back=await importAgain();
  assert.equal((await find()).length,1,'restored: made again, once');
  assert.deepEqual(back.deleted,[]);
  await importAgain();assert.equal((await find()).length,1,'and not duplicated');
  await assert.rejects(()=>service.invoke('paperclip.import.restore',{kind:'nope',id:source} as never),/Unknown item/);
});

test('#182 a project you deleted in Muster is not made again (no stray copy); Restore brings it back with its tasks',async t=>{
  const {service}=await fixture(t);
  const importAgain=async()=>{await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});const r=await service.invoke('paperclip.import',{companyId:COMPANY});await service.invoke('paperclip.config.set',{mode:'off'});return r;};
  await importAgain();
  const projects=async()=>(await service.invoke('project.list',undefined));
  const total=(await projects()).length, oss=(await projects()).find(p=>p.name==='OSS Manager')!;
  await service.invoke('project.delete',{id:oss.id});
  assert.equal((await projects()).length,total-1);
  const again=await importAgain();
  assert.equal((await projects()).length,total-1,'no new project appears in its place');
  assert.equal((await projects()).filter(p=>p.name==='OSS Manager').length,0);
  assert.deepEqual(again.deleted.filter(d=>d.kind==='project').map(d=>d.label),['OSS Manager']);
  assert.deepEqual(again.projects,{created:0,updated:total-1},'the others are updated as usual');
  const ws=await service.invoke('paperclip.snapshot',{});
  assert.equal(ws.tasks.filter(x=>x.source==='paperclip'||true).filter(x=>x.key==='RAG-15').length,0,'its tasks stay away too');
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const plan=await service.invoke('paperclip.import.plan',{companyId:COMPANY});
  assert.deepEqual(plan.deleted?.map(d=>[d.kind,d.label]),[['project','OSS Manager']]);
  assert.ok(!plan.projects.some(p=>p.name==='OSS Manager'),'it is not offered for import');
  await service.invoke('paperclip.config.set',{mode:'off'});
  await service.invoke('paperclip.import.restore',{kind:'project',id:plan.deleted![0]!.id});
  const back=await importAgain();
  assert.equal((await projects()).filter(p=>p.name==='OSS Manager').length,1,'restored: one project');
  assert.equal(back.projects.created,1);
  assert.equal((await service.invoke('paperclip.snapshot',{})).tasks.filter(x=>x.key==='RAG-15').length,1,'with its tasks');
  assert.equal((await importAgain()).projects.created,0,'and it is not made a third time');
});

test('#248 the import store: a deletion is kept by the Paperclip id, once; restoring forgets the link to the deleted copy',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const store=new SqliteImportStore(new DatabaseSync(':memory:'));
  store.setMap('project','p-src','p-muster','RAG',{companyId:'c1',name:'OSS',imported:{name:'OSS'}});
  store.setMap('task','t-src','t-muster','RAG-1',{projectId:'p-muster',companyId:'c1',imported:{title:'Fix it'}});
  assert.deepEqual(store.sourceOf('task','t-muster'),{sourceId:'t-src',companyId:'c1',key:'RAG-1',label:'Fix it'});
  assert.equal(store.sourceOf('task','nobody'),undefined);
  store.bury('task','t-src','c1','RAG-1','Fix it');store.bury('task','t-src','c1','RAG-1','Fix it');
  assert.equal(store.buried('task','t-src'),true);assert.equal(store.buried('project','t-src'),false,'kinds are kept apart');
  assert.equal(store.tombstones('c1').length,1,'one row per deleted item');
  assert.equal(store.tombstones('other').length,0,'another org does not see it');
  store.bury('project','p-src','c1','RAG','OSS');
  assert.equal(store.restore('project','p-src'),true);
  assert.equal(store.map('project','p-src'),undefined,'the link to the deleted project goes');
  assert.equal(store.map('task','t-src'),undefined,'and the links of its tasks');
  assert.equal(store.restore('project','p-src'),false,'restoring twice is harmless');
  assert.equal(store.buried('task','t-src'),true,'a task deleted on its own stays deleted');
});

test('a company-wide approval that is also an issue approval keeps its task and project',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const store=new SqliteImportStore(new DatabaseSync(':memory:'));
  const row={sourceId:'approval:a1',kind:'approval:hire',title:'Hire QA',status:'pending',detail:'',at:'2026-09-29T00:00:00.000Z',pending:true};
  store.putHistory({...row,taskId:'task-7',projectId:'project-b'});
  store.putHistory({...row,taskId:null,projectId:'project-a',status:'approved',detail:'ok',pending:false});
  assert.deepEqual(store.history().map(h=>[h.taskId,h.projectId,h.status,h.pending]),[['task-7','project-b','approved',false]],'the later company row updates the status only');
  store.putHistory({...row,sourceId:'approval:a2',taskId:null,projectId:'project-a'});
  store.putHistory({...row,sourceId:'approval:a2',taskId:null,projectId:null});
  assert.equal(store.history().find(h=>h.sourceId==='approval:a2')!.projectId,'project-a','a missing project never clears one');
});

test('a remote Paperclip never makes Muster link or read a local path; the report says to link it yourself',async t=>{
  const {service,calls}=await fixture(t);
  await service.invoke('paperclip.config.set',{mode:'custom',baseUrl:'https://pc.example.com',companyId:COMPANY});
  const report=await service.invoke('paperclip.import',{companyId:COMPANY});
  assert.ok(calls.every(c=>c.method==='GET'));
  const projects=await service.invoke('project.list',undefined);
  assert.ok(projects.every(p=>p.folderIds.length===0),'no folder from the server is added');
  assert.equal((await service.invoke('app.snapshot',undefined)).folders.length,0);
  assert.ok(report.notes.some(n=>/OSS Manager: its folder .* is on the server.*Link your own checkout/.test(n)));
});

test('founder decision: an import never writes into a project you made; each Paperclip project is its own project under its org',async t=>{
  const {raw,service,calls,repo}=await fixture(t);
  // The founder's own projects, one of them with the very folder, name and repository Paperclip's projects use.
  const folder=await service.invoke('folder.add',{path:repo});
  const mine=await service.invoke('project.create',{name:'OSS Manager',goal:'My own goal',folderIds:[folder.id]});
  const named=await service.invoke('project.create',{name:'muster',goal:'Mine',folderIds:[]});
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const plan=await service.invoke('paperclip.import.plan',{companyId:COMPANY});
  assert.equal(plan.company?.name,'RagnarDataOps');assert.equal(plan.local,true);
  assert.ok(plan.projects.every(p=>p.existing==='new'&&!('suggestion' in p)),'nothing is matched to your projects');
  assert.equal(calls.filter(c=>c.method!=='GET').length,0,'planning is GET only');
  const report=await service.invoke('paperclip.import',{companyId:COMPANY});
  assert.ok(calls.every(c=>c.method==='GET'),'the importer never writes to Paperclip');
  assert.deepEqual(report.projects,{created:2,updated:0});
  const projects=await service.invoke('project.list',undefined);
  assert.equal(projects.length,4,'two new Paperclip projects beside your two');
  const untouched=projects.find(p=>p.id===mine.id)!;
  assert.equal(untouched.goal,'My own goal');assert.equal(untouched.folderIds.length,1,'your project keeps its folders');
  const snap=await service.invoke('paperclip.snapshot',{});
  assert.equal(snap.tasks.filter(x=>x.projectId===mine.id||x.projectId===named.id).length,0,'no Paperclip task landed in your projects');
  const paperclipProjects=snap.projects.filter(p=>p.org);
  assert.deepEqual(paperclipProjects.map(p=>p.org),['RagnarDataOps','RagnarDataOps'],'both are grouped under their org');
  assert.ok(snap.projects.filter(p=>!p.org).map(p=>p.id).sort().join()===[mine.id,named.id].sort().join(),'your projects carry no org');
  // Re-import updates the same two; still no write into yours.
  const again=await service.invoke('paperclip.import',{companyId:COMPANY});
  assert.deepEqual(again.projects,{created:0,updated:2});assert.equal(again.tasks.created,0);
  assert.equal((await service.invoke('project.list',undefined)).length,4);
  // Linked as well as imported: the project shows once (its imported copy), not twice.
  const linked=await service.invoke('paperclip.snapshot',{});
  assert.equal(linked.projects.filter(p=>p.name==='OSS Manager'&&p.org).length,1,'no duplicate of an imported project');
  // 'skip' leaves one out.
  const oss=plan.projects.find(p=>p.name==='OSS Manager')!;
  assert.ok(oss.taskCount>0);
  assert.equal(raw.projects.length,2);
});

test('an older import that filled one of your projects: that project is left alone and the Paperclip project is imported separately, with a note',async t=>{
  const {service,repo}=await fixture(t);
  const mine=await service.invoke('project.create',{name:'OSSMANAGER',goal:'My own goal',folderIds:[]});
  await service.invoke('project.tasks.add',{projectId:mine.id,title:'a task of mine',acceptance:'',dependencies:[]});
  const ossId=JSON.parse(await readFile(new URL('./fixtures/paperclip-rag/company.json',import.meta.url),'utf8')).projects.find((p:Json)=>p.name==='OSS Manager').id as string;
  // What 0.2.9 left behind: the Paperclip project mapped to your own project (no origin recorded).
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(join(dirname(repo),'muster-agent.sqlite'));t.after(()=>db.close());
  const store=new SqliteImportStore(db);
  store.setMap('project',ossId,mine.id,'RAG',{name:'OSS Manager',companyId:COMPANY});
  const plan=await service.invoke('paperclip.import.plan',{companyId:COMPANY});
  assert.equal(plan.projects.find(p=>p.id===ossId)!.existing,'ask','a task of yours is a hint, not proof');
  assert.equal(plan.projects.find(p=>p.id===ossId)!.added?.tasks,1);
  const report=await service.invoke('paperclip.import',{companyId:COMPANY,owners:{[ossId]:'mine'}});
  assert.ok(report.notes.some(n=>/earlier import filled your project “OSSMANAGER”.*left alone/.test(n)),JSON.stringify(report.notes));
  const projects=await service.invoke('project.list',undefined);
  assert.equal(projects.find(p=>p.id===mine.id)!.goal,'My own goal');
  assert.equal((await service.invoke('paperclip.snapshot',{})).tasks.filter(x=>x.projectId===mine.id).length,1,'only your own task');
  assert.equal(projects.filter(p=>p.name==='OSS Manager').length,1,'the Paperclip project got its own project');
});

test('an imported agent gets its instruction bundle and its git identity applied (G11, S87)',async t=>{
  const {raw,service,calls}=await fixture(t);
  raw.bundle={'AGENTS.md':'You are the imported agent.','HEARTBEAT.md':'1. check the queue','notes/skip.txt':'ignored','TOOLS.md':'use rg'};
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  assert.ok(calls.every(c=>c.method==='GET'),'GET only');
  const project=(await service.invoke('project.list',undefined)).find(p=>!p.archived)!;
  const agent=(await service.invoke('project.members.list',{projectId:project.id})).members.find(m=>m.kind==='agent'&&m.id!=='agent')!;
  const view=await service.invoke('project.agent.gov.get',{projectId:project.id,memberId:agent.id});
  assert.equal(view.files.find(f=>f.name==='AGENTS.md')!.text,'You are the imported agent.');
  assert.equal(view.files.find(f=>f.name==='HEARTBEAT.md')!.text,'1. check the queue');
  assert.equal(view.files.find(f=>f.name==='TOOLS.md')!.text,'use rg');
  assert.ok(view.governance.gitIdentity?.email.endsWith('.local'),'the recorded identity is applied');
  const before=view.revisions.length;
  await service.invoke('project.agent.files.save',{projectId:project.id,memberId:agent.id,name:'SOUL.md',text:'local edit'});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  const again=await service.invoke('project.agent.gov.get',{projectId:project.id,memberId:agent.id});
  assert.equal(again.files.find(f=>f.name==='SOUL.md')!.text,'local edit','a re-import keeps a bundle you edited');
  assert.ok(again.revisions.length>=before);
});

test('an instruction file the import cannot keep is counted in the report, not dropped silently',async t=>{
  const {raw,service}=await fixture(t);
  raw.bundle={'AGENTS.md':'You are the imported agent.','HUGE.md':'x'.repeat(40_000),'notes/odd name!.md':'text'};
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const report=await service.invoke('paperclip.import',{companyId:COMPANY});
  assert.ok(report.notes.some(n=>/instruction files were skipped/.test(n)),JSON.stringify(report.notes));
});

async function importTwice(t:TestContext,mutate:(raw:Json)=>void){
  const ctx=await fixture(t);
  await ctx.service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const first=await ctx.service.invoke('paperclip.import',{companyId:COMPANY});
  const oss=(await ctx.service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  const work=async()=>(await ctx.service.invoke('project.work',{projectId:oss.id})).tasks.items;
  return {...ctx,first,oss,work,again:async()=>{mutate(ctx.raw);return ctx.service.invoke('paperclip.import',{companyId:COMPANY});}};
}

test('C10/C11: a re-import keeps what you changed in Muster, applies the rest, and reports the conflicts',async t=>{
  const h=await importTwice(t,raw=>{
    const project=raw.projects.find((p:Json)=>p.name==='OSS Manager');project.name='OSS Manager (Paperclip rename)';project.description='Paperclip goal v2';
    raw.issues.find((i:Json)=>i.identifier==='RAG-11').title='RAG-11 retitled in Paperclip';
    raw.issues.find((i:Json)=>i.identifier==='RAG-12').title='RAG-12 retitled in Paperclip';
    raw.issues.find((i:Json)=>i.identifier==='RAG-12').priority='critical';
  });
  // The founder renames and re-goals the project, edits one task, and moves another by hand.
  await h.service.invoke('project.update',{id:h.oss.id,name:'Ops Dashboard',goal:'My goal'});
  const meta=new Map<string,string>();void meta;
  const ws=await h.service.invoke('paperclip.snapshot',{});
  const t11=ws.tasks.find(x=>x.key==='RAG-11')!,t12=ws.tasks.find(x=>x.key==='RAG-12')!,t13=ws.tasks.find(x=>x.key==='RAG-13')!;
  const item=(await h.work()).find(x=>x.id===t11.id)!;
  await h.service.invoke('project.tasks.edit',{projectId:h.oss.id,id:t11.id,revision:item.revision,patch:{title:'Founder renamed this task',priority:0}});
  const item13=(await h.work()).find(x=>x.id===t13.id)!;
  await h.service.invoke('project.tasks.setState',{projectId:h.oss.id,id:t13.id,revision:item13.revision,state:'review'});
  const report=await h.again();
  const project=(await h.service.invoke('project.list',undefined)).find(p=>p.id===h.oss.id)!;
  assert.equal(project.name,'Ops Dashboard','your project name stays');assert.equal(project.goal,'My goal','your goal stays');
  const tasks=await h.work();
  assert.equal(tasks.find(x=>x.id===t11.id)!.title,'Founder renamed this task','your task edit stays');
  assert.equal(tasks.find(x=>x.id===t11.id)!.priority,0);
  assert.equal(tasks.find(x=>x.id===t12.id)!.title,'RAG-12 retitled in Paperclip','an untouched task follows Paperclip');
  assert.equal(tasks.find(x=>x.id===t12.id)!.priority,0,'critical');
  assert.equal(tasks.find(x=>x.id===t13.id)!.state,'review','a status you set here stays');
  const fields=report.conflicts.map(c=>`${c.scope}:${c.field}`).sort();
  assert.ok(fields.includes('project:name')&&fields.includes('project:goal')&&fields.includes('task:title'),JSON.stringify(report.conflicts));
  assert.equal(report.conflicts.find(c=>c.field==='title')!.kept,'Founder renamed this task');
  // And a second re-import with nothing new reports the same kept edits but creates nothing.
  const third=await h.service.invoke('paperclip.import',{companyId:COMPANY});
  assert.equal(third.tasks.created,0);
  assert.equal((await h.service.invoke('project.list',undefined)).find(p=>p.id===h.oss.id)!.name,'Ops Dashboard');
  const snap=await h.service.invoke('paperclip.snapshot',{});
  assert.equal(snap.projects.find(p=>p.id===h.oss.id)!.editedHere,true,'the project says it was edited here');
});

test('C4: an issue deleted in Paperclip is cancelled and flagged "Removed in Paperclip" on re-import, and the report says so',async t=>{
  const h=await importTwice(t,raw=>{raw.issues=raw.issues.filter((i:Json)=>i.identifier!=='RAG-13');});
  const ws=await h.service.invoke('paperclip.snapshot',{});
  const gone=ws.tasks.find(x=>x.key==='RAG-13')!;
  const report=await h.again();
  assert.equal(report.removed,1);assert.ok(report.notes.some(n=>/deleted on Muster Server/.test(n)));
  const after=(await h.service.invoke('paperclip.snapshot',{})).tasks.find(x=>x.id===gone.id)!;
  assert.equal(after.status,'cancelled');assert.equal(after.removedInPaperclip,true);
  assert.equal((await h.service.invoke('paperclip.task',{id:gone.id})).task.removedInPaperclip,true);
  // Idempotent: it is not counted twice.
  assert.equal((await h.service.invoke('paperclip.import',{companyId:COMPANY})).removed,0);
});

test('C4 safety: an issue Paperclip merely stops listing (but still serves) is never cancelled',async t=>{
  const h=await importTwice(t,()=>undefined);
  const hidden=h.raw.issues.find((i:Json)=>i.identifier==='RAG-13') as Json;
  h.raw.issues=h.raw.issues.filter((i:Json)=>i!==hidden);
  const realFetch=globalThis.fetch;
  globalThis.fetch=(async(input:string|URL,init?:RequestInit)=>new URL(String(input)).pathname===`/api/issues/${hidden.id}`?new Response(JSON.stringify(hidden),{status:200}):realFetch(input,init)) as typeof fetch;
  t.after(()=>{globalThis.fetch=realFetch;});
  const report=await h.service.invoke('paperclip.import',{companyId:COMPANY});
  assert.equal(report.removed,0);
});

test('C15: an agent waiting for hire approval is not imported as an active Roster member; the report says why',async t=>{
  const h=await importTwice(t,()=>undefined);
  void h;
  const ctx=await fixture(t);
  ctx.raw.agents.push({id:'agent-nova',name:'Nova',role:'engineer',title:'Data Engineer',status:'pending_approval',reportsTo:ctx.raw.agents[0].id,adapterType:'process',adapterConfig:{}});
  await ctx.service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const report=await ctx.service.invoke('paperclip.import',{companyId:COMPANY});
  for(const project of await ctx.service.invoke('project.list',undefined))assert.ok(!(await ctx.service.invoke('project.members.list',{projectId:project.id})).members.some(m=>m.name==='Nova'),'Nova is not a member');
  assert.ok(report.notes.some(n=>/Nova is waiting for approval on Muster Server/.test(n)),JSON.stringify(report.notes));
});

test('C16: the importer writes no "Edited…" or "Task: todo → …" entries into task threads',async t=>{
  const h=await importTwice(t,raw=>{raw.issues.find((i:Json)=>i.identifier==='RAG-12').title='retitled';});
  await h.again();
  const ws=await h.service.invoke('paperclip.snapshot',{});
  for(const task of ws.tasks.filter(x=>x.projectId===h.oss.id)){
    const detail=await h.service.invoke('paperclip.task',{id:task.id});
    assert.deepEqual(detail.comments.filter(c=>!c.id.startsWith('pc:')&&!c.id.startsWith('delegation:')),[],`${task.key}: only imported comments (delegation notices are derived when the thread is read, never written by the importer)`);
  }
});

test('C14: labels, documents with revisions, work products and routines come across; a task with no project is reported, never skipped silently',async t=>{
  const ctx=await fixture(t);
  const rag12=ctx.raw.issues.find((i:Json)=>i.identifier==='RAG-12');
  rag12.labels=[{id:'l1',name:'bug',color:'#e11d48'}];
  ctx.raw.issues.push({...ctx.raw.issues[0],id:'orphan-1',identifier:'RAG-99',projectId:null,parentId:null,title:'No project',status:'todo'});
  const realFetch=globalThis.fetch;
  globalThis.fetch=(async(input:string|URL,init?:RequestInit)=>{
    const url=new URL(String(input)),path=url.pathname.replace(/^\/api/,'');
    const json=(v:unknown)=>new Response(JSON.stringify(v),{status:200,headers:{'content-type':'application/json'}});
    if(path===`/issues/${rag12.id}/documents`)return json([{id:'d1',key:'plan',title:'Q4 plan',format:'markdown',body:'# Plan v3',latestRevisionNumber:3,updatedAt:'2026-09-30T00:00:00.000Z',createdAt:'2026-09-29T00:00:00.000Z'}]);
    if(path===`/issues/${rag12.id}/documents/plan/revisions`)return json([{revisionNumber:3,changeSummary:'add dashboard',createdAt:'2026-09-30T00:00:00.000Z'},{revisionNumber:2,changeSummary:'add ship',createdAt:'2026-09-29T12:00:00.000Z'},{revisionNumber:1,changeSummary:'first draft',createdAt:'2026-09-29T00:00:00.000Z'}]);
    if(path===`/issues/${rag12.id}/work-products`)return json([{id:'w1',type:'pull_request',provider:'github',title:'PR #12',url:'https://github.com/x/y/pull/12',status:'ready_for_review',summary:'Kafka',createdAt:'2026-09-30T00:00:00.000Z'}]);
    if(path===`/companies/${COMPANY}/routines`)return json([{id:'rt1',projectId:ctx.raw.projects[0].id,title:'Weekly digest',description:'Summarise',status:'active',concurrencyPolicy:'coalesce_if_active',catchUpPolicy:'skip_missed',triggers:[{kind:'schedule',enabled:true,cronExpression:'0 9 * * 1',timezone:'UTC'}]}]);
    return realFetch(input,init);
  }) as typeof fetch;
  t.after(()=>{globalThis.fetch=realFetch;});
  await ctx.service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const report=await ctx.service.invoke('paperclip.import',{companyId:COMPANY});
  assert.equal(report.noProject,1);assert.ok(report.notes.some(n=>/1 issue has no project on Muster Server \(RAG-99\)/.test(n)),JSON.stringify(report.notes));
  await ctx.service.invoke('paperclip.config.set',{mode:'off'});
  const ws=await ctx.service.invoke('paperclip.snapshot',{});
  const task=ws.tasks.find(x=>x.key==='RAG-12')!;
  assert.deepEqual(task.labels,[{name:'bug',color:'#e11d48'}]);
  const detail=await ctx.service.invoke('paperclip.task',{id:task.id});
  const doc=detail.cards.find(c=>c.kind==='document')!;
  assert.ok(doc&&doc.kind==='document'&&doc.key==='plan'&&doc.revision===3&&doc.body==='# Plan v3'&&doc.revisions.length===3);
  const wp=detail.cards.find(c=>c.kind==='workproduct')!;
  assert.ok(wp&&wp.kind==='workproduct'&&wp.type==='pull_request'&&wp.url==='https://github.com/x/y/pull/12');
  const automations=await ctx.service.invoke('automations.list',undefined);
  const routine=automations.find(a=>a.name==='Weekly digest')!;
  assert.ok(routine&&routine.paused,'the routine is an automation, paused');
  const again=await ctx.service.invoke('paperclip.import',{companyId:COMPANY});void again;
  assert.equal((await ctx.service.invoke('automations.list',undefined)).filter(a=>a.name==='Weekly digest').length,1,'idempotent');
});

test('A9: a Custom URL on loopback is a Paperclip on this Mac: its folders are linked (a symlinked path finds the folder already added); a remote one never is',async t=>{
  const {raw,service,repo}=await fixture(t);
  const {symlinkSync}=await import('node:fs');
  const link=join(dirname(repo),'checkout-link');symlinkSync(repo,link);
  for(const p of raw.projects)if(p.codebase?.localFolder)p.codebase.localFolder=link;
  const known=await service.invoke('folder.add',{path:repo});
  await service.invoke('paperclip.config.set',{mode:'custom',baseUrl:'http://127.0.0.1:3101',companyId:COMPANY});
  const plan=await service.invoke('paperclip.import.plan',{companyId:COMPANY});
  assert.equal(plan.local,true,'the plan knows the folders are this Mac’s');
  await service.invoke('paperclip.import',{companyId:COMPANY});
  const oss=(await service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  assert.deepEqual(oss.folderIds,[known.id],'the symlinked path resolves to the folder you already added, not a second one');
  assert.equal((await service.invoke('app.snapshot',undefined)).folders.length,1);
  await service.invoke('paperclip.config.set',{mode:'custom',baseUrl:'https://pc.example.com',companyId:COMPANY});
  assert.equal((await service.invoke('paperclip.import.plan',{companyId:COMPANY})).local,false,'a remote server’s folders are not this Mac’s');
});

/** A provider whose runs wait until they are stopped, so a task stays running while the test stops it. */
async function slowFixture(t:TestContext){
  const ctx=await fixture(t);
  const waiting=new Map<string,()=>void>();
  const provider:ProviderAdapter={info:()=>[{id:'hybrow',name:'Hybrow',available:true,identityMasked:'configured',models:[{id:'m',name:'m'}]}],
    stop:async chatId=>{waiting.get(chatId)?.();return true;},dispose(){},
    async run(input){input.onTurnAccepted?.({threadId:`thr-${input.chat.id}`,turnId:'t1',dispatchState:'dispatched'});await new Promise<void>(resolve=>{waiting.set(input.chat.id,resolve);});return {status:'completed',finalMessage:'stopped',dispatchState:'dispatched'};}};
  const dataDir=dirname(ctx.repo);
  await ctx.service.dispose();
  const service=createAgentService({dataDir,provider,onEvent(){}});
  t.after(()=>service.dispose());
  return {...ctx,service};
}
const until=async<T>(fn:()=>Promise<T|undefined|false>,label:string)=>{for(let i=0;i<200;i++){const v=await fn();if(v)return v as T;await new Promise(r=>setTimeout(r,30));}throw new Error(`timed out waiting for ${label}`);};

test('E6: the stop variants work on tasks of an imported project: Stop keeps it blocked, Stop and cancel cancels, Stop and mark done goes to review, never straight to Done',async t=>{
  const {service}=await slowFixture(t);
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  const oss=(await service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  for(const member of (await service.invoke('project.members.list',{projectId:oss.id})).members.filter(m=>m.kind==='agent'&&m.id!=='agent'))await service.invoke('project.members.update',{projectId:oss.id,id:member.id,runner:{providerId:'hybrow',model:'m'}});
  const ws=await service.invoke('paperclip.snapshot',{});
  const state=async(id:string)=>(await service.invoke('project.work',{projectId:oss.id})).tasks.items.find(x=>x.id===id)!.state;
  const run=async(key:string)=>{const task=ws.tasks.find(x=>x.key===key)!;await service.invoke('paperclip.task.update',{taskId:task.id,status:'todo'});await service.invoke('paperclip.task.start',{taskId:task.id});await until(async()=>(await state(task.id))==='running','running');return task;};
  const stop=(id:string,mode:string)=>service.invoke('project.tasks.stop',{projectId:oss.id,id,mode} as never);
  const settled=async(id:string)=>until(async()=>{const s=await state(id);return s!=='running'&&s!=='needs-input'?s:false;},'settled');
  const keep=await run('RAG-12');await stop(keep.id,'keep');assert.equal(await settled(keep.id),'blocked');
  const cancel=await run('RAG-13');await stop(cancel.id,'cancel');assert.equal(await settled(cancel.id),'cancelled');
  const done=await run('RAG-11');await stop(done.id,'done');
  const final=await settled(done.id);assert.ok(final==='implemented'||final==='review',`went to ${final}, never verified`);
});

test('E9: delegated child tasks show as Delegated cards on an imported parent, and a comment on an imported task is kept for its next run',async t=>{
  const {service,raw}=await fixture(t);
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  await service.invoke('paperclip.config.set',{mode:'off'});
  const ws=await service.invoke('paperclip.snapshot',{});
  const parent=ws.tasks.find(x=>x.key==='RAG-1')!,child=ws.tasks.find(x=>x.key==='RAG-15')!;
  assert.equal(child.parentId,parent.id);
  const detail=await service.invoke('paperclip.task',{id:parent.id});
  const card=detail.cards.find(c=>c.kind==='delegated'&&c.taskId===child.id)!;
  assert.ok(card&&card.kind==='delegated'&&card.key==='RAG-15'&&card.from===parent.assigneeLabel&&card.to===child.assigneeLabel,'who handed which piece to whom');
  // The comment backstop: no run is live, so the comment is kept in the project mailbox for the owner's next run, not lost.
  const comment=await service.invoke('paperclip.comment',{taskId:child.id,body:'Please rebase first.'});
  assert.match(comment.body,/Please rebase first\./);
  const project=(await service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  const mail=await service.invoke('mailbox.list',{projectId:project.id,limit:50});
  assert.ok(mail.messages.some(m=>/Please rebase first\./.test(m.body)&&m.state!=='acked'),'kept in the mailbox');
  void raw;
});

/** What 0.2.9 / 0.3.0 left behind: a Muster project holding imported tasks, with map rows that carry no `origin`, no last-imported values,
 *  imported comments, history (an approval, a document) and a Roster member profile. `ownTask`: the user also has a task of their own in it. */
async function seedLegacy(t:TestContext,fx:Awaited<ReturnType<typeof fixture>>,input:{name:string;goal:string;ownTask?:boolean;tasks?:number}){
  const {raw,service,repo}=fx;
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(join(dirname(repo),'muster-agent.sqlite'));t.after(()=>db.close());
  const store=new SqliteImportStore(db);
  const oss=raw.projects.find((p:Json)=>p.name==='OSS Manager') as Json;
  const project=await service.invoke('project.create',{name:input.name,goal:input.goal,folderIds:[]});
  if(input.ownTask)await service.invoke('project.tasks.add',{projectId:project.id,title:'my own task',acceptance:'',dependencies:[]});
  store.setMap('project',oss.id,project.id,'RAG',{name:'OSS Manager',companyId:COMPANY,repo:null});
  const issues=(raw.issues as Json[]).filter(i=>i.projectId===oss.id).slice(0,input.tasks??3);
  const member=await service.invoke('project.members.add',{projectId:project.id,name:'CTO',kind:'agent',role:'agent'});
  store.setMap('member',`${oss.id}:cto`,member.id,project.id,{memberId:member.id,name:'CTO',title:'Chief Technology Officer',role:'cto',runner:{runtime:'Claude Code',providerId:'claude-code',model:null,modelProvider:null}});
  const tasks:string[]=[];let comments=0;
  for(const issue of issues){
    const task=await service.invoke('project.tasks.add',{projectId:project.id,title:issue.title,acceptance:'',dependencies:[]});tasks.push(task.id);
    store.setMap('task',issue.id,task.id,issue.identifier,{parentSourceId:issue.parentId??null,status:issue.status,projectId:project.id});
    for(const c of (raw.perIssue[issue.id]?.comments??[]) as Json[])if(store.addComment({sourceId:c.id,taskId:task.id,authorKind:'user',authorLabel:'You',body:c.body??'',createdAt:c.createdAt??'',runId:null}))comments++;
    store.putHistory({sourceId:`approval:${issue.id}`,kind:'approval:hire',taskId:task.id,projectId:project.id,title:`Approve ${issue.identifier}`,status:'pending',detail:'',at:'2026-09-29T00:00:00.000Z',pending:true});
  }
  const counts=()=>({
    comments:tasks.reduce((n,id)=>n+store.comments(id).length,0),mapped:tasks.filter(id=>store.taskMeta(id)).length,
    history:store.history(project.id).length,roster:store.roster(project.id).length,
  });
  return {project,tasks,issues,counts,store,oss,member,comments};
}

test('upgrade M1a: your own project that shares the Paperclip project’s name is not overwritten and not moved under the org',async t=>{
  const fx=await fixture(t);
  const seeded=await seedLegacy(t,fx,{name:'OSS Manager',goal:'My own goal',ownTask:true});
  const plan=await fx.service.invoke('paperclip.import.plan',{companyId:COMPANY});
  const row=plan.projects.find(p=>p.name==='OSS Manager')!;
  assert.equal(row.existing,'ask','a task of yours in it is only a hint');assert.deepEqual(row.added,{tasks:1,members:0,chats:0},'the plan shows what you added');
  await fx.service.invoke('paperclip.import',{companyId:COMPANY,owners:{[seeded.oss.id]:'mine'}});
  const projects=await fx.service.invoke('project.list',undefined);
  const mine=projects.find(p=>p.id===seeded.project.id)!;
  assert.equal(mine.goal,'My own goal');assert.equal(mine.name,'OSS Manager');
  const snap=await fx.service.invoke('paperclip.snapshot',{});
  assert.equal(snap.projects.find(p=>p.id===seeded.project.id)!.org??null,null,'still listed as yours');
  assert.equal(projects.filter(p=>p.name==='OSS Manager').length,2,'the Paperclip project is a separate one');
  assert.ok(snap.projects.some(p=>p.id!==seeded.project.id&&p.org==='RagnarDataOps'&&p.name==='OSS Manager'));
});

/** The records of a project the importer made and of an empty one of yours that the importer filled are the same, so the plan asks. */
async function asked(t:TestContext,seed:{name:string;goal:string;tasks?:number},touch:(fx:Awaited<ReturnType<typeof fixture>>,seeded:Awaited<ReturnType<typeof seedLegacy>>)=>Promise<void>){
  const fx=await fixture(t);const seeded=await seedLegacy(t,fx,seed);await touch(fx,seeded);
  const plan=await fx.service.invoke('paperclip.import.plan',{companyId:COMPANY});
  assert.equal(plan.projects.find(p=>p.id===seeded.oss.id)!.existing,'ask','never guessed');
  const unanswered=await fx.service.invoke('paperclip.import',{companyId:COMPANY});
  assert.ok(unanswered.notes.some(n=>/cannot be told from one of yours by its records/.test(n)),JSON.stringify(unanswered.notes));
  const after=(await fx.service.invoke('project.list',undefined)).filter(p=>p.name!=='Muster');
  assert.equal(after.length,1,'an unanswered project is left out: no second copy, nothing changed (the company’s other project is imported as usual)');
  assert.equal(after[0].id,seeded.project.id);
  return {fx,seeded};
}

test('upgrade M1b: an import-made project the user renamed is asked about, and answered Made by the import it is updated in place: no duplicate, the rename kept and reported',async t=>{
  const {fx,seeded}=await asked(t,{name:'OSS Manager',goal:'Imported goal'},async fx=>void fx);
  await fx.service.invoke('project.update',{id:seeded.project.id,name:'Founder renamed it'});
  const report=await fx.service.invoke('paperclip.import',{companyId:COMPANY,owners:{[seeded.oss.id]:'made'}});
  const projects=(await fx.service.invoke('project.list',undefined)).filter(p=>p.name!=='Muster');
  assert.equal(projects.length,1,'no duplicate project');
  assert.equal(projects[0].name,'Founder renamed it','the rename is kept, not overwritten');
  assert.ok(report.conflicts.some(c=>c.scope==='project'&&c.field==='name'),'and reported');
  assert.equal((await fx.service.invoke('paperclip.snapshot',{})).projects.find(p=>p.id===seeded.project.id)!.org,'RagnarDataOps');
});

test('upgrade M1c: an import-made project paused (or otherwise reconfigured) after the import is still recognised: the scheduler is not evidence',async t=>{
  const {fx,seeded}=await asked(t,{name:'OSS Manager',goal:'Imported goal'},async (fx,seeded)=>{await fx.service.invoke('project.scheduler.set',{projectId:seeded.project.id,paused:true,concurrency:4});});
  await fx.service.invoke('paperclip.import',{companyId:COMPANY,owners:{[seeded.oss.id]:'made'}});
  assert.equal((await fx.service.invoke('project.list',undefined)).filter(p=>p.name!=='Muster').length,1,'no duplicate');
});

test('upgrade M1d: an import-made project with no tasks (a Roster only) is handled: asked about, never duplicated',async t=>{
  const {fx,seeded}=await asked(t,{name:'OSS Manager',goal:'Imported goal',tasks:0},async fx=>void fx);
  assert.equal(seeded.tasks.length,0);
  await fx.service.invoke('paperclip.import',{companyId:COMPANY,owners:{[seeded.oss.id]:'made'}});
  assert.equal((await fx.service.invoke('project.list',undefined)).filter(p=>p.name!=='Muster').length,1,'no duplicate of the empty project');
});

test('upgrade M1e: an empty project of yours that you touched and an import filled within two minutes is asked about; answered Mine it stays yours, not under the org',async t=>{
  const {fx,seeded}=await asked(t,{name:'OSS Manager',goal:'My own goal'},async (fx,seeded)=>{await fx.service.invoke('project.scheduler.set',{projectId:seeded.project.id,concurrency:3});});
  const report=await fx.service.invoke('paperclip.import',{companyId:COMPANY,owners:{[seeded.oss.id]:'mine'}});
  const projects=await fx.service.invoke('project.list',undefined);
  assert.equal(projects.find(p=>p.id===seeded.project.id)!.goal,'My own goal');
  assert.equal(projects.filter(p=>p.name==='OSS Manager').length,2,'the Paperclip project is its own');
  assert.equal((await fx.service.invoke('paperclip.snapshot',{})).projects.find(p=>p.id===seeded.project.id)!.org??null,null);
  assert.ok(report.notes.some(n=>/left alone, with everything it holds/.test(n)));
});

test('upgrade M1f: a project whose history began long before the import wrote anything is yours without asking',async t=>{
  const fx=await fixture(t);const seeded=await seedLegacy(t,fx,{name:'OSS Manager',goal:'My own goal'});
  const {DatabaseSync}=await import('node:sqlite');const team=new DatabaseSync(join(dirname(fx.repo),'muster-project-team.sqlite'));t.after(()=>team.close());
  team.prepare("UPDATE project_members SET created_at = ? WHERE project_id = ? AND id = 'agent'").run(new Date(Date.now()-3_600_000).toISOString(),seeded.project.id);
  const plan=await fx.service.invoke('paperclip.import.plan',{companyId:COMPANY});
  assert.equal(plan.projects.find(p=>p.id===seeded.oss.id)!.existing,'detached');
});

test('upgrade M2: importing again after an older import keeps the old project’s comments, history, keys and roster, and gives the new project its own copies',async t=>{
  const fx=await fixture(t);
  const seeded=await seedLegacy(t,fx,{name:'My OSS',goal:'Mine',ownTask:true});
  const before=seeded.counts();
  assert.ok(before.comments>0&&before.mapped===3&&before.history===3&&before.roster===1);
  await fx.service.invoke('paperclip.import',{companyId:COMPANY,owners:{[seeded.oss.id]:'mine'}});
  assert.deepEqual(seeded.counts(),before,'nothing moved out of your project');
  const projects=await fx.service.invoke('project.list',undefined);
  const fresh=projects.find(p=>p.name==='OSS Manager')!;
  const work=(await fx.service.invoke('project.work',{projectId:fresh.id})).tasks.items;
  const key=(await fx.service.invoke('paperclip.task',{id:work.find(x=>x.title===seeded.issues[1].title)!.id}));
  const expected=(fx.raw.perIssue[seeded.issues[1].id].comments as Json[]).filter(c=>!c.deletedAt).length;
  assert.equal(key.comments.filter(c=>c.id.startsWith('pc:')).length,expected,'every comment reaches the new project’s task');
  assert.equal(key.task.key,seeded.issues[1].identifier);
  const ws=await fx.service.invoke('paperclip.snapshot',{});
  assert.ok(ws.tasks.filter(x=>seeded.tasks.includes(x.id)).every(x=>x.key.startsWith('RAG-')),'the tasks an older import made keep their Paperclip keys');
  // A pending decision held by both your old project and the new one shows once in the Inbox.
  seeded.store.putHistory({sourceId:`approval:${seeded.issues[0].id}`,kind:'approval:hire',taskId:null,projectId:fresh.id,title:'Approve again',status:'pending',detail:'',at:'2026-09-30T00:00:00.000Z',pending:true});
  const inbox=(await fx.service.invoke('paperclip.snapshot',{})).inbox.filter(i=>i.id===`import:approval:${seeded.issues[0].id}`);
  assert.equal(inbox.length,1,'one Inbox row for one decision');
});

test('upgrade M2: a deleted imported project stays deleted (#182); restoring it and importing again brings back all its comments',async t=>{
  const fx=await fixture(t);
  await fx.service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await fx.service.invoke('paperclip.import',{companyId:COMPANY});
  const count=async()=>{let n=0;const ws=await fx.service.invoke('paperclip.snapshot',{});for(const x of ws.tasks)n+=(await fx.service.invoke('paperclip.task',{id:x.id})).comments.filter(c=>c.id.startsWith('pc:')).length;return n;};
  const first=await count();assert.ok(first>20);
  const project=(await fx.service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  await fx.service.invoke('project.delete',{id:project.id,confirm:project.name} as never).catch(()=>fx.service.invoke('project.delete',{id:project.id} as never));
  await fx.service.invoke('paperclip.import',{companyId:COMPANY});
  assert.ok((await count())<first,'deleted means deleted: the import does not make it again');
  const plan=await fx.service.invoke('paperclip.import.plan',{companyId:COMPANY});
  await fx.service.invoke('paperclip.import.restore',{kind:'project',id:plan.deleted!.find(d=>d.label==='OSS Manager')!.id});
  await fx.service.invoke('paperclip.import',{companyId:COMPANY});
  assert.equal(await count(),first,'restored: the re-created tasks carry every comment again');
});

test('review M3: an imported agent whose runner cannot be mapped (an adapter Muster has no provider for, or Claude without a model) blocks its task start instead of using the project default',async t=>{
  const {raw,service}=await fixture(t);
  // CTO runs a `process` adapter; every other agent is a model-less Claude Code agent.
  for(const a of raw.agents as Json[]){if(a.name==='CTO'){a.adapterType='process';a.adapterConfig={command:'true'};}else if(a.adapterType==='claude_local'){a.adapterConfig={};}}
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  const ws=await service.invoke('paperclip.snapshot',{});
  const owned=(name:string)=>ws.tasks.find(x=>x.assigneeLabel===name&&x.status!=='done'&&x.status!=='cancelled')!;
  const cto=owned('CTO');
  await service.invoke('paperclip.task.update',{taskId:cto.id,status:'todo'}).catch(()=>undefined);
  await assert.rejects(()=>service.invoke('paperclip.task.start',{taskId:cto.id}),/Choose a model for CTO/);
  const other=ws.tasks.find(x=>x.assigneeLabel==='CEO'||x.assigneeLabel==='COO'||x.assigneeLabel==='Planner')!;
  await service.invoke('paperclip.task.update',{taskId:other.id,status:'todo'}).catch(()=>undefined);
  await assert.rejects(()=>service.invoke('paperclip.task.start',{taskId:other.id}),/Choose a model for/);
  assert.equal((await service.invoke('app.snapshot',undefined)).chats.filter(c=>!c.archived).length,0,'no live chat was left for either');
  // Choosing a runner for the agent unblocks it.
  const project=(await service.invoke('project.list',undefined)).find(p=>p.name==='OSS Manager')!;
  const member=(await service.invoke('project.members.list',{projectId:project.id})).members.find(m=>m.name==='CTO')!;
  await service.invoke('project.members.update',{projectId:project.id,id:member.id,runner:{providerId:'hybrow',model:'m'}});
  const started=await service.invoke('paperclip.task.start',{taskId:cto.id});
  assert.ok(started.chatId);
});

test('review S2: the light badge read carries the org of each imported project and the linked company, so the sidebar needs no workspace snapshot for grouping',async t=>{
  const {service}=await fixture(t);
  const own=await service.invoke('project.create',{name:'Mine',goal:'',folderIds:[]});
  assert.deepEqual((await service.invoke('paperclip.badge',{})).orgs,{},'a user who never imported has no orgs');
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  const badge=await service.invoke('paperclip.badge',{});
  const imported=(await service.invoke('project.list',undefined)).filter(p=>p.id!==own.id);
  assert.deepEqual(Object.keys(badge.orgs!).sort(),imported.map(p=>p.id).sort());
  assert.ok(Object.values(badge.orgs!).every(o=>o==='RagnarDataOps'));assert.equal(badge.company,'RagnarDataOps');assert.ok(!(own.id in badge.orgs!));
});

test('review S3: an imported approval can be decided only on the server and company it came from',async t=>{
  const {service,raw}=await fixture(t);
  raw.approvals.push({id:'ap-pending',companyId:COMPANY,type:'hire_agent',status:'pending',payload:{name:'Nova'},createdAt:'2026-09-30T00:00:00.000Z'});
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  await service.invoke('paperclip.import',{companyId:COMPANY});
  const approvalRows=async()=>(await service.invoke('paperclip.snapshot',{})).inbox.filter(i=>i.id.startsWith('import:approval:'));
  const same=await approvalRows();
  assert.ok(same.length>0);assert.ok(same.every(i=>i.approvalId&&i.approvalVerbs?.length===3),'linked to the server it was imported from');
  await service.invoke('paperclip.config.set',{mode:'custom',baseUrl:'https://other.example.com',companyId:COMPANY});
  assert.ok((await approvalRows()).every(i=>!i.approvalId),'another server: no decision buttons');
  await service.invoke('paperclip.config.set',{mode:'local',companyId:'00000000-0000-4000-8000-000000000999'});
  assert.ok((await approvalRows()).every(i=>!i.approvalId),'another company on the same server: none either');
});

test('review S5: tasks imported before last-imported values were recorded keep every difference as yours on the first re-import, and say so',async t=>{
  const fx=await fixture(t);
  const seeded=await seedLegacy(t,fx,{name:'OSS Manager',goal:'Imported goal'});
  const [edited,same]=seeded.tasks;
  const item=(await fx.service.invoke('project.work',{projectId:seeded.project.id})).tasks.items.find(x=>x.id===edited)!;
  await fx.service.invoke('project.tasks.edit',{projectId:seeded.project.id,id:edited,revision:item.revision,patch:{title:'Edited before upgrading'}});
  const report=await fx.service.invoke('paperclip.import',{companyId:COMPANY,owners:{[seeded.oss.id]:'made'}});
  const tasks=(await fx.service.invoke('project.work',{projectId:seeded.project.id})).tasks.items;
  assert.equal(tasks.find(x=>x.id===edited)!.title,'Edited before upgrading','your pre-upgrade edit is kept');
  assert.ok(report.conflicts.some(c=>c.scope==='task'&&c.field==='title'&&c.kept==='Edited before upgrading'),'and reported');
  assert.equal(tasks.find(x=>x.id===same)!.title,seeded.issues[1].title,'a task with no difference is untouched');
  // From then on there is a baseline: a Paperclip change to an untouched task applies.
  const issue=(fx.raw.issues as Json[]).find(i=>i.id===seeded.issues[1].id)!;issue.title='Retitled in Paperclip';
  await fx.service.invoke('paperclip.import',{companyId:COMPANY,owners:{[seeded.oss.id]:'made'}});
  assert.equal((await fx.service.invoke('project.work',{projectId:seeded.project.id})).tasks.items.find(x=>x.id===same)!.title,'Retitled in Paperclip');
});

test('review S1 nit: with no Paperclip linked the snapshot still says what Resume can wake, so the local button is disabled when nothing is recorded',async t=>{
  const {service}=await fixture(t);
  const snap=await service.invoke('paperclip.snapshot',{});
  assert.equal(snap.paperclip,null);
  assert.deepEqual(snap.agentCounts,{active:0,paused:0,resumable:{paperclip:0,local:0,projects:{}}});
});

test('upgrade (e): an import-made project you added a task to is asked about, with what you added shown: left out until answered, never duplicated',async t=>{
  const fx=await fixture(t);const seeded=await seedLegacy(t,fx,{name:'OSS Manager',goal:'Imported goal',ownTask:true});
  const plan=await fx.service.invoke('paperclip.import.plan',{companyId:COMPANY});
  const row=plan.projects.find(p=>p.id===seeded.oss.id)!;
  assert.equal(row.existing,'ask');assert.deepEqual(row.added,{tasks:1,members:0,chats:0});
  const report=await fx.service.invoke('paperclip.import',{companyId:COMPANY});
  assert.ok(report.notes.some(n=>/\(you added 1 task\)/.test(n)),JSON.stringify(report.notes));
  assert.equal((await fx.service.invoke('project.list',undefined)).filter(p=>p.name!=='Muster').length,1,'no second project');
  await fx.service.invoke('paperclip.import',{companyId:COMPANY,owners:{[seeded.oss.id]:'made'}});
  const projects=(await fx.service.invoke('project.list',undefined)).filter(p=>p.name!=='Muster');
  assert.equal(projects.length,1,'answered "made by the import": updated in place, your task kept');
  assert.equal((await fx.service.invoke('project.work',{projectId:seeded.project.id})).tasks.items.some(x=>x.title==='my own task'),true);
});

test('upgrade (f): an import-made project that has a chat of yours (every task run makes one) is asked about, with the chat counted',async t=>{
  const fx=await fixture(t);const seeded=await seedLegacy(t,fx,{name:'OSS Manager',goal:'Imported goal'});
  await fx.service.invoke('chat.create',{projectId:seeded.project.id} as never);
  const plan=await fx.service.invoke('paperclip.import.plan',{companyId:COMPANY});
  const row=plan.projects.find(p=>p.id===seeded.oss.id)!;
  assert.equal(row.existing,'ask');assert.equal(row.added?.chats,1);assert.equal(row.added?.tasks,0);
  await fx.service.invoke('paperclip.import',{companyId:COMPANY});
  assert.equal((await fx.service.invoke('project.list',undefined)).filter(p=>p.name!=='Muster').length,1,'no duplicate while unanswered');
});

test('system comments from Paperclip are attributed to Paperclip, not You; a re-import corrects ones already imported, without counting them as new',async t=>{
  const {service,raw,repo}=await fixture(t);
  const issue=(raw.issues as Json[]).find(i=>i.identifier==='RAG-15')!;
  (raw.perIssue[issue.id].comments as Json[]).push({id:'sys-1',issueId:issue.id,body:'No live execution path: moved to blocked.',authorType:'system',authorAgentId:null,authorUserId:null,createdAt:'2026-09-30T10:00:00.000Z'});
  await service.invoke('paperclip.config.set',{mode:'local',companyId:COMPANY});
  const first=await service.invoke('paperclip.import',{companyId:COMPANY});
  const ws=await service.invoke('paperclip.snapshot',{});const task=ws.tasks.find(x=>x.key==='RAG-15')!;
  const notice=async()=>(await service.invoke('paperclip.task',{id:task.id})).comments.find(c=>c.id==='pc:sys-1')!;
  assert.deepEqual([(await notice()).author.kind,(await notice()).author.label],['system','Muster Server']);
  // What an earlier version stored: the same comment as "You".
  const {DatabaseSync}=await import('node:sqlite');const db=new DatabaseSync(join(dirname(repo),'muster-agent.sqlite'));t.after(()=>db.close());
  db.prepare("UPDATE paperclip_import_comments SET author_kind = 'user', author_label = 'You' WHERE source_id = 'sys-1'").run();
  assert.equal((await notice()).author.label,'You');
  const again=await service.invoke('paperclip.import',{companyId:COMPANY});
  assert.equal(again.comments,0,'a correction is not a new comment');
  assert.deepEqual([(await notice()).author.kind,(await notice()).author.label],['system','Muster Server'],'corrected');
  assert.equal((await service.invoke('paperclip.import',{companyId:COMPANY})).comments,0);
  assert.ok(first.comments>0);
});
