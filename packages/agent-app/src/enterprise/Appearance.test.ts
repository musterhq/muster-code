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
        view.querySelector('.settings-back')?.click();await tick();
        const restored=!view.open&&document.activeElement===trigger&&document.querySelector('textarea').value==='my draft';
        document.body.textContent=JSON.stringify({fullHeight,segmented,account,restored});
      })();
    `}});
    const page=join(dir,'test.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    for(const width of [1280,390]){
      const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size='+width+',820','--virtual-time-budget=3000',
        '--user-data-dir='+join(dir,'profile-'+width),'--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
      const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
      assert.ok(result,'completed the entry workflow at '+width);
      assert.deepEqual(JSON.parse(result),{fullHeight:true,segmented:true,account:true,restored:true});
    }
  } finally {await rm(dir,{recursive:true,force:true});}
});
