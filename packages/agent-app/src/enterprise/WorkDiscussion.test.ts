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
// Spec: MUS-SPEC-13-1197A (docs/spec/clauses/13-1197-team-discussion.md#mus-spec-13-1197a)
test('Team discussion keeps the draft on failure, refreshes live and never duplicates a committed post',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-discussion-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'},
      loader:{'.png':'dataurl','.woff2':'dataurl'},stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
        import './entry';
        const site_id='example.test', user='Administrator';
        const work={private:true,record_types:[],browser_hosts:[],id:'work',name:'Studio',agent:true,agent_name:'Mira',team:true};
        const home={user,site_id,name:'Company',workspaces:[work]};
        const team=[{owner:'sam@example.test',creation:'2026-12-28 11:00:00',body:'Hello'}];
        const ids=[];let mode='commit-then-fail';
        window.entry={run:async (op,args)=>{
          if(op==='alongside')return true;
          if(op==='signin')return {origin:'https://example.test',opened:true};
          if(op==='home'||op==='complete')return home;
          if(op==='chats')return {site_id,rows:[]};
          if(op==='post'&&args.visibility==='Team'){
            ids.push(args.request_id);
            if(mode==='commit-then-fail')team.push({owner:user,creation:'2026-12-28 12:00:00',body:args.body,delivery:'sent',id:args.request_id});
            throw new Error('Request timed out');
          }
          if(op==='messages'&&args.visibility==='Team')return {site_id,rows:team.map(r=>({...r,delivery:r.id===args.receipt?r.delivery:''}))};
          return {site_id,rows:[]};
        }};
        const tick=(ms=70)=>new Promise(resolve=>setTimeout(resolve,ms));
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
          const send=async()=>{area().closest('form').requestSubmit();await tick(150)};
          document.querySelector('button[aria-label="Conversation tools"]').click();await tick();
          [...document.querySelectorAll('.conversation-tools button')].find(b=>b.innerText==='Discussion').click();await tick();
          await type('Shipping plan is ready');await send();
          const alert=document.querySelector('.send-failure[role="alert"]')?.innerText||'';
          const kept=area()?.value==='Shipping plan is ready'&&alert.includes('draft');
          const stayed=!!document.querySelector('.enterprise-compose')&&document.body.innerText.includes('Hello');
          team.push({owner:'sam@example.test',creation:'2026-12-28 12:01:00',body:'Teammate update'});
          await tick(4600);
          const text=document.body.innerText;
          const live=text.includes('Teammate update');
          const once=text.split('Shipping plan is ready').length-1===1&&!document.querySelector('.send-failure');
          const cleared=area()?.value==='';
          mode='fail';
          await type('Second note');await send();await send();
          const retried=ids.length===3&&ids[1]===ids[2]&&ids[0]!==ids[1]&&area()?.value==='Second note';
          document.body.textContent=JSON.stringify({kept,stayed,live,once,cleared,retried});
        })();
      `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1280,820','--virtual-time-budget=9000','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the team discussion workflow');
    assert.deepEqual(JSON.parse(result),{kept:true,stayed:true,live:true,once:true,cleared:true,retried:true});
  } finally {await rm(dir,{recursive:true,force:true});}
});
