import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {visiblePageText} from '../main/enterprise/browser-observation.ts';
// @ts-expect-error The shared headless browser locator is plain JavaScript.
import {headlessChromePath} from '../../tests/a11y-sim-1294-driver.mjs';

const chrome=headlessChromePath();
// Spec: MUS-SPEC-15-1162X (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162x)
test('Navigate and search managed tabs with desktop browser controls',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'managed-browser-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'entry.js'),define:{'process.env.NODE_ENV':'"production"'},
      stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
        import {createRoot} from 'react-dom/client';
        import {Browser} from './Browser';
        import './entry.css';
        window.requestAnimationFrame=callback=>setTimeout(()=>callback(performance.now()),16);
        window.cancelAnimationFrame=clearTimeout;
        const fixture=document.createElement('section');
        fixture.style.padding='24px';document.body.prepend(fixture);
        fixture.innerHTML='<h1>Orders</h1><p>Three items</p><a href="https://work.example/secret">Details</a>'+
          '<form><p>Private form</p><input type="password" value="hidden"></form><p contenteditable>Draft</p>'+
          '<p>API key <span>do not include</span></p><p hidden>Hidden</p><p style="opacity:0">Transparent</p>'+
          '<p style="position:absolute;top:7000px">Offscreen</p><iframe srcdoc="&lt;p&gt;Another origin&lt;/p&gt;"></iframe>';
        const excerpt=${visiblePageText};
        fixture.remove();
        const observe=workspace=>window.dispatchEvent(new CustomEvent('muster:work-browser-observe',{detail:{workspace,requestId:'request-1'}}));
        const seen=[],hosts=['work.example','html.duckduckgo.com'];
        const tabs=[{id:'a',url:'',title:''},{id:'b',url:'https://work.example/',title:'Orders'}];
        let active='a', lease, notify, draft='';
        window.entry={onBrowser(fn){notify=fn;return ()=>{}},async run(op,args){
          if(op!=='browser'||args.workspace!=='team'||(lease&&lease!==args.lease))throw Error('wrong scope');
          lease=args.lease;seen.push(args);
          if(args.action==='select')active=args.id;
          return {active,lease,hosts,tabs,observation:args.action==='observe'?'Orders ready':undefined,selection:args.action==='askSelection'?'Three items':undefined};
        }};
        const tick=()=>new Promise(resolve=>setTimeout(resolve,150)), find=q=>document.querySelector(q);
        const click=async label=>{const button=find('[aria-label="'+label+'"]');if(!button)throw Error('Missing '+label);button.click();await tick();};
        const fill=(input,text)=>{
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,text);
          input.dispatchEvent(new Event('input',{bubbles:true}));
        };
        const finish=value=>document.body.textContent=JSON.stringify(value);
        createRoot(find('#root')).render(<section className="work-web"><div className="work-tools"><span>Studio</span><button>↗</button><button>×</button></div>
          <Browser browserUse onReviewPage={()=>observe('team')} space={{id:'team',name:'Studio',agent:true}} onAsk={text=>draft=text}/></section>);
        (async()=>{
          await tick();
          const address=find('[aria-label="Website address"]');
          const granted=address.placeholder.includes('DuckDuckGo');
          notify({lease,active,tabs,hosts:['work.example']});await tick();
          const restricted=!address.placeholder.includes('DuckDuckGo');
          notify({lease,active,tabs,hosts:['work.example'],publicWeb:true});await tick();
          const search=granted&&restricted&&address.placeholder.includes('DuckDuckGo')&&document.body.innerText.includes('public HTTPS');
          if(!find('[role=tablist]'))return finish({missing:'desktop tabs'});
          fill(address,'public holiday dates');await tick();address.form.requestSubmit();await tick();
          const navigated=seen.some(a=>a.action==='navigate'&&a.url==='public holiday dates');
          find('[role=tab]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
          await tick();
          const switched=find('[role=tab][aria-selected=true]').innerText.trim()==='Orders';
          const fits=find('.browser-toolbar').scrollWidth<=innerWidth&&find('.browser-address-form input').clientWidth>70;
          await click('Toggle page tools');
          const prior=seen.length;
          await click('Browser profile: Studio');
          const scoped=!!find('[role=menu]')&&seen.slice(prior).some(a=>a.action==='hide')&&!document.body.innerText.includes('Personal');
          await click('Clear workspace cookies');
          await click('Find on page');
          const input=find('input[aria-label="Find on page"]');
          fill(input,'invoice');await tick();input.form.requestSubmit();await tick();
          await click('Ask about selection');
          const tools=seen.some(a=>a.action==='clearCookies')&&seen.some(a=>a.action==='find'&&a.id==='b'&&a.query==='invoice')&&draft==='Three items';
          let observed;
          window.addEventListener('muster:work-browser-observed',event=>observed=event.detail);
          observe('elsewhere');await tick();
          const privateTab=!seen.some(a=>a.action==='observe');
          find('.managed-review button').click();await tick();
          const reviewed=privateTab&&observed?.text==='Orders ready'&&observed?.requestId==='request-1'&&observed?.workspace==='team'&&draft==='Three items';
          notify({lease,denied:true});await tick();
          finish({excerpt,search,navigated,switched,fits,scoped,tools,reviewed,revoked:!find('[role=tablist]')&&!find('input')&&!!find('[role=alert]')});
        })().catch(e=>finish({error:e.message}));
      `}});
    const page=join(dir,'entry.html');
    await writeFile(page,'<!doctype html><link rel="stylesheet" href="entry.css"><div id="root" style="height:100vh"></div><script src="entry.js"></script>');
    for(const width of [720,390]){
      const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size='+width+',760','--virtual-time-budget=6000',
        ...(width===390?['--force-dark-mode']:[]),'--user-data-dir='+join(dir,String(width)),'--dump-dom',pathToFileURL(page).href],
        {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
      const result=dom.match(/<body[^>]*>(\{.*?\})<\/body>/)?.[1];
      assert.ok(result,'browser completed at '+width);
      assert.deepEqual(JSON.parse(result),{excerpt:'Heading: Orders\nThree items\nLink: Details',search:true,navigated:true,switched:true,fits:true,scoped:true,tools:true,reviewed:true,revoked:true});
    }
  } finally {await rm(dir,{recursive:true,force:true});}
});
