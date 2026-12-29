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
// Spec: MUS-SPEC-15-1162B (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162b)
test('Enterprise settings identify the work account and keep one search focus indicator',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-settings-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"'},
      stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import {Appearance,usePreferences} from './Appearance';
      import './entry.css';
      const home={name:'Studio',user:'maya@studio.example',site_id:'internal-id',workspaces:[]};
      function App(){
        const prefs=usePreferences(home);
        return <aside><div className="account"><Appearance home={home} origin="https://work.studio.example" prefs={prefs} connections={false}/></div></aside>;
      }
      flushSync(()=>createRoot(document.getElementById('root')).render(<App/>));
      const trigger=document.querySelector('.preferences');
      trigger.focus();
      trigger.click();
      const dialog=document.querySelector('dialog'),input=dialog.querySelector('input[type=search]');
      const rings=[input,input.parentElement].filter(el=>getComputedStyle(el).outlineStyle!=='none').length;
      const focused=document.activeElement===input;
      const identity=['Work account',home.user,'work.studio.example'].every(value=>dialog.innerText.includes(value));
      const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
      flushSync(()=>{set.call(input,'permissions');input.dispatchEvent(new Event('input',{bubbles:true}));});
      const managed=!!dialog.querySelector('[data-locked]')&&!dialog.querySelector('[data-locked] :is(button,select,input)');
      flushSync(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));
      const cleared=!input.value&&dialog.open&&document.activeElement===input;
      dialog.close();
      document.body.textContent=JSON.stringify({focused,rings,identity,managed,cleared,restored:document.activeElement===trigger});
    `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(page).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'browser completed the settings workflow');
    assert.deepEqual(JSON.parse(result),{focused:true,rings:1,identity:true,managed:true,cleared:true,restored:true});
  } finally {await rm(dir,{recursive:true,force:true});}
});

// Spec: MUS-SPEC-15-1162D (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162d)
test('Work settings replace the conversation with the app settings layout and restore it on Back',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-settings-layout-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"'},
      loader:{'.png':'dataurl','.woff2':'dataurl'},stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
      import './entry';
      const site_id='studio.example',user='maya@studio.example';
      const home={user,site_id,name:'Studio',workspaces:[{id:'main',name:'Studio',private:true,record_types:[],browser_hosts:[]}]};
      window.entry={run:async op=>op==='alongside'?true:op==='signin'?{origin:'https://studio.example',opened:true}:
        op==='complete'||op==='home'?home:{site_id,rows:[]}};
      const tick=()=>new Promise(resolve=>setTimeout(resolve,100));
      const set=(el,val,event)=>{
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,val);
        el.dispatchEvent(new Event(event,{bubbles:true}));
      };
      (async()=>{
        await tick();
        set(document.querySelector('#site'),site_id,'input');
        await tick();document.querySelector('form').requestSubmit();await tick();
        set(document.querySelector('textarea'),'my draft','input');await tick();
        document.querySelector('[aria-label="Show sidebar"]')?.click();await tick();
        const trigger=document.querySelector('.preferences');
        trigger.focus();trigger.click();await tick();
        const view=document.querySelector('dialog.settings');
        const fullHeight=view.offsetHeight===innerHeight&&!view.matches(':modal')&&view.scrollWidth===view.clientWidth;
        const theme=view.querySelector('input[name=theme][value=dark]');
        theme.click();await tick();
        const segmented=!!theme.closest('.preference-segmented')&&document.documentElement.dataset.theme==='dark';
        const jump=view.querySelector('.prefs-jump');
        if(innerWidth<600&&jump?.offsetWidth)set(jump,'account','change');
        else view.querySelector('[data-section=account]')?.click();
        await tick();
        const account=!!view.querySelector('[data-locked]')&&view.innerText.includes(user);
        const phone=view.querySelector('.work-phone');
        if(phone)phone.open=true;
        const qr=!!phone?.querySelector('svg[data-qr-size]')&&phone.innerText.includes('studio.example')&&!phone.innerText.includes(user);
        view.querySelector('.settings-back')?.click();await tick();
        const restored=!view.open&&document.activeElement===trigger&&document.querySelector('textarea').value==='my draft';
        document.body.textContent=JSON.stringify({fullHeight,segmented,account,qr,restored});
      })();
    `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    for(const width of [1280,390]){
      const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size='+width+',820','--virtual-time-budget=3000',
        '--user-data-dir='+join(dir,'profile-'+width),'--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
      const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
      assert.ok(result,'completed the entry workflow at '+width);
      assert.deepEqual(JSON.parse(result),{fullHeight:true,segmented:true,account:true,qr:true,restored:true});
    }
  } finally {await rm(dir,{recursive:true,force:true});}
});

// Spec: MUS-SPEC-15-11620D (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-11620d)
test('Work labels rename settings, library and search without changing their actions',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-labels-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"'},
      stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
        import {createRoot} from 'react-dom/client';
        import {flushSync} from 'react-dom';
        import {Appearance,usePreferences} from './Appearance';
        import {WorkLibrary} from './WorkLibrary';
        import {WorkSearch} from './WorkSearch';
        import './entry.css';
        const labels={settings:'<b>Options</b>',appearance:'Display',chats:'Threads',account:'Identity',
          workspace:'Office',connections:'Linked services',notifications:' ',skills:'Guides',new_chat:'Start thread',
          search:'Look up',commands:'Run actions',agent:'Helpers',projects:'Sites',files:'Files'};
        const home={site_id:'site',name:'Studio',user:'member',labels,workspaces:[]};
        const root=createRoot(document.getElementById('root'));
        const render=node=>flushSync(()=>root.render(node));
        const q=s=>document.querySelector(s), text=s=>q(s)?.textContent;
        const input=(field,value)=>flushSync(()=>{
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,value);
          field.dispatchEvent(new Event('input',{bubbles:true}));
        });
        const calls=[];
        function Settings(){return <Appearance home={home} prefs={usePreferences(home)} connections={false}/>;}
        render(<Settings/>);
        q('.preferences').click();
        const named=text('#settings-title')===labels.settings&&!q('#settings-title b')&&
          q('.preferences').ariaLabel===labels.settings&&text('[data-section=chat]')==='Threads'&&
          text('[data-section=notifications]')==='Notifications'&&!q('[data-section=connections]');
        const field=q('.settings-search input');
        input(field,'theme');const original=text('.settings-title h1')==='Display';
        input(field,'identity');const alias=text('.settings-title h1')==='Identity'&&!!q('[data-locked]');
        render(<WorkLibrary name="Studio" labels={labels} library={{rows:[{id:'a',name:'Review'}]}}
          tools={[]} close={()=>{}} useSkill={(kind,id)=>calls.push(kind+':'+id)}/>);
        const library=q('.work-library').ariaLabel==='Guides'&&text('.plugins-topbar-title')==='Guides'&&
          text('.plugins-view-tabs button')==='Office'&&text('.plugins-category:last-child')==='Guides';
        flushSync(()=>q('.plugins-category:last-child').click());
        flushSync(()=>q('.plugins-card').click());q('.plugins-primary').click();
        render(<WorkSearch labels={labels} history={[]} workspace="Studio" onClose={()=>{}}
          actions={[{id:'new-chat',title:'New chat',shortcut:'⌘N',run:()=>calls.push('chat')}]}
          items={[{id:'p',title:'Review',scope:'projects',open:()=>calls.push('project')}]}/>);
        const search=q('.spotlight-panel input');
        const names=search.ariaLabel==='Look up'&&text('.spotlight-row-title')==='Start thread'&&
          q('.spotlight-scopes').innerText.includes('Sites')&&q('.spotlight-scopes').innerText.includes('Helpers');
        input(search,'in:projects Review');q('[role=option]').click();
        input(search,'> new chat');
        const command=search.ariaLabel==='Run actions'&&text('.spotlight-row-title')==='Start thread'&&text('.spotlight-shortcut')==='⌘N';
        input(search,'> start');q('[role=option]')?.click();
        document.body.textContent=JSON.stringify({named,original,alias,library,names,command,calls});
      `}});
    const file=join(dir,'test.html');
    await writeFile(file,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(file).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body[^>]*>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'completed all three managed screens');
    assert.deepEqual(JSON.parse(result),{named:true,original:true,alias:true,library:true,names:true,command:true,
      calls:['assigned:a','project','chat']});
  } finally {await rm(dir,{recursive:true,force:true});}
});

// Spec: MUS-SPEC-15-11620E (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-11620e)
test('Work fonts and personal widgets follow local account preferences and workspace availability',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-font-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"'},
      stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
        import {createRoot} from 'react-dom/client';
        import {flushSync} from 'react-dom';
        import {Appearance,usePreferences} from './Appearance';
        import {restore,preferenceKey} from './preferences';
        import './entry.css';
        const home={site_id:'site',name:'Studio',user:'member',workspaces:[]};
        const key=preferenceKey(home.site_id,home.user);
        localStorage.setItem(key,JSON.stringify({theme:'dark',textSize:'large'}));
        const root=createRoot(document.getElementById('root')),q=s=>document.querySelector(s);
        function Settings({allowed}){return <Appearance home={home} prefs={usePreferences(home)} connections={false} inbox={allowed} drafts={allowed}/>;}
        const render=(allowed,id)=>flushSync(()=>root.render(<Settings key={id} allowed={allowed}/>));
        render(true,1);q('.preferences').click();
        const old=restore(localStorage.getItem(key)), invalid=restore('{"font":"url(fake)","widgetInbox":"yes","widgetDrafts":1}');
        const defaults=old.theme==='dark'&&old.font==='system'&&!old.widgetInbox&&!old.widgetDrafts&&invalid.font==='system'&&!invalid.widgetInbox&&!invalid.widgetDrafts;
        const fonts=[];
        for(const radio of document.querySelectorAll('input[name=font]')){
          flushSync(()=>radio.click());
          fonts.push([document.documentElement.dataset.font,getComputedStyle(q('.font-preview')).fontFamily]);
        }
        for(const label of ['My inbox','My drafts'])flushSync(()=>q('[aria-label="'+label+'"]')?.click());
        render(true,2);
        const saved=restore(localStorage.getItem(key));
        const restored=saved.widgetInbox===true&&saved.widgetDrafts===true&&document.documentElement.dataset.font==='mono';
        render(false,2);
        const gated=!q('[aria-label="My inbox"],[aria-label="My drafts"]');
        document.body.textContent=JSON.stringify({defaults,fonts:fonts.map(f=>f[0]),distinct:new Set(fonts.map(f=>f[1])).size,restored,gated});
      `}});
    const file=join(dir,'test.html');
    await writeFile(file,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(file).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body[^>]*>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'completed font changes and local preference restore');
    assert.deepEqual(JSON.parse(result),{defaults:true,fonts:['system','sans','serif','mono'],distinct:4,restored:true,gated:true});
  } finally {await rm(dir,{recursive:true,force:true});}
});
