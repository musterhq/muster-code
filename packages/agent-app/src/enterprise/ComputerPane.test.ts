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
// Spec: MUS-SPEC-15-1162Z (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162z)
test('Review an app observation and stop native work without applying a late action',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-chat-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'},
      loader:{'.png':'dataurl','.woff2':'dataurl'},stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
        import React from 'react';
        import {createRoot} from 'react-dom/client';
        import {ComputerPane} from './ComputerPane';
        const calls=[];let resolve;let stopped=0;
        window.entry={run:async(op,args)=>{
          calls.push(args.action);
          if(args.action==='list')return {apps:[{id:'first',name:'Notes'}]};
          if(args.action==='start')return {id:'first',name:'Notes',state:'opaque',text:'[8] Button Continue'};
          if(args.action==='plan')return await new Promise(r=>{resolve=r;});
          if(args.action==='stop')return {stopped:true};
          throw Error('unexpected');
        }};
        createRoot(document.querySelector('#root')).render(<ComputerPane workspace="team" requestId="request" target="Notes" conversation={crypto.randomUUID()} close={()=>stopped++}/>);
        const tick=()=>new Promise(resolve=>setTimeout(resolve,70));
        const set=(el,val,event)=>{
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,val);
          el.dispatchEvent(new Event(event,{bubbles:true}));
        };
        (async()=>{
          await tick();await tick();
          const click=async label=>{[...document.querySelectorAll('button')].find(x=>x.innerText.trim()===label)?.click();await tick()};
          const privateRead=!calls.includes('plan')&&document.body.innerText.includes('Button Continue');
          await click('Share with agent');await click('Stop');
          resolve({action:'click',element:8,summary:'Continue'});await tick();
          document.body.textContent=JSON.stringify({privateRead,calls,stopped,late:document.body.innerText.includes('Review action')});
        })();
      `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1280,820','--virtual-time-budget=2600','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the signed-in workspace workflow');
    assert.deepEqual(JSON.parse(result),{privateRead:true,calls:['start','plan','stop'],stopped:1,late:false});
  } finally {await rm(dir,{recursive:true,force:true});}
});
