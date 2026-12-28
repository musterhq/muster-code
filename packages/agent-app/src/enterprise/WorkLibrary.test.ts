import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
// @ts-expect-error The shared headless browser locator is plain JavaScript.
import {headlessChromePath} from '../../tests/a11y-sim-1294-driver.mjs';

const chrome=headlessChromePath();
// Spec: MUS-SPEC-15-11620A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-11620a)
test('Skills and plugins opens a searchable work library without losing a draft',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-chat-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'},
      loader:{'.png':'dataurl','.woff2':'dataurl'},stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
        import './entry';
        const site_id='example.test', user='Administrator';
        const base={private:true,record_types:[],browser_hosts:[]};
        const home={user,site_id,name:'Company',workspaces:[
          {...base,id:'main',name:'Main'}, {...base,id:'work',name:'Studio',agent:true,agent_name:'Mira'}
        ]};
        const work=home.workspaces[1];work.team=true;work.agent_name='Mira';home.workspaces=[work];
        let sent=0;
        window.entry={run:async (op,args)=>{
          if(op==='alongside')return true;
          if(op==='signin')return {origin:'https://example.test',opened:true};
          if(op==='home'||op==='complete')return home;
          if(op==='chats')return {site_id,rows:[{title:'Private issue',id:crypto.randomUUID()}]};
          if(op==='flow_catalog')return {site_id,rows:[{name:'example__save_update',confirmation:'yes',description:'Save a proposed update'},{name:'example__get_tasks',confirmation:'no',description:'Read project tasks'}]};
          if(op==='post')sent++;
          if(op==='messages'&&args.visibility==='Team')return {site_id,rows:[{owner:'sam@example.test',creation:'2026-12-28 11:00:00',body:'Hello'}]};
          return {site_id,rows:[]};
        }};
        const tick=()=>new Promise(resolve=>setTimeout(resolve,70));
        const set=(el,val,event)=>{
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,val);
          el.dispatchEvent(new Event(event,{bubbles:true}));
        };
        (async()=>{
          await tick();
          set(document.querySelector('#site'),'example.test','input');
          await tick();document.querySelector('form').requestSubmit();await tick();
          const area=()=>document.querySelector('.enterprise-compose textarea');
          const type=async value=>{area().focus();set(area(),value,'input');await tick()};
          const menu=()=>document.querySelector('.composer-caret-popover')?.innerText||'';
          const key=async (key,isComposing=false)=>{area().dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,isComposing}));await tick()};
          await type('Keep this draft');
          const launcher=[...document.querySelectorAll('aside button')].find(b=>b.innerText==='Skills & plugins');
          launcher?.click();await tick();
          const screen=document.querySelector('.work-library[open]');
          const loaded=!!screen&&screen.querySelectorAll('.plugins-card').length===2&&screen.innerText.includes('Inbox approval');
          if(screen){set(screen.querySelector('input'),'get tasks','input');await tick();}
          const filtered=screen?.querySelectorAll('.plugins-card').length===1;
          screen?.querySelector('.plugins-card')?.click();await tick();
          screen?.querySelector('.plugins-primary')?.click();await tick();
          const used=area().value.includes('Keep this draft')&&area().value.includes('example__get_tasks')&&!screen?.open;
          document.body.textContent=JSON.stringify({loaded,filtered,used,sent});
        })();
      `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1280,820','--virtual-time-budget=2600','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the signed-in workspace workflow');
    assert.deepEqual(JSON.parse(result),{loaded:true,filtered:true,used:true,sent:0});
  } finally {await rm(dir,{recursive:true,force:true});}
});
