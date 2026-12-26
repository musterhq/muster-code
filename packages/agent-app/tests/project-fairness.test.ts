import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {ProjectTaskStore} from '../src/runtime/project-tasks.ts';
import {ProjectScheduler} from '../src/runtime/project-scheduler.ts';
import {FairTicker} from '../src/runtime/project-fairness.ts';

const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
function fixture(names:string[]){
  const dir=mkdtempSync(join(tmpdir(),'fair-')),store=new ProjectTaskStore(dir);
  for(const p of names){
    store.setSchedule(p,{autoDispatch:true,paused:false,concurrency:2,budgetMinutes:30,permissionMode:'workspace'});
    store.createTask({projectId:p,title:`Reconcile ${p}`,acceptance:'',dependencies:[],owner:{kind:'agent',id:'agent'}});
  }
  return {store,close(){store.close();rmSync(dir,{recursive:true,force:true})}};
}

// Spec: MUS-SPEC-12-1086E (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1086e)
test('a slow project does not starve other projects and shutdown or idleness cost nothing',async()=>{
  const f=fixture(['slow','b','c']);
  try{
    const order:string[]=[];let releaseSlow=()=>{};
    const gate=new Promise<void>(r=>{releaseSlow=r});
    const scheduler=new ProjectScheduler({tasks:f.store,stop:async()=>{},runnable:()=>true,changed:()=>{},
      dispatch:async t=>{order.push(t.projectId);if(t.projectId==='slow')await gate;}});
    const ticker=new FairTicker({projects:()=>f.store.autoProjects().sort(),tick:p=>scheduler.tick(p),maxConcurrent:2,sliceMs:20});
    const started=Date.now();
    await ticker.round();await ticker.round();await ticker.round();
    assert.ok(Date.now()-started<2000,'rounds return while the slow project is still running');
    assert.deepEqual(order.slice().sort(),['b','c','slow'],'every project got a turn while one was blocked');
    releaseSlow();await ticker.idle();
    const many=Array.from({length:150},(_,i)=>String(i)),visited=new Set<string>();
    const fast=new FairTicker({projects:()=>many,tick:async id=>{visited.add(id);},maxConcurrent:4,sliceMs:2000});
    await fast.round();
    assert.equal(visited.size,150,'do not wait 38 background intervals to check 150 idle projects');
    fast.dispose();
    let calls=0;
    const empty=new FairTicker({projects:()=>[],tick:async()=>{calls++},maxConcurrent:2,sliceMs:20});
    await empty.round();assert.equal(calls,0,'no projects, no work');
    const stopped=new FairTicker({projects:()=>['x'],tick:async()=>{calls++},maxConcurrent:2,sliceMs:20});
    stopped.dispose();await stopped.round();assert.equal(calls,0,'disposed tickers never tick');
    await sleep(10);
  }finally{f.close()}
});
