import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
// @ts-expect-error The shared headless browser locator is plain JavaScript.
import {headlessChromePath} from '../../tests/a11y-sim-1294-driver.mjs';

const chrome=headlessChromePath();
// Spec: MUS-SPEC-15-1162G (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162g)
// Protected: the shared syntax worker colors source in work replies.
test('Work replies render formatted text, tables and highlighted code without granting personal capabilities',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-reply-'));
  const text=['## Review','', '**Ready** for review.', '', '- First','- Second', '',
    '| Item | Count |','| --- | --- |','| Drafts | 2 |','',
    '```ts','const count = 2;', '```','',
    '[Open intranet](https://work.example/news) [Other](https://work.example.evil.test/) [Local](file:///tmp/x)',
    '![Private](file:///tmp/private.jpg) ![Tracking](https://blocked.example/a.png) <img src="https://blocked.example/html.png">'].join('\n');
  try {
    const script=`
      let personal=0;
      Object.defineProperty(window,'muster',{get(){personal++;return undefined;}});
      const site_id='studio.example',user='maya@studio.example';
      const home={user,site_id,name:'Studio',workspaces:[{id:'main',agent:true,agent_name:'Mira',name:'Studio',record_types:[],browser:true,browser_hosts:['work.example']}]};
      const rows=[{creation:'2026-12-28 10:29:00',body:'**My draft**',owner:user},{creation:'2026-12-28 10:30:00',author:'Mira',body:${JSON.stringify(text)}}];
      window.entry={run:async op=>op==='alongside'?true:op==='signin'?{origin:'https://studio.example',opened:true}:
        op==='complete'||op==='home'?home:{site_id,rows:op==='messages'?rows:[]}};
      const tick=(ms=100)=>new Promise(resolve=>setTimeout(resolve,ms));
      // Wait for what the page renders, not a fixed sleep: on a busy machine the chat had not loaded after 100 ms and
      // setting the missing composer's value threw "Illegal invocation".
      const wait=fn=>new Promise(resolve=>{
        if(fn())return resolve(true);
        const done=value=>{observer.disconnect();clearTimeout(deadline);resolve(value);};
        const observer=new MutationObserver(()=>{if(fn())done(true);});
        observer.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
        const deadline=setTimeout(()=>done(!!fn()),10000);
      });
      (async()=>{
        await wait(()=>document.querySelector('#site'));
        const site=document.querySelector('#site');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(site,site_id);
        site.dispatchEvent(new Event('input',{bubbles:true}));await tick();
        document.querySelector('form').requestSubmit();
        await wait(()=>document.querySelector('.theirs .md-body li')&&document.querySelector('textarea'));
        const body=document.querySelector('.theirs .md-body');
        const prose=body?.querySelector('h2')?.textContent==='Review'&&body.querySelector('strong')?.textContent==='Ready'&&body.querySelectorAll('li').length===2;
        body?.querySelector('[aria-label="Wrap long lines"]')?.click();
        body?.querySelector('[aria-label="Copy table"]')?.click();
        for(let i=0;i<100&&!body?.querySelector('.md-code-body code span[style]');i++)await tick(50);
        const composer=document.querySelector('textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(composer,'follow up');
        composer.dispatchEvent(new Event('input',{bubbles:true}));await tick();
        const table=body?.querySelector('td')?.textContent==='Drafts'&&!!body.querySelector('.md-table-copy-menu');
        const highlighted=!!body?.querySelector('.md-code-body.is-wrapped code span[style]');
        const safe=!!body&&!body.querySelector('img,iframe,object,a[href]')&&body.querySelectorAll('button.md-resource-link').length===1&&body.querySelector('button.md-resource-link').title==='https://work.example/news';
        const literal=document.querySelector('.mine')?.textContent.includes('**My draft**');
        const paragraph=body?.querySelector('p');
        const rhythm=!!paragraph&&getComputedStyle(paragraph).fontSize===getComputedStyle(body).fontSize&&
          getComputedStyle(body).padding==='0px'&&getComputedStyle(body).backgroundColor==='rgba(0, 0, 0, 0)';
        console.log('reply-result='+JSON.stringify({prose:!!prose,table:!!table,highlighted,safe,literal,personal,rhythm}));
      })();
    `;
    const base={absWorkingDir:import.meta.dirname,bundle:true,minify:true,platform:'browser' as const,target:'es2022',define:{'process.env.NODE_ENV':'"production"'}};
    await build({...base,define:{...base.define,'import.meta.url':'undefined'},entryPoints:['entry.tsx'],outfile:join(dir,'enterprise/entry.js'),format:'iife',banner:{js:script}});
    await build({...base,entryPoints:['../renderer/syntax-highlight-worker.ts'],outdir:join(dir,'renderer'),format:'esm',splitting:true});
    const page=join(dir,'enterprise/entry.html');
    await writeFile(page,await readFile(new URL('./entry.html',import.meta.url)));
    // Use the real clock. The highlighter loads its grammar in a separate module worker.
    const browser=spawn(chrome,['--headless','--disable-gpu','--disable-background-networking','--allow-file-access-from-files',
      '--enable-logging=stderr','--user-data-dir='+join(dir,'profile'),pathToFileURL(page).href],{stdio:['ignore','ignore','pipe']});
    const exit=once(browser,'exit');
    try {
      const result=await new Promise<string>((resolve,reject)=>{
        let log='';
        const timer=setTimeout(()=>reject(Error('Work reply timed out: '+log.slice(-800))),40000);
        browser.stderr.on('data',chunk=>{
          log+=chunk;
          const match=log.match(/reply-result=(\{[^}]+\})/);
          if(match){clearTimeout(timer);resolve(match[1]);}
        });
        browser.once('exit',()=>{clearTimeout(timer);reject(Error('Headless browser exited early'));});
      });
      assert.deepEqual(JSON.parse(result),{prose:true,table:true,highlighted:true,safe:true,literal:true,personal:0,rhythm:true});
    }finally{browser.kill();await exit;}
  }finally{await rm(dir,{recursive:true,force:true});}
});
