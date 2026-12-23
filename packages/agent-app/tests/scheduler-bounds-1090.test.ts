import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {ProjectTaskStore} from '../src/runtime/project-tasks.ts';
import {ProjectScheduler} from '../src/runtime/project-scheduler.ts';

// Synthetic invoices only. The ledger holds more than ten thousand tickets before the scheduler plans a pass.
const ROWS=10_001;
function ledger(t:{after(fn:()=>void):void}){
 const dir=mkdtempSync(join(tmpdir(),'muster-bounds-'));const store=new ProjectTaskStore(dir);
 store.setSchedule('finance',{autoDispatch:true,paused:false,concurrency:2,budgetMinutes:30,permissionMode:'workspace'});
 const db=new DatabaseSync(join(dir,'muster-project-tasks.sqlite'));
 db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${ROWS})
   INSERT INTO tasks(id,project_id,title,created_at,updated_at,priority,owner_kind,owner_id)
   SELECT 'held-'||i,'finance','Match invoice','2024','2024',0,'agent','paused-agent' FROM n;
   INSERT INTO tasks(id,project_id,title,created_at,updated_at,priority,owner_kind,owner_id) VALUES
     ('ready-a','finance','Check refund RF-220','2025','2025',3,'agent','agent-b'),
     ('ready-b','finance','Compare July campaign','2025','2025',3,'agent','agent-b'),
     ('ready-c','finance','Reconcile travel receipts','2025','2025',3,'agent','agent-b');`);
 db.close();
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true})});
 return store;
}
const mem=()=>{global.gc?.();return process.memoryUsage().heapUsed/1048576};

// Spec: MUS-SPEC-20-1090B (docs/spec/clauses/20-performance.md#mus-spec-20-1090b)
test('a paused owner with ten thousand ready tickets is skipped by the index, not hydrated one by one',t=>{
 const store=ledger(t);let probed=0;
 const scheduler=new ProjectScheduler({tasks:store,dispatch:async()=>{},stop:async()=>{},runnable:()=>true,changed:()=>{},
  held:task=>{probed++;return task.owner.kind==='agent'&&task.owner.id==='paused-agent'},
  heldOwners:()=>['paused-agent']});
 const before=mem(),started=performance.now();
 const planned=scheduler.plan('finance').map(x=>x.id);
 const ms=performance.now()-started;
 t.diagnostic(`plan with ${ROWS} held tickets: ${ms.toFixed(1)} ms, heap +${(mem()-before).toFixed(1)} MiB, per-ticket hold checks ${probed}`);
 assert.deepEqual(planned,['ready-a','ready-b']);
 assert.ok(probed<=4,`only the candidates that could start are checked one by one, saw ${probed}`);
 assert.ok(ms<500,`planning stays bounded, took ${ms} ms`);
 scheduler.dispose();
});

// Spec: MUS-SPEC-20-1090C (docs/spec/clauses/20-performance.md#mus-spec-20-1090c)
test('a paused project plans nothing and an unpaused one resumes with the same ledger',t=>{
 const store=ledger(t);
 const scheduler=new ProjectScheduler({tasks:store,dispatch:async()=>{},stop:async()=>{},runnable:()=>true,changed:()=>{},heldOwners:()=>['paused-agent']});
 store.setSchedule('finance',{autoDispatch:true,paused:true,concurrency:2,budgetMinutes:30,permissionMode:'workspace'});
 const started=performance.now();
 assert.deepEqual(scheduler.plan('finance'),[]);
 t.diagnostic(`paused plan: ${(performance.now()-started).toFixed(2)} ms`);
 store.setSchedule('finance',{autoDispatch:true,paused:false,concurrency:2,budgetMinutes:30,permissionMode:'workspace'});
 assert.deepEqual(scheduler.plan('finance').map(x=>x.id),['ready-a','ready-b']);
 scheduler.dispose();
});
