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
// Spec: MUS-SPEC-15-1162M (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162m)
test('Switch only between assigned workspaces from the desktop and narrow sidebar',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'workspace-picker-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'entry.js'),define:{'process.env.NODE_ENV':'"production"'},
      loader:{'.png':'dataurl','.woff2':'dataurl'},stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
        import './entry';
        // Chromium's virtual time advances timers independently of compositor frames.
        window.requestAnimationFrame=callback=>setTimeout(()=>callback(performance.now()),16);
        window.cancelAnimationFrame=clearTimeout;
        const user='employee',site_id='studio.example';
        const spaces=['Main','Implementation and logistics for the west coast warehouse'].map((name,i)=>({
          name,id:String(i),private:true,record_types:[],browser_hosts:[]
        }));
        const home={site_id,user,name:'Example',workspaces:spaces};
        window.entry={run:async(op,input)=>op==='alongside'?true:op==='signin'?{origin:'https://studio.example',opened:true}:
          op==='complete'||op==='home'?home:{site_id,rows:op==='messages'?[{owner:user,body:'Note '+input.workspace,creation:'2026-12-28 10:30'}]:[]}};
        const tick=()=>new Promise(resolve=>setTimeout(resolve,100));
        const until=async predicate=>{for(let n=0;n<25&&!predicate();n++)await new Promise(resolve=>setTimeout(resolve,40));};
        const key=(el,key)=>el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
        const find=q=>document.querySelector(q);
        const finish=result=>document.body.textContent=JSON.stringify(result);
        (async()=>{
          await tick();
          const site=find('#site');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(site,site_id);
          site.dispatchEvent(new Event('input',{bubbles:true}));
          await tick();find('form').requestSubmit();await tick();
          find('[aria-label="Show sidebar"]')?.click();await tick();
          const trigger=find('.workspace-trigger[aria-haspopup="menu"]');
          if(!trigger)return finish({missing:'workspace button'});
          const single=trigger.tabIndex===0&&!find('select[aria-label="Workspace"]');
          trigger.focus(); key(trigger,'ArrowDown');await tick();
          const popup=find('[role=menu]'), checked=find('[role=menuitemradio][aria-checked=true]');
          const box=popup.getBoundingClientRect();
          const fits=box.left>=0&&box.right<=innerWidth&&box.bottom<=innerHeight&&popup.scrollWidth<=popup.clientWidth;
          const current=checked?.innerText.trim()==='Main'&&trigger.value==='0';
          key(document.activeElement,'Escape');await until(()=>!find('[role=menu]')&&document.activeElement===trigger);
          const dismissed=!find('[role=menu]')&&document.activeElement===trigger&&trigger.offsetWidth>0;
          trigger.click();await tick();
          const items=document.querySelectorAll('[role=menuitemradio]');
          items[1].click();await until(()=>!find('[role=menu]')&&find('.mine')?.innerText.includes('Note 1'));
          finish({single,current,fits,dismissed,count:items.length,switched:trigger.value==='1'&&find('.mine').innerText.includes('Note 1')&&!find('[role=menu]')});
        })().catch(e=>finish({error:e.message}));
      `}});
    const page=join(dir,'entry.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="entry.css"><div id="root"></div><script src="entry.js"></script>');
    for(const width of [1440,390])for(const theme of ['light','dark']){
      const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size='+width+',844','--virtual-time-budget=7000',
        ...(theme==='dark'?['--force-dark-mode']:[]),'--user-data-dir='+join(dir,theme),'--dump-dom',pathToFileURL(page).href],
        {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
      const result=dom.match(/<body>(\{.*?\})<\/body>/)?.[1];
      assert.ok(result,'workspace workflow completed at '+width);
      assert.deepEqual(JSON.parse(result),{single:true,current:true,fits:true,dismissed:true,count:2,switched:true});
    }
  } finally {await rm(dir,{recursive:true,force:true});}
});
