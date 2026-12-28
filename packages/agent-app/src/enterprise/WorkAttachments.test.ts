import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
// @ts-expect-error Shared headless browser locator is plain JavaScript.
import {headlessChromePath} from '../../tests/a11y-sim-1294-driver.mjs';

const chrome=headlessChromePath();
// Spec: MUS-SPEC-15-1162R (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162r)
test('Preview and remove local work attachment tiles without uploading the draft',
  {skip:chrome?false:'Requires headless Chromium'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-tiles-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'entry.js'),define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'},
      stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
      import './entry';
      const site_id='studio.example',user='maya@studio.example';
      const home={user,site_id,name:'Studio',workspaces:[{id:'north',name:'North Studio',agent:true,files:true,agent_name:'Mira',record_types:[],browser_hosts:[]}]};
      let personal=0,sends=0;
      Object.defineProperty(window,'muster',{get(){personal++;return undefined;}});
      window.entry={run:async(op,args)=>{
        if(op==='alongside')return true;
        if(op==='signin')return {origin:'https://studio.example',opened:true};
        if(op==='complete'||op==='home')return home;
        if(op==='post'||op==='document'||args?.files)sends++;
        return {site_id,rows:[]};
      }};
      const tick=()=>new Promise(resolve=>setTimeout(resolve,70)),q=selector=>document.querySelector(selector);
      const set=(el,value)=>{
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value);
        el.dispatchEvent(new Event('input',{bubbles:true}));
      };
      (async()=>{
        await tick();set(q('#site'),site_id);await tick();q('form').requestSubmit();await tick();await tick();
        const composer=q('.composer textarea');set(composer,'Review the drawings');await tick();
        const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        const transfer=new DataTransfer();
        transfer.items.add(new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],'plan.png'));
        transfer.items.add(new File(['x,y'],'budget.csv'));
        const picker=q('input[type=file][multiple][accept]');
        picker.files=transfer.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
        for(let i=0;i<12&&!q('[aria-label="Preview budget.csv"]');i++)await tick();
        await tick();
        const strip=q('.attachment-strip'),thumb=strip?.querySelector('img.attachment-thumb');
        const results={tiles:strip?.querySelectorAll('.attachment-chip').length||0,
          thumbnail:!!thumb&&thumb.src.startsWith('data:image/png;base64,')&&thumb.naturalWidth===1,
          names:!!strip&&['plan.png','budget.csv','68 B','3 B'].every(text=>strip.innerText.includes(text)),
          icon:!!strip?.querySelector('[aria-label="Preview budget.csv"] .attachment-icon.is-hued')};
        q('[aria-label="Preview plan.png"]')?.click();await tick();await tick();
        results.preview=!!q('.local-preview');
        q('[aria-label="Remove plan.png"]')?.click();await tick();
        results.removed=!q('.local-preview')&&!q('[aria-label="Remove plan.png"]')&&!!q('[aria-label="Remove budget.csv"]');
        document.body.textContent=JSON.stringify({...results,personal,sends,draft:composer.value});
      })();
    `}});
    const page=join(dir,'entry.html');
    await copyFile(new URL('./entry.html',import.meta.url),page);
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--disable-background-networking','--window-size=540,840','--virtual-time-budget=3500','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the local file workflow');
    assert.deepEqual(JSON.parse(result),{tiles:2,thumbnail:true,names:true,icon:true,preview:true,removed:true,personal:0,sends:0,draft:'Review the drawings'});
  } finally {await rm(dir,{recursive:true,force:true});}
});
