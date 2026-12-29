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
// Spec: MUS-SPEC-15-1162V (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162v)
// Spec: MUS-SPEC-13-1178A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1178a)
test('Work slash commands and mentions never publish a private draft to the team',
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
        const work=home.workspaces[1];work.team=true;work.browser=true;work.browser_hosts=['example.test'];work.agent_name='Mira';home.workspaces=[work];
        let sent=0, posted='';
        window.entry={run:async (op,args)=>{
          if(op==='alongside')return true;
          if(op==='signin')return {origin:'https://example.test',opened:true};
          if(op==='home'||op==='complete')return home;
          if(op==='chats')return {site_id,rows:[{title:'Private issue',id:crypto.randomUUID()}]};
          if(op==='post'){sent++;posted=args.visibility+' '+args.body;return {site_id,rows:[{author:'Mira',owner:user,body:'Review ready',creation:'2026-12-28 12:00:00'}]};}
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
          const plus=document.querySelector('button[aria-label="Add files and more"]');
          plus.click();await tick();
          const add=document.querySelector('.composer-plus-popover');
          const visibleAdd=add.clientHeight>80&&add.scrollWidth<=add.clientWidth;
          plus.click();await tick();
          await type('Use my computer to open Notes');const denied=!document.querySelector('.work-tool-chip');
          await type('Do not use my browser');const negative=!document.querySelector('.work-tool-chip');
          await type('Please use my browser to read the dashboard');
          const browser=!!document.querySelector('.work-tool-chip')?.textContent.includes('Browser use');
          document.querySelector('.work-tool-chip')?.click();await tick();
          await type('Please use my browser to read the dashboard today');
          const removed=!document.querySelector('.work-tool-chip');
          await type('/');const slash=menu().includes('/new');await key('Escape');
          await type('@Mir');const agent=menu().includes('Mira');await key('Enter',true);const ime=area().value==='@Mir';await key('Enter');
          const inserted=area().value.includes('@Mira');
          document.querySelector('button[aria-label="Conversation tools"]').click();await tick();
          [...document.querySelectorAll('.conversation-tools button')].find(b=>b.innerText==='Discussion').click();await tick();
          await type('/');const team=menu().includes('/new');await key('Escape');
          await type('@');const popup=document.querySelector('.composer-caret-popover');
          const fits=popup.clientHeight>=120 && popup.getBoundingClientRect().top>=0 && popup.scrollWidth<=popup.clientWidth;
          const scoped=menu().includes('sam@example.test')&&!menu().includes('Private issue');
          await type('Please @Mir');await key('Enter');
          const inline=area().value==='Please @Mira '&&sent===0;
          await type(area().value+'review');area().closest('form').requestSubmit();await tick();
          const shared=document.body.innerText.includes('Review ready')&&posted==='Team Please @Mira review';
          document.body.textContent=JSON.stringify({visibleAdd,fits,denied,negative,browser,removed,slash,agent,ime,inserted,team,scoped,inline,shared,sent});
        })();
      `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1280,820','--virtual-time-budget=2600','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the signed-in workspace workflow');
    assert.deepEqual(JSON.parse(result),{visibleAdd:true,fits:true,denied:true,negative:true,browser:true,removed:true,slash:true,agent:true,ime:true,inserted:true,team:true,scoped:true,inline:true,shared:true,sent:1});
  } finally {await rm(dir,{recursive:true,force:true});}
});
