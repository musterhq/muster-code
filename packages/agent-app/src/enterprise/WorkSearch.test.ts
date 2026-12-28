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
// Spec: MUS-SPEC-15-1162J (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162j)
test('Search work chats by title and recent messages without crossing workspace or keyboard focus boundaries',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-search-'));
  try{
    await build({bundle:true,jsx:'automatic',platform:'browser',format:'iife',target:'es2022',outfile:join(dir,'app.js'),
      define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'},
      stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
      import './entry';
      import {createRoot} from 'react-dom/client';
      import {WorkSearch} from './WorkSearch';
      const site_id='studio.example',user='maya@studio.example';
      const home={user,site_id,name:'Studio',workspaces:[{id:'work',name:'Studio',agent:true,agent_name:'Mira',browser_hosts:[],record_types:[]}]};
      const history=Array.from({length:14},(_,i)=>({id:crypto.randomUUID(),title:i<2?'Launch plan':'Review '+i}));
      const tick=(ms=70)=>new Promise(resolve=>setTimeout(resolve,ms));
      const reads=[],opened=[],bad=[];
      let delay=true;
      window.entry={run:async(op,args)=>{
        if(op==='alongside')return true;
        if(op==='signin')return {origin:'https://studio.example',opened:true};
        if(op==='home'||op==='complete')return home;
        if(op==='chats')return {site_id,rows:history};
        if(op==='post')bad.push('sent');
        if(op==='messages'){
          const i=history.findIndex(chat=>chat.id===args.conversation);
          if(args.workspace!=='work'||args.visibility!=='Agent')bad.push('scope');
          if(i<0)return {site_id,rows:[]};
          if(document.querySelector('.spotlight-panel'))reads.push(i);else opened.push(i);
          if(i===5)throw Error('private connection diagnostic');
          if(i===2&&delay){delay=false;await tick(560);}
          return {site_id,rows:[{body:i===2?'Obsolete memo':i===3?'Quarterly forecast approved':'Routine check',author:'Mira',creation:'2026-12-28 10:00:00'}]};
        }
        return {site_id,rows:[]};
      }};
      const set=(el,val)=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,val);
        el.dispatchEvent(new Event('input',{bubbles:true}));
      };
      const key=(el,key,extra={})=>el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key,...extra}));
      const open=async()=>{
        const trigger=document.querySelector('button[aria-label="Search chats"]');
        trigger?.focus();trigger?.click();
        await tick(180);return document.querySelector('.spotlight-panel input[role=combobox]');
      };
      const report=value=>{document.body.textContent=JSON.stringify(value);};
      (async()=>{
        await tick();set(document.querySelector('#site'),site_id);await tick();document.querySelector('form').requestSubmit();await tick(160);
        const next=await open();if(!next)return report({palette:false});
        key(next,'Escape');await tick(200);
        const escape=!next.isConnected&&document.activeElement===document.querySelector('button[aria-label="Search chats"]');
        const input=await open();
        const selected=()=>document.getElementById(input.getAttribute('aria-activedescendant'));
        const recent=[document.activeElement===input,!!selected(),document.querySelectorAll('.spotlight-section:first-child [role=option]').length,reads.length];
        key(input,'ArrowDown');await tick();
        const arrows=selected()===document.querySelectorAll('[role=option]')[1];
        key(input,'Enter',{isComposing:true});await tick();
        const ime=input.isConnected&&!opened.length;
        set(input,'Launch');await tick();
        const titles=document.querySelectorAll('.spotlight-section:first-child [role=option]').length===2&&!!selected()?.querySelector('mark')&&!reads.length;
        set(input,'obsolete');await tick(340);set(input,'forecast');await tick(1040);
        const content=selected()?.innerText.includes('Quarterly forecast approved')&&!document.body.innerText.includes('Obsolete memo');
        const scoped=reads.length>0&&reads.length<=9&&reads.every(i=>i<9)&&!bad.length;
        const partial=document.querySelector('.spotlight-status')?.innerText.includes('unavailable')&&!document.body.innerText.includes('private connection diagnostic');
        key(input,'Enter');await tick(240);
        const enter=opened.at(-1)===3&&!input.isConnected;
        const again=await open();key(again,'1',{metaKey:true});await tick(220);
        const shortcut=opened.at(-1)===0&&!again.isConnected;
        const last=await open();
        document.querySelectorAll('.spotlight-panel [role=option]')[1].click();await tick(220);
        const pointer=opened.at(-1)===1&&!last.isConnected&&!bad.length;
        const choices=[], extra=createRoot(document.body.appendChild(document.createElement('div')));
        const actions=['New chat','Open folder','Search files'].map((title,i)=>({id:['new-chat','open-folder','search-files'][i],
          title,shortcut:['⌘N','⌘O','⌘P'][i],run:()=>choices.push(title)}));
        const items=['tasks','agents','projects','documents','comments','outputs','decisions'].map(scope=>({
          id:scope==='tasks'?'OPS-12':scope,title:'Launch '+scope,scope,open:()=>choices.push(scope)}));
        let extraReads=0;
        extra.render(<WorkSearch workspace="Studio" history={history} loadMessages={async()=>{extraReads++;return [];}}
          onClose={()=>{}} onSelect={()=>choices.push('chat')} items={items} actions={actions}/>);
        await tick(180);
        const panel=document.querySelector('.spotlight-panel'),field=panel.querySelector('input');
        const tabs=[...panel.querySelectorAll('[role=tab]')];
        const scopes=tabs.map(t=>t.textContent).join(' ');
        const quick=[...panel.querySelectorAll('.spotlight-section:last-child .spotlight-row-title')].map(t=>t.innerText);
        if(tabs.length!==8)return report({scopes,quick});
        tabs[4].click();await tick();set(field,'Launch');await tick(320);key(field,'Enter');await tick();
        tabs[0].click();await tick();set(field,'in:tasks OPS-12');await tick(330);key(field,'Enter');await tick();
        set(field,'> folder');await tick(330);key(field,'Enter');await tick();
        key(field,'p',{metaKey:true});await tick();
        report({recent,arrows,ime,titles,content,scoped,partial,enter,escape,shortcut,pointer,scopes,quick,choices,extraReads});
      })().catch(err=>report({error:String(err)}));
    `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=1280,820','--virtual-time-budget=8500',
      '--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body[^>]*>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'completed the signed-in search workflow');
    assert.deepEqual(JSON.parse(result),{recent:[true,true,9,0],arrows:true,ime:true,titles:true,content:true,scoped:true,partial:true,enter:true,escape:true,shortcut:true,pointer:true,
      scopes:'All Tasks Agents Projects Documents Comments Outputs Decisions',
      quick:['New chat','Open folder','Search files'],choices:['documents','tasks','Open folder','Search files'],extraReads:0});
  }finally{await rm(dir,{recursive:true,force:true});}
});
