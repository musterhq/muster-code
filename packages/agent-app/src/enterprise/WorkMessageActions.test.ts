import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
// @ts-expect-error Shared headless browser locator is plain JavaScript.
import {headlessChromePath} from '../../tests/a11y-sim-1294-driver.mjs';

const chrome=headlessChromePath();
// Spec: MUS-SPEC-15-1162L (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162l)
test('Edit a work message as a follow-up and leave the original intact',
  {skip:chrome?false:'Requires headless Chromium'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-edit-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'},
      loader:{'.png':'dataurl','.woff2':'dataurl'},stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
      import './entry';
      const site_id='studio.example',user='maya@studio.example',original='Check the invoice',changed='Check the amended invoice';
      const home={user,site_id,name:'Studio',workspaces:[{id:'main',name:'Studio',agent:true,agent_name:'Mira',record_types:[],browser_hosts:[]}]};
      const rows=[{owner:user,body:original},{owner:user,author:'Mira',body:'Done'},{owner:'someone',body:'Not mine'},
        {owner:user,body:'password=fixture-only'},{owner:user,body:'https://studio.example/callback?code=fixture'}].map((r,i)=>({...r,creation:'2026-12-28 11:00:0'+i}));
      const copied=[],posts=[];
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>copied.push(value)}});
      window.entry={run:async(op,args)=>{
        if(op==='alongside')return true;
        if(op==='signin')return {origin:'https://studio.example',opened:true};
        if(op==='complete'||op==='home')return home;
        if(op==='post'){posts.push(args.body);rows.push({owner:user,body:args.body,creation:'2026-12-28 11:00:06'});}
        return {site_id,rows:['messages','post'].includes(op)?rows.slice():[]};
      }};
      const tick=()=>new Promise(resolve=>setTimeout(resolve,80)),q=selector=>document.querySelector(selector);
      const set=(el,value)=>{
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value);
        el.dispatchEvent(new Event('input',{bubbles:true}));
      };
      const edit=()=>q('[aria-label="Edit message"]'),field=()=>q('[aria-label="Edited message"]');
      (async()=>{
        await tick();set(q('#site'),site_id);await tick();q('form').requestSubmit();await tick();await tick();
        const count=label=>document.querySelectorAll('[aria-label="'+label+'"]').length;
        const results={own:count('Edit message')===1&&count('Copy message')===1};
        if(results.own){
          const composer=q('.composer textarea'),copy=q('[aria-label="Copy message"]');
          copy.focus();await tick();await tick();results.focus=getComputedStyle(copy.parentElement).opacity==='1';
          const clock=q('.mine time').getBoundingClientRect(),bubble=q('.mine > div');
          const control=copy.getBoundingClientRect();
          results.spacing=clock.right+5<=control.left&&bubble.getBoundingClientRect().bottom+4<=control.top&&getComputedStyle(bubble).whiteSpace==='pre-wrap';
          copy.click();await tick();results.copy=copied.length===1&&copied[0]===original;
          edit().click();await tick();
          results.explained=field().value===original&&document.activeElement===field()&&document.body.innerText.includes('original');
          field().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await tick();
          results.cancel=!field()&&document.activeElement===edit()&&!composer.value;
          edit().click();await tick();
          set(field(),'password=fixture-only');await tick();
          results.protected=q('[aria-label="Use as follow-up"]').disabled&&!composer.value&&!posts.length;
          set(field(),changed);await tick();
          q('[aria-label="Use as follow-up"]').click();await tick();
          results.prepared=!field()&&composer.value===changed&&posts.length===0&&q('.mine').innerText.includes(original);
          edit().click();await tick();results.preserved=!field()&&composer.value===changed;
          composer.form.requestSubmit();await tick();await tick();
          results.sent=posts.length===1&&posts[0]===changed&&q('.mine').innerText.includes(original);
          results.fits=document.documentElement.scrollWidth<=window.innerWidth;
        }
        document.body.textContent=JSON.stringify(results);
      })();
    `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><style>*{transition:none!important;animation:none!important}</style><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--disable-background-networking','--window-size=540,800','--virtual-time-budget=4000','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser finished the work message workflow');
    assert.deepEqual(JSON.parse(result),{own:true,focus:true,spacing:true,copy:true,explained:true,cancel:true,protected:true,prepared:true,preserved:true,sent:true,fits:true});
  } finally {await rm(dir,{recursive:true,force:true});}
});
