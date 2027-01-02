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
// Spec: MUS-SPEC-15-1162A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162a)
test('Enterprise opens an authorized chat before notes and keeps note drafts private',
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
        window.entry={run:async op=>op==='alongside'?true:op==='signin'?{origin:'https://example.test',opened:true}:
          op==='complete'||op==='home'?home:{site_id,rows:[]}};
        const tick=()=>new Promise(resolve=>setTimeout(resolve,70));
        const set=(el,val,event)=>{
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,val);
          el.dispatchEvent(new Event(event,{bubbles:true}));
        };
        (async()=>{
          await tick();
          set(document.querySelector('#site'),'example.test','input');
          await tick();document.querySelector('form').requestSubmit();await tick();
          const workspace=document.querySelector('.workspace-trigger');
          const chooseMain=async()=>{
            workspace.click();await tick();
            [...document.querySelectorAll('[role=menuitemradio]')].find(item=>item.textContent==='Main').click();
            await tick();
          };
          const initial=workspace.value;
          const identity=document.querySelector('aside').innerText.includes(user)&&!document.querySelector('.work-mira')&&!document.querySelector('aside').innerText.includes('Accounts & providers');
          await chooseMain();
          const notes=document.querySelector('#audience').textContent.includes('No agent replies');
          set(document.querySelector('textarea'),'private draft','input');await tick();
          const chat=[...document.querySelectorAll('nav button')].find(x=>x.textContent.includes('New chat'));
          chat?.click();await tick();
          const fresh=workspace.value==='work'&&document.querySelector('textarea').value===''&&!!document.querySelector('[aria-label="Add files and more"]');
          await chooseMain();
          const restored=document.querySelector('textarea').value==='private draft';
          document.body.textContent=JSON.stringify({initial,identity,notes,fresh,restored});
        })();
      `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1280,820','--virtual-time-budget=2600','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the signed-in workspace workflow');
    assert.deepEqual(JSON.parse(result),{initial:'work',identity:true,notes:true,fresh:true,restored:true});
  } finally {await rm(dir,{recursive:true,force:true});}
});

// Spec: MUS-SPEC-15-1162C (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162c)
test('A rejected chat keeps the draft through refresh and explains the workspace limit',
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
        const work=home.workspaces[1];work.chat_access='workspace';work.model='Flow · Executor';
        const sent=[],rows=[];home.workspaces=[work];
        window.entry={run:async (op,args)=>{
          if(op==='alongside')return true;
          if(op==='signin')return {origin:'https://example.test',opened:true};
          if(op==='home'||op==='complete')return structuredClone(home);
          if(op==='post'){
            sent.push(args);
            if(sent.length===1)throw Error('This request exceeds your remaining daily model budget.');
            rows.push({body:'hi',owner:user,creation:'2026-12-28 10:00:00'},{author:'Mira',body:'Hello',creation:'2026-12-28 10:00:01'});
          }
          if(op==='chats')return {site_id,rows:rows.length?[{id:sent[1].conversation,title:'hi'}]:[]};
          return {site_id,rows:[...rows],budget:{day:'2026-12-28',used:8100,limit:10000}};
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
          const model=document.querySelector('.compose-actions [aria-label="Assigned model"]');
          const right=!!model&&model.innerText.includes('Executor')&&model.getBoundingClientRect().left>document.querySelector('[aria-label="Access"]').getBoundingClientRect().right&&model.nextElementSibling.getAttribute('aria-label')==='Send';
          const warning=document.body.innerText.includes("You've used 8,100 of your 10,000 daily chat tokens in Studio.");
          const click=async selector=>{document.querySelector(selector).click();await tick()};
          await click('[aria-label="Access"]');
          const explained=document.querySelector('.composer-menu').innerText.includes('Maximum chat access')&&document.querySelectorAll('[role="menuitemradio"]:disabled').length===2;
          await click('[aria-label="Access"]');
          set(document.querySelector('textarea'),'hi','input');await tick();
          await click('[aria-label="Send"]');
          await click('[aria-label="Refresh"]');
          const retained=document.querySelector('textarea').value==='hi'&&document.body.innerText.includes('daily model budget')&&document.querySelector('.mine')?.innerText.includes('hi')===true;
          await click('[aria-label="Send"]'); await tick();
          const once=sent.length===2&&sent[0].request_id===sent[1].request_id&&sent[0].conversation===sent[1].conversation&&document.querySelectorAll('.mine').length===1&&document.querySelector('.theirs').innerText.includes('Hello')&&document.querySelector('.view-title h2').innerText==='hi';
          document.body.textContent=JSON.stringify({right,warning,explained,retained,once});
        })();
      `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1280,820','--virtual-time-budget=2600','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the signed-in workspace workflow');
    assert.deepEqual(JSON.parse(result),{right:true,warning:true,explained:true,retained:true,once:true});
  } finally {await rm(dir,{recursive:true,force:true});}
});

// Spec: MUS-SPEC-15-1162I (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162i)
test('Open the exact agent reply from Inbox then start a new work chat with the sidebar closed',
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
        const work=home.workspaces[1];work.inbox=true;home.workspaces=[work];
        const id='cd0a8082-196a-4e41-aa56-98633b7d6fba',log=[];
        let shortcut;
        window.entry={onNewChat:fn=>{shortcut=fn;return ()=>{}},run:async (op,args)=>{
          if(op==='alongside')return true;
          if(op==='signin')return {origin:'https://example.test',opened:true};
          if(op==='home'||op==='complete')return home;
          if(op==='chats')return {site_id,rows:[{title:'hi',id:crypto.randomUUID()},{title:'hi',id}]};
          if(op==='inbox'||op==='mark')return {site_id,rows:[{id:'event',title:'Mira',source:'Agent',origin:'Agent reply',detail:'hello',creation:'2026-12-28 10:00:00',read:'1',conversation:id}]};
          if(op==='messages')log.push(args.conversation);
          if(op==='post')log.push('unsafe');
          return {site_id,rows:args?.conversation===id?[{body:'Original reply',author:'Mira',creation:'2026-12-28 10:00:00'}]:[]};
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
          const click=async selector=>{document.querySelector(selector)?.click();await tick()};
          await click('[aria-label="Inbox"]');
          await click('.inbox-open');
          const found=log.at(-1)===id&&document.body.innerText.includes('Original reply');
          await click('[aria-label="Hide sidebar"]');
          const single=!document.querySelector('article header [aria-label="New chat"],article header [aria-label="Show sidebar"]')&&document.querySelectorAll('aside [aria-label="New chat"]').length===1;
          await click('aside [aria-label="New chat"]');
          const fresh=!!log.at(-1)&&log.at(-1)!==id&&!document.body.innerText.includes('Original reply');
          const first=log.at(-1);shortcut?.();await tick();
          const key=log.at(-1)!==first&&!log.includes('unsafe');
          document.body.textContent=JSON.stringify({found,fresh,key,single});
        })();
      `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1280,820','--virtual-time-budget=2600','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the signed-in workspace workflow');
    assert.deepEqual(JSON.parse(result),{found:true,fresh:true,key:true,single:true});
  } finally {await rm(dir,{recursive:true,force:true});}
});


// Spec: MUS-SPEC-15-1162K (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162k)
test('Use only approved workspace skills and keep attachments in the signed-in conversation',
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
        const work=home.workspaces[1];work.files=true;work.chat_access='full';home.workspaces=[work];
        let sent=0;
        window.entry={run:async (op,args)=>{
          if(op==='alongside')return true;
          if(op==='signin')return {origin:'https://example.test',opened:true};
          if(op==='home'||op==='complete')return home;
          if(op==='flow_catalog')return {site_id,rows:[{name:'studio__save_update',description:'Suggest an update',confirmation:'yes'}]};
          if(op==='post')sent++;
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
          const click=async selector=>{document.querySelector(selector)?.click();await tick()};
          await click('[aria-label="Add files and more"]');
          const files=document.body.innerText.includes('Files and folders')&&!!document.querySelector('.composer-plus-popover [role=listbox]');
          document.querySelector('.composer-plus-popover').dispatchEvent(new KeyboardEvent('keydown',{key:'s',bubbles:true}));await tick();
          [...document.querySelectorAll('.composer-row')].find(x=>x.innerText.includes('Skills & plugins')).click();await tick();
          const approval=document.body.innerText.includes('Inbox approval');
          await click('[data-skill]');
          const draft=document.querySelector('textarea').value.includes('studio__save_update');
          set(document.querySelector('textarea'),'Review this file','input'); await tick();
          const file=document.querySelector('input[type="file"]');
          const transfer=new DataTransfer();transfer.items.add(new File(['Hello'],'memo.txt',{type:'text/plain'}));
          file.files=transfer.files;file.dispatchEvent(new Event('change',{bubbles:true}));
          // FileReader finishes on real time, not the page's virtual clock: wait for the chip instead of one fixed tick.
          for(let i=0;i<20&&!document.body.innerText.includes('memo.txt');i++)await tick();
          const attached=document.body.innerText.includes('memo.txt');
          document.body.textContent=JSON.stringify({files,approval,draft,sent,attached});
        })();
      `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1280,820','--virtual-time-budget=4200','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the signed-in workspace workflow');
    assert.deepEqual(JSON.parse(result),{files:true,approval:true,draft:true,sent:0,attached:true});
  } finally {await rm(dir,{recursive:true,force:true});}
});

// Spec: MUS-SPEC-15-1196A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1196a)
test('The work pane toggle restores the current draft',{skip:chrome?false:'Headless Chromium required'},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'muster-work-pane-'));
 try{
  const setup=`
    const site_id='sample.invalid', space={id:'work',name:'Launch',drafts:true,browser:true,browser_hosts:['sample.invalid'],agent:true,agent_name:'Mira',record_types:[]};
    const doc={id:'book',title:'Scope check',kind:'sheet',body:'[["Budget","20"]]',base:'revision',updated:'2026-12-29',remarks:''};
    let browsers=0;
    window.entry={run:async(op,args)=>{
      if(op==='alongside')return true;
      if(op==='signin')return {origin:'https://sample.invalid',opened:true};
      if(op==='home'||op==='complete')return {site_id,user:'test',name:'Demo',workspaces:[space]};
      if(op==='browser')browsers++;
      return {site_id,rows:op==='drafts'||op==='loadDraft'?[doc]:[]}
    }};
    window.addEventListener('load',async()=>{
      const tick=()=>new Promise(r=>setTimeout(r,100)),q=s=>document.querySelector(s);
      const fill=(e,t)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,t);e.dispatchEvent(new Event('input',{bubbles:true}))};
      await tick();fill(q('#site'),site_id);await tick();q('form').requestSubmit();await tick();
      q('[aria-label="Drafts"]').click();await tick();q('.draft-row').click();await tick();
      const toggle=()=>q('article header [aria-label$="work pane"]');
      const grid=q('.review-grid');fill(q('.draft-prompt textarea'),'Keep this request');await tick();
      toggle().click();await tick();
      const blank=!!q('.managed-browser')||browsers>0,collapsed=!grid.offsetWidth;
      toggle().click();await tick();
      document.body.textContent=JSON.stringify({blank,collapsed,restored:q('.review-grid')===grid&&grid.offsetWidth>0,kept:q('.draft-prompt textarea').value==='Keep this request',browsers});
    });
  `;
  await build({bundle:true,jsx:'automatic',entryPoints:[join(import.meta.dirname,'entry.tsx')],outfile:join(dir,'app.js'),banner:{js:setup},define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'}});
  const page=join(dir,'test.html');
  await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
  const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1024,736','--virtual-time-budget=3200','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
  const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
  assert.ok(result,'complete the pane workflow');
  assert.deepEqual(JSON.parse(result),{blank:false,collapsed:true,restored:true,kept:true,browsers:0});
 }finally{await rm(dir,{recursive:true,force:true,maxRetries:4})}
});
