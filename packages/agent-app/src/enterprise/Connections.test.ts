import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
// @ts-expect-error Shared browser locator is plain JavaScript.
import {headlessChromePath} from '../../tests/a11y-sim-1294-driver.mjs';

const chrome=headlessChromePath();
// Spec: MUS-SPEC-15-1162E (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162e)
test('Work connections distinguish managed WhatsApp from browser consent',
  {skip:chrome?false:'Requires headless Chromium'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-connections-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"'},
      stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import './entry.css';
      import {Connections} from './Connections';
      const calls=[],root=createRoot(document.getElementById('root'));
      const space={id:'a',name:'North Studio',gmail:true,whatsapp:true,drive:true};
      let connected=false;
      const render=()=>flushSync(()=>root.render(<Connections space={space} user="maya@studio.example"
        rows={[{service:'whatsapp',connected:'yes'},{service:'gmail',connected:connected?'yes':'no'}]} refresh={render}/>));
      window.entry={run:async(op,args)=>{
        calls.push([op,args.service,args.query]);
        if(op==='search')return {rows:[{title:'Design review',detail:'The sample arrived.'}]};
        if(op==='disconnect') {if(calls.length===4)throw Error('No response');connected=false;return {revoked:false};}
        if(op==='connect' && calls.length===2)throw Error('Private transport detail');
      }};
      const tick=()=>new Promise(resolve=>setTimeout(resolve,50));
      const text=()=>document.body.innerText;
      const button=name=>Array.from(document.querySelectorAll('button')).find(b=>(b.getAttribute('aria-label')||b.innerText)===name);
      const click=async name=>{button(name)?.click();await tick();};
      (async()=>{
        render();await tick();
        const results={identity:text().includes(space.name)&&text().includes('maya@studio.example'),
          managed:text().includes('Managed by your organisation')&&!button('Connect WhatsApp')&&!button('Disconnect WhatsApp'),
          missing:text().includes('Status unavailable')&&!button('Connect Google Drive')};
        await click('Show recent messages');
        results.recent=text().includes('The sample arrived.');
        await click('Connect Gmail');
        results.failure=!!document.querySelector('[role=alert]')&&!text().includes('Private transport');
        await click('Connect Gmail');
        await click('Check connection');
        results.waiting=text().includes('Awaiting approval')&&!button('Disconnect Gmail');
        connected=true;await click('Check connection');
        results.ready=!!button('Disconnect Gmail')&&!!document.querySelector('[aria-label="Search Gmail"]');
        await click('Disconnect Gmail');await click('Cancel');
        results.cancel=calls.every(c=>c[0]!=='disconnect')&&!!button('Disconnect Gmail');
        await click('Disconnect Gmail');await click('Confirm disconnect');
        await click('Check connection');
        results.retry=!!button('Disconnect Gmail');
        await click('Disconnect Gmail');await click('Confirm disconnect');
        results.revocation=!!button('Connect Gmail')&&!!document.querySelector('[role=alert]')&&text().includes('Google account');
        results.scoped=calls.map(c=>c.join(':')).join(',');
        results.fits=document.documentElement.scrollWidth<=innerWidth;
        document.body.textContent=JSON.stringify(results);
      })();
    `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=385,850','--virtual-time-budget=2500','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser finished the connection workflow');
    assert.deepEqual(JSON.parse(result),{identity:true,managed:true,missing:true,recent:true,failure:true,waiting:true,ready:true,cancel:true,retry:true,revocation:true,
      scoped:'search:whatsapp:*,connect:gmail:,connect:gmail:,disconnect:gmail:,disconnect:gmail:',fits:true});
  } finally {await rm(dir,{recursive:true,force:true});}
});
