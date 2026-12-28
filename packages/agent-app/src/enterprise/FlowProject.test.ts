import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {ManagedSession} from '../main/enterprise/session.ts';
// @ts-expect-error Shared headless browser locator is plain JavaScript.
import {headlessChromePath} from '../../tests/a11y-sim-1294-driver.mjs';

const chrome=headlessChromePath();
// Spec: MUS-SPEC-15-1162O (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162o)
// Spec: MUS-SPEC-15-1171A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1171a)
test('An approved Implementor workspace opens a read-only task board and clears unavailable work',
  {skip:chrome?false:'Requires headless Chromium'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'implementation-board-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'},
      loader:{'.png':'dataurl','.woff2':'dataurl'},stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
      import './entry';
      const site_id='studio.example',user='maya@studio.example';
      const home={user,site_id,name:'Studio',workspaces:[{id:'north',name:'North Studio',agent:true,agent_name:'Mira',chat_access:'workspace',record_types:[],browser_hosts:[]}]};
      const tasks=[
        {id:'HI-TASK-1',title:'Confirm launch dates',status:'Waiting on Customer',owner:'Maya',kind:'Implementation',milestone:'Rollout',requirement:'REQ-1',start:'2026-12-15',due:'2026-12-20',overdue:'1',editable:'1'},
        {id:'HI-TASK-2',title:'Review test results',status:'Done',owner:'Kim',milestone:'Pilot',kind:'Development',due:'2026-12-10'}];
      const reads=[],unexpected=[];
      let mode='success';
      window.entry={run:async(op,args)=>{
        if(op==='alongside')return true;
        if(op==='signin')return {origin:'https://studio.example',opened:true};
        if(op==='complete'||op==='home')return home;
        if(op==='skills'&&args.workspace==='north'&&Object.keys(args).length===1)return {site_id,rows:[],personal_skills:false,personal_plugins:false};
        if(op==='flow_catalog')return {site_id,rows:[{name:'hybrowlabs_implementation__get_tasks',confirmation:'no',description:'Read tasks'}]};
        if(op==='implementationTasks'){
          reads.push(args);
          if(mode==='denied')throw Error('private server detail');
          return {site_id,rows:mode==='empty'?[]:tasks};
        }
        if(!['messages','chats','access_version'].includes(op))unexpected.push(op);
        return {site_id,rows:[]};
      }};
      const tick=()=>new Promise(resolve=>setTimeout(resolve,100)),q=selector=>document.querySelector(selector);
      const click=async label=>{Array.from(document.querySelectorAll('button')).find(el=>el.innerText.trim()===label||el.getAttribute('aria-label')===label)?.click();await tick();};
      (async()=>{
        await tick();const site=q('#site');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(site,site_id);
        site.dispatchEvent(new Event('input',{bubbles:true}));await tick();q('form').requestSubmit();await tick();await tick();
        await click('Projects');await tick();
        const text=()=>q('.managed-board')?.innerText||'';
        const results={loaded:text().includes('Rollout')&&text().includes('Pilot')&&text().includes('Maya')&&text().includes('1 of 2')};
        q('.hw-ticket summary')?.click();await tick();
        results.detail=text().includes('2026-12-20')&&text().includes('REQ-1')&&text().includes('Overdue');
        results.readOnly=!!q('.managed-board')&&!q('.managed-board :is(form,select,input)')&&!text().includes('Save');
        await click('Kanban');
        results.lanes=!!q('[data-lane="Waiting on Customer"]')&&!!q('[data-lane="Done"]')&&!q('[data-lane="Open"]');
        mode='denied';await click('Refresh implementation tasks');
        results.cleared=!q('.hw-ticket')&&!document.body.innerText.includes('private server detail')&&!!q('.managed-board [role=alert]');
        mode='empty';await click('Retry');
        results.empty=text().includes('No visible tasks')&&!!q('[data-lane="Planned"]')&&!!q('[aria-label="Group tickets"]')&&!q('.hw-ticket');
        results.scoped=reads.length===3&&reads.every(args=>JSON.stringify(args)===JSON.stringify({workspace:'north'}));
        results.unexpected=unexpected;
        document.body.textContent=JSON.stringify(results);
      })();
    `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--disable-background-networking','--window-size=1120,800','--virtual-time-budget=3000','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the task workflow');
    assert.deepEqual(JSON.parse(result),{loaded:true,detail:true,readOnly:true,lanes:true,cleared:true,empty:true,scoped:true,unexpected:[]});
  } finally {await rm(dir,{recursive:true,force:true});}
});


// Spec: MUS-SPEC-15-1162Q (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162q)
test('Managed sessions limit implementation reads to the authorized workspace task reader',async()=>{
  for (const mcp of [false,true]) {
    const name='hybrowlabs_implementation__get_tasks';
    const workspace='north', site_id='studio';
    let scenario='approved';
    const invocations=new Set<string>();
    const session=new ManagedSession(async(url,init)=>{
      if(url.endsWith('.discover'))return {message:{version:1,site_id,client_id:'desktop',mcp}};
      if(url.endsWith('.get_token'))return {access_token:'fixture'};
      const body=JSON.parse(String(init.body));
      if(body.method==='initialize')return {id:body.id,result:{protocolVersion:'2025-11-25'}};
      if(body.method==='notifications/initialized')return {};
      if(mcp) {
        assert.ok(url.endsWith('/api/v2/mcp'));
        assert.equal(body.method,'tools/call');
        assert.equal(body.params.name,'call_method');
      }
      const method=mcp?body.params.arguments.method:url.split('/api/method/')[1];
      const args=mcp?body.params.arguments.args:body;
      const reply=(data:unknown)=>mcp?{id:body.id,result:{structuredContent:{result:data}}}:{message:data};
      if(method==='muster_enterprise.api.home')return reply({site_id,user:'employee',workspaces:[{id:workspace,name:'North',agent:true}]});
      if(method==='muster_enterprise.api.flow_catalog'){
        assert.deepEqual(args,{workspace});
        return reply({site_id,tools:scenario==='removed'?[]:[{name,description:'Tasks',requires_confirmation:scenario==='gated'}]});
      }
      assert.equal(method,'muster_enterprise.api.flow_invoke');
      assert.deepEqual(args,{workspace,tool:name,arguments:{},request_id:args.request_id});
      assert.match(args.request_id,/^[a-f0-9-]{36}$/);
      assert.equal(invocations.has(args.request_id),false);
      invocations.add(args.request_id);
      return reply({site_id:scenario==='foreign'?'other':site_id,status:'success',
        request_id:scenario==='stale'?'previous':args.request_id,result:{
          milestones:[{name:'M1',title:'Pilot'}],tasks:[{name:'HI-1',title:'Check totals',status:'Planned',
            assigned_to:'Maya',milestone:'M1',kind:'Development',requirement:'REQ-1',due_date:'2026-12-24',
            is_overdue:true,private_notes:'not returned',editable:'1'}]}});
    });
    const start=await session.begin('https://studio.example');
    await session.finish(new URL(start.url).searchParams.get('state')!,'code');
    const read=()=>session.call('implementationTasks',{workspace,project:'foreign',tool:'write',arguments:'other',request_id:'reused'});
    assert.deepEqual(await read(),{site_id,rows:[{id:'HI-1',title:'Check totals',status:'Planned',owner:'Maya',
      milestone:'Pilot',kind:'Development',requirement:'REQ-1',start:'',due:'2026-12-24',overdue:'1'}]});
    for(scenario of ['removed','gated'])await assert.rejects(read());
    assert.equal(invocations.size,1);
    for(scenario of ['foreign','stale'])await assert.rejects(read());
    assert.equal(invocations.size,3);
  }
});
