import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {ProjectTaskStore} from '../src/runtime/project-tasks.ts';
import {ProjectScheduler} from '../src/runtime/project-scheduler.ts';

// Synthetic business events only: invoices, refunds and onboarding checks. No live data.
function fixture(concurrency=2){
 const dir=mkdtempSync(join(tmpdir(),'muster-coordination-'));const store=new ProjectTaskStore(dir);
 store.setSchedule('finance',{autoDispatch:true,paused:false,concurrency,budgetMinutes:30,permissionMode:'workspace'});
 const add=(title:string)=>store.createTask({projectId:'finance',title,acceptance:'Reply with evidence',dependencies:[],owner:{kind:'agent',id:'agent'}});
 return {dir,store,add,close(){store.close();rmSync(dir,{recursive:true,force:true})}};
}
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const make=(store:ProjectTaskStore,dispatch:(id:string)=>Promise<void>,leaseMs?:number,now?:()=>number)=>new ProjectScheduler({tasks:store,dispatch:async t=>dispatch(t.id),stop:async()=>{},runnable:()=>true,changed:()=>{},...(leaseMs?{leaseMs}:{}),...(now?{now}:{})});

// Spec: MUS-SPEC-12-1081A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1081a)
test('two dispatchers sharing one ledger never exceed the project limit or start a refund check twice',async()=>{
 const f=fixture(2);try{
  for(const title of ['Match invoice NS-1048','Check refund RF-220','Prepare onboarding HR-042','Compare July campaign','Reconcile travel receipts'])f.add(title);
  const started:string[]=[];let live=0,peak=0;
  const run=async(id:string)=>{started.push(id);live++;peak=Math.max(peak,live);await sleep(60);live--;};
  // Two processes can both plan before either claims: the claim itself enforces the limit.
  const all=f.store.listTasks('finance').items;
  const other=new ProjectTaskStore(f.dir);
  try{
   const a=new ProjectScheduler({tasks:f.store,dispatch:t=>run(t.id),stop:async()=>{},runnable:()=>true,changed:()=>{},
    admit:()=>{if(!started.length){
     const last=all.at(-1)!;
     other.startTask({projectId:'finance',id:last.id,revision:last.revision,requestId:'other',chatId:'other'});
     started.push(last.id);live++;
    }return {ok:true}}});
   await a.tick('finance');
  }finally{other.close()}
  assert.equal(started.length,2);
  assert.equal(new Set(started).size,started.length,'no task is started by both dispatchers');
  assert.ok(peak<=2,`at most 2 run at once, saw ${peak}`);
 }finally{f.close()}
});

// Spec: MUS-SPEC-12-1081B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1081b)
test('a slow start keeps its claim while its dispatcher is alive, so a second dispatcher does not repeat the handoff',async()=>{
 const f=fixture(2);try{
  f.add('Match invoice NS-1048');
  const started:string[]=[];
  const a=make(f.store,async id=>{started.push('a:'+id);await sleep(250);},60);
  const b=make(f.store,async id=>{started.push('b:'+id);},60);
  const slow=a.tick('finance');
  await sleep(150);
  await b.tick('finance');
  await slow;
  assert.deepEqual(started.map(s=>s.slice(0,1)),['a'],'only the first dispatcher started the task');
 }finally{f.close()}
});

// Spec: MUS-SPEC-12-1081C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1081c)
test('a dispatcher that dies mid-start is recovered once after its claim expires and expired claims are cleared',async()=>{
 const f=fixture(2);try{
  const task=f.add('Check refund RF-220');
  let at=1_000_000;const clock=()=>at;
  // The first dispatcher claims the task and then the process dies: nothing releases the claim.
  assert.ok(f.store.acquireLease('finance',task.id,'dead-process',60_000,at));
  const started:string[]=[];
  const b=new ProjectScheduler({tasks:f.store,leaseMs:60_000,now:clock,stop:async()=>{},runnable:()=>true,changed:()=>{},
   dispatch:async(t,claim)=>{
    const start={projectId:'finance',id:t.id,revision:t.revision};
    try{f.store.startTask({...start,requestId:'late',chatId:'late'},'scheduler',{holder:'dead-process',now:clock});started.push('late')}catch{}
    f.store.startTask({...start,requestId:'new',chatId:'new'},'scheduler',claim);
    started.push(t.id);
   }});
  assert.deepEqual(await b.tick('finance'),[],'the live claim blocks a second start');
  at+=61_000;
  assert.deepEqual(await b.tick('finance'),[task.id],'after expiry the task is recovered');
  assert.deepEqual(started,[task.id]);
  assert.equal(f.store.getTask(task.id)?.runChatId,'new');
  assert.equal(f.store.leasedTasks('finance',at).length,0);
 }finally{f.close()}
});

// Spec: MUS-SPEC-12-1081D (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1081d)
test('a handoff the provider already accepted is not delivered again for the same revision, but a failed start can be retried',async()=>{
 const f=fixture(2);try{
  const accepted=f.add('Reply to customer about damaged order'),flaky=f.add('Draft marketing brief');
  const sent:string[]=[];let fail=true;
  const s=make(f.store,async id=>{sent.push(id);if(id===flaky.id&&fail)throw new Error('worktree busy');});
  // The run was accepted but its state write was lost, so the task still looks ready.
  await s.tick('finance');
  const reopened=new ProjectTaskStore(f.dir);
  try{await make(reopened,async id=>{sent.push(id)}).tick('finance')}finally{reopened.close()}
  assert.equal(sent.filter(id=>id===accepted.id).length,1,'accepted handoff is never repeated at the same revision');
  assert.equal(sent.filter(id=>id===flaky.id).length,2,'a failed start is retried');
  fail=false;
  f.store.editTask({projectId:'finance',id:accepted.id,revision:0,patch:{title:'Revised reply'}});
  assert.deepEqual(await s.tick('finance'),[accepted.id],'only the edited task is a new revision; the retried one was accepted');
 }finally{f.close()}
});

// Spec: MUS-SPEC-12-1081F (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1081f)
test('a failing lease heartbeat is contained, surfaced, stops renewing and blocks the late start',async()=>{
 const f=fixture(2);try{
  f.add('Match invoice NS-1048');
  let renewals=0;const failures:string[]=[];
  const store=f.store as ProjectTaskStore;
  store.renewLease=()=>{renewals++;throw new Error('database is locked')};
  const s=new ProjectScheduler({tasks:store,leaseMs:90,stop:async()=>{},runnable:()=>true,changed:()=>{},failed:(_p,m)=>failures.push(m),
   dispatch:async(t,claim)=>{
    await sleep(400);
    assert.throws(()=>store.startTask({projectId:'finance',id:t.id,revision:t.revision,requestId:'late',chatId:'late'},'scheduler',claim),/another dispatcher|lost/i);
   }});
  assert.deepEqual(await s.tick('finance'),[]);
  const seen=renewals;await sleep(150);
  assert.equal(renewals,seen,'the timer stopped');
  assert.equal(renewals,1,'it gave up after the first failure instead of retrying every interval');
  assert.match(failures.join(' '),/lease|locked/i);
 }finally{f.close()}
});

// Spec: MUS-SPEC-12-1081G (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1081g)
test('shutting down during a slow start stops the heartbeat and never touches the closed ledger',async()=>{
 const f=fixture(2);let closed=false;try{
  f.add('Check refund RF-220');
  let renewals=0;const failures:string[]=[];
  const real=f.store.renewLease.bind(f.store);
  f.store.renewLease=(...a:Parameters<ProjectTaskStore['renewLease']>)=>{renewals++;return real(...a)};
  const s=new ProjectScheduler({tasks:f.store,leaseMs:60,stop:async()=>{},runnable:()=>true,changed:()=>{},failed:(_p,m)=>failures.push(m),
   dispatch:async()=>{await sleep(300)}});
  const pass=s.tick('finance');
  await sleep(50);
  s.dispose();f.store.close();closed=true;
  assert.deepEqual(await pass,[],'a start that finishes after shutdown is not reported as started');
  const seen=renewals;await sleep(120);
  assert.equal(renewals,seen,'no renewal after shutdown');
  assert.deepEqual(failures,[],'a clean shutdown is not a failure');
  assert.deepEqual(await s.tick('finance'),[],'a disposed scheduler starts nothing');
 }finally{if(!closed)f.store.close();rmSync(f.dir,{recursive:true,force:true})}
});

// Spec: MUS-SPEC-12-1081H (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1081h)
test('a receipt write error after the run was accepted neither fails the start nor allows a duplicate',async()=>{
 const f=fixture(2);try{
  const task=f.add('Reply to customer about damaged order');
  const failures:string[]=[];let sent=0;
  f.store.recordAccepted=()=>{throw new Error('disk full')};
  const s=new ProjectScheduler({tasks:f.store,stop:async()=>{},runnable:()=>true,changed:()=>{},failed:(_p,m)=>failures.push(m),
   dispatch:async(t,claim)=>{
    const requestId=f.store.workerId(t);
    f.store.startTask({projectId:'finance',id:t.id,revision:t.revision,requestId,chatId:'c1',worker:true},'scheduler',claim);
    assert.equal(f.store.acceptedRevisions('finance').has(t.id),false);
    sent++;
    f.store.confirmWorker('c1',requestId,'run-1');
   }});
  assert.deepEqual(await s.tick('finance'),[task.id],'the accepted run is still reported');
  assert.match(failures.join(' '),/disk full/);
  assert.deepEqual(await s.tick('finance'),[]);
  assert.equal(sent,1,'a retry never sends the handoff twice');
  assert.equal(f.store.acceptedRevisions('finance').get(task.id),task.revision,'the confirmed delivery survives the failed fallback write');
 }finally{f.close()}
});

// Spec: MUS-SPEC-20-1090A (docs/spec/clauses/20-performance.md#mus-spec-20-1090a)
test('priority and active work beyond the board limit participate in scheduling',async t=>{
 const {DatabaseSync}=await import('node:sqlite');
 const f=fixture(2);t.after(()=>f.close());
 const db=new DatabaseSync(join(f.dir,'muster-project-tasks.sqlite'));
 try {
  db.exec(`WITH RECURSIVE tickets(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM tickets WHERE i<10001)
    INSERT INTO tasks(id,project_id,title,created_at,updated_at,priority)
    SELECT 'old-'||i,'finance','Match receipt','2024','2024',2 FROM tickets;
    INSERT INTO tasks(id,project_id,title,created_at,updated_at,priority,status) VALUES
      ('urgent','finance','Stop duplicate payment','2025','2025',0,'todo'),
      ('active','finance','Inspect missing proof','2025','2025',1,'running');`);
 } finally {db.close();}
 let held=false;
 const scheduler=new ProjectScheduler({tasks:f.store,dispatch:async()=>{},stop:async()=>{},runnable:()=>true,changed:()=>{},held:task=>held&&task.id==='urgent'});
 const full=t.mock.method(f.store,'listTasks');
 assert.deepEqual(scheduler.plan('finance').map(x=>x.id),['urgent']);
 held=true;
 assert.deepEqual(scheduler.plan('finance').map(x=>x.id),['old-1']);
 assert.equal(full.mock.callCount(),0);
 scheduler.dispose();
});
