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

async function runLibrary(script:string){
  const dir=await mkdtemp(join(tmpdir(),'work-apps-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'},
      loader:{'.png':'dataurl','.woff2':'dataurl'},stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
        import React from 'react';
        import {createRoot} from 'react-dom/client';
        import {WorkLibrary} from './WorkLibrary';
        const calls=[];
        const tick=()=>new Promise(resolve=>setTimeout(resolve,60));
        const space=(extra={})=>({id:'main',name:'Main',private:true,gmail:true,drive:true,github:true,autodesk:false,record_types:[],browser_hosts:[],...extra});
        const mount=(props)=>{const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
          root.render(<WorkLibrary name="Main" tools={[]} browser={false} computer={false} editable hasContext={false}
            close={()=>{}} refresh={()=>{}} useTool={()=>{}} useSkill={()=>{}} useDevice={()=>{}} {...props}/>);return root;};
        const app=name=>document.querySelector('.library-app[aria-label="'+name+'"]');
        const text=name=>app(name)?.innerText||'';
        const press=async label=>{const b=document.querySelector('button[aria-label="'+label+'"]');b?.focus();b?.click();await tick();await tick();return !!b;};
        const set=(el,val)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,val);el.dispatchEvent(new Event('input',{bubbles:true}));};
        const done=value=>{document.body.textContent=JSON.stringify(value);};
        (async()=>{${script}})().catch(e=>done({error:String(e)}));
      `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=900,820','--virtual-time-budget=4000','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'library script completed');
    return JSON.parse(result);
  } finally {await rm(dir,{recursive:true,force:true});}
}

// Spec: MUS-SPEC-15-1171B (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1171b)
test('First-time user connects Gmail from Skills & plugins and sees the confirmed account',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const result=await runLibrary(`
    let linked=false, attempts=0;
    window.entry={run:async(op,args={})=>{
      calls.push(op+':'+(args.service||args.workspace));
      if(op==='connections')return {site_id:'s',rows:[{service:'gmail',connected:linked?'yes':'no',account:linked?'ana@example.test':''},{service:'drive',connected:'no'}]};
      if(op==='connect'){attempts++;if(attempts===1)throw new Error('Sign-in was cancelled in the browser. Start again when you are ready.');linked=attempts>2;return {site_id:'s',rows:[]};}
      return {site_id:'s',rows:[]};
    }};
    mount({space:space(),user:'ana@example.test'});
    await tick();await tick();
    const first=text('Gmail').includes('Not connected')&&text('Google Drive').includes('Not connected')&&!document.body.innerText.match(/password|token|api key/i);
    await press('Connect Gmail');
    const cancelled=text('Gmail').includes('cancelled')&&!text('Gmail').includes('Connected');
    await press('Reconnect Gmail');
    const pending=text('Gmail').includes('Waiting for approval')&&!/\\bConnected\\b/.test(text('Gmail'));
    await press('Reconnect Gmail');
    const confirmed=text('Gmail').includes('Connected · ana@example.test');
    set(document.querySelector('.plugins-search'),'github');await tick();
    const searched=!!app('GitHub')&&!app('Gmail')&&!document.querySelector('.plugins-empty');
    done({first,cancelled,pending,confirmed,searched,rereads:calls.filter(c=>c==='connections:main').length>=3,connects:calls.filter(c=>c==='connect:gmail').length});
  `);
  assert.deepEqual(result,{first:true,cancelled:true,pending:true,confirmed:true,searched:true,rereads:true,connects:3});
});

// Spec: MUS-SPEC-15-1171C (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1171c)
test('Workspace denial, expired access, shared workspaces and missing props never bypass permissions',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const result=await runLibrary(`
    window.entry={run:async(op,args={})=>{
      calls.push(op+':'+(args.service||args.workspace));
      if(op==='connections')return {site_id:'s',rows:[{service:'drive',connected:'expired'}]};
      if(op==='connect')throw new Error('Not permitted: 403');
      return {site_id:'s',rows:[]};
    }};
    const root=mount({});
    await tick();
    const silent=calls.length===0&&!document.querySelector('.library-apps');
    root.unmount();document.body.innerHTML='';
    mount({space:space({gmail:false}),user:'ana@example.test'});
    await tick();await tick();
    const adminOnly=text('Gmail').includes('Needs admin setup')&&text('Gmail').includes('administrator')&&!app('Gmail').querySelector('button');
    const expired=text('Google Drive').includes('Access expired')&&!!document.querySelector('button[aria-label="Reconnect Google Drive"]');
    await press('Reconnect Google Drive');
    const denied=text('Google Drive').includes('Needs admin setup')&&!app('Google Drive').querySelector('button');
    document.body.innerHTML='';
    const before=calls.filter(c=>c.startsWith('connect:')).length;
    mount({space:space({private:false}),user:'ana@example.test'});
    await tick();await tick();
    const shared=!!document.querySelector('.library-app button')&&!document.querySelector('.library-apps').innerText.includes('only available in private workspaces');
    done({silent,adminOnly,expired,denied,shared,connects:calls.filter(c=>c.startsWith('connect:')).length-before});
  `);
  assert.deepEqual(result,{silent:true,adminOnly:true,expired:true,denied:true,shared:true,connects:0});
});

// Spec: MUS-SPEC-23-1182C (docs/spec/clauses/23-mobile.md#mus-spec-23-1182c)
test('Skills and plugins connects a second mailbox without changing the first account',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const result=await runLibrary(`
    let linked=false;
    window.entry={run:async(op,args={})=>{
      if(op==='connections')return {site_id:'s',rows:[
        {service:'gmail',connected:'yes',account:'one',address:'work@example.test'},
        ...(linked?[{service:'gmail',connected:'yes',account:'two',address:'second@example.test'}]:[]),
        {service:'gmail',connected:'no',account:'new'}]};
      calls.push([op,args.account]);
      if(op==='connect' && args.account==='new')linked=true;
      return {site_id:'s',rows:[]};
    }};
    mount({space:space(),user:'employee@example.test'});
    await tick();await tick();
    await press('Connect Another Gmail account');
    done({first:!!app('Gmail · work@example.test'),second:!!app('Gmail · second@example.test'),calls});
  `);
  assert.deepEqual(result,{first:true,second:true,calls:[['connect','new']]});
});

// Spec: MUS-SPEC-13-PRNUMC (docs/spec/clauses/13-muster-server.md#mus-spec-13-prnumc)
test('A Gmail card granted but waiting on Google sign-in setup names that step, not enabling Gmail',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const result=await runLibrary(`
    window.entry={run:async(op,args={})=>{calls.push(op+':'+(args.service||args.workspace));return {site_id:'s',rows:[]};}};
    mount({space:space({gmail:false,drive:false,github:false,needs_setup:['gmail']}),user:'ana@example.test'});
    await tick();await tick();
    const gmail=text('Gmail'),drive=text('Google Drive');
    done({
      named:gmail.includes('Gmail is turned on for this workspace, but Google sign-in isn’t set up yet. Ask your administrator to finish the Google setup in Frappe.'),
      notEnable:!gmail.includes('enable Gmail'),
      locked:gmail.includes('Needs admin setup')&&!app('Gmail').querySelector('button'),
      other:drive.includes('Ask your administrator to enable Google Drive for this workspace.'),
      connects:calls.filter(c=>c.startsWith('connect:')).length,
    });
  `);
  assert.deepEqual(result,{named:true,notEnable:true,locked:true,other:true,connects:0});
});

async function runWorkspace(space:Record<string,unknown>,catalog:'tools'|'fails'){
  const dir=await mkdtemp(join(tmpdir(),'work-flow-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'},
      loader:{'.png':'dataurl','.woff2':'dataurl'},stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
        import './entry';
        const site_id='example.test', user='ana@example.test';
        const work={private:true,record_types:[],browser_hosts:[],id:'work',name:'Studio',agent:true,agent_name:'Mira',...${JSON.stringify(space)}};
        const home={user,site_id,name:'Company',workspaces:[work]};
        const calls=[];
        window.entry={run:async (op,args)=>{
          calls.push(op);
          if(op==='alongside')return true;
          if(op==='signin')return {origin:'https://example.test',opened:true};
          if(op==='home'||op==='complete')return home;
          if(op==='flow_catalog'){if(${JSON.stringify(catalog)}==='fails')throw new Error('offline');return {site_id,rows:[{name:'example__get_tasks',confirmation:'no',description:'Read project tasks'}]};}
          return {site_id,rows:[]};
        }};
        const tick=()=>new Promise(resolve=>setTimeout(resolve,70));
        const set=(el,val)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,val);el.dispatchEvent(new Event('input',{bubbles:true}));};
        (async()=>{
          await tick();set(document.querySelector('#site'),site_id);
          await tick();document.querySelector('form').requestSubmit();await tick();await tick();
          [...document.querySelectorAll('aside button')].find(b=>b.innerText==='Skills & plugins')?.click();await tick();
          const screen=document.querySelector('.work-library[open]');
          document.body.textContent=JSON.stringify({open:!!screen,error:!!screen?.innerText.includes('couldn’t load'),
            tools:screen?.querySelectorAll('.plugins-card').length??-1,asked:calls.includes('flow_catalog')});
        })();
      `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1280,820','--virtual-time-budget=2600','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser opened Skills & plugins');
    return JSON.parse(result);
  } finally {await rm(dir,{recursive:true,force:true});}
}

// Spec: MUS-SPEC-13-PRNUMB (docs/spec/clauses/13-muster-server.md#mus-spec-13-prnumb)
test('Skills and plugins shows no error for a workspace without Flow and still reports a real load failure',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  assert.deepEqual(await runWorkspace({flow:false},'fails'),{open:true,error:false,tools:0,asked:false},'no Flow: no tools and no error');
  assert.deepEqual(await runWorkspace({flow:true},'tools'),{open:true,error:false,tools:1,asked:true},'Flow: its tools load');
  assert.deepEqual(await runWorkspace({flow:true},'fails'),{open:true,error:true,tools:0,asked:true},'Flow on but unreachable: the error stays');
});
