import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {copyFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {PDFDocument} from 'pdf-lib';
import ExcelJS from 'exceljs';
import {Document,Paragraph,Packer,ExternalHyperlink,TextRun,ImageRun} from 'docx';
// @ts-expect-error The shared headless browser locator is plain JavaScript.
import {headlessChromePath} from '../../tests/a11y-sim-1294-driver.mjs';

const chrome=headlessChromePath();
async function fixtures(){
  const pdf=await PDFDocument.create();
  pdf.addPage().drawText('Estimate');
  pdf.addPage().drawText('Page two');
  const book=new ExcelJS.Workbook();
  book.addWorksheet('Orders').addRow(['North',42]);
  book.addWorksheet('Totals').addRow(['Total',{formula:'21*2',result:42}]);
  const require=createRequire(import.meta.url),deck=new (require('pptxgenjs'))();
  deck.addSlide().addText('Review dates',{x:1,y:1});
  deck.addSlide().addText('Launch window',{x:1,y:1});
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const doc=new Document({sections:[{children:[new Paragraph('Local brief'),new Paragraph({children:[
    new ExternalHyperlink({link:'https://invalid.example',children:[new TextRun('External reference')]}),
    new ImageRun({type:'png',data:Buffer.from(png,'base64'),transformation:{width:12,height:12}}),
  ]})]}]});
  const word=await Packer.toBuffer(doc),oversize=Buffer.from(word);
  // A forged expansion size must be rejected before any part is inflated.
  const directory=oversize.readUInt32LE(oversize.length-6);
  oversize.writeUInt32LE(64*1024*1024,directory+24);
  const encode=(v:Uint8Array|string)=>Buffer.from(v).toString('base64');
  return {
    'quote.pdf':encode(await pdf.save()),'budget.xlsx':encode(new Uint8Array(await book.xlsx.writeBuffer())),
    'brief.docx':encode(word),'oversize.docx':encode(oversize),'deck.pptx':encode(await deck.write({outputType:'nodebuffer'})),
    'draft.md':encode('## Local notes\n\n**Ready**\n\n![Tracker](https://invalid.example/track) [Link](file:///tmp/doc)'),
    'plain.txt':encode('<script>neverRun()</script>'),
    'quote.csv':encode('item,amount\n"Two, items",42'),'quote.tsv':encode('item\tamount\nTravel\t12'),
    'sample.png':png,
    'broken.docx':encode('not an archive'),
  };
}

// Spec: MUS-SPEC-15-1162N (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162n)
// Spec: MUS-SPEC-15-1193A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1193a)
// Spec: MUS-SPEC-15-1194A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1194a)
test('Preview selected work files locally and remove them without sending or opening links',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-local-preview-'));
  try{
    const script=`
      const files=${JSON.stringify(await fixtures())},site_id='studio.example',user='maya@studio.example';
      const home={user,site_id,name:'Studio',workspaces:[{id:'work',name:'Studio',agent:true,files:true,agent_name:'Mira',browser_hosts:[],record_types:[]}]};
      let blocked=0;
      const stored=new Map();

      Object.defineProperty(window,'muster',{get(){blocked++;return undefined;}});
      window.entry={run:async(op,args)=>{
        if(op==='fileReview'){
          if(args.kind!=='upload'||!/^[a-f0-9]{64}$/.test(args.reference)||args.workspace!=='work'||args.data||args.files)throw Error('Unexpected upload');
          if(args.pins){
            if(args.pins.includes('"quote"')||args.pins.includes('Two, items'))blocked++;
            stored.set(args.reference,{base:'a'.repeat(32),pins:args.pins});
          }
          return {site_id,rows:[stored.get(args.reference)||{base:'',pins:'[]'}]};
        }
        if(op==='alongside')return true;
        if(op==='signin')return {origin:'https://studio.example',opened:true};
        if(op==='home'||op==='complete')return home;
        if(op==='post'||op==='document'||args?.files)blocked++;
        return {site_id,rows:[]};
      }};
      const tick=(ms=30)=>new Promise(resolve=>setTimeout(resolve,ms));
      const set=(el,val)=>{
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,val);
        el.dispatchEvent(new Event('input',{bubbles:true}));
      };
      // Wait on what the page does (DOM changes, loaded images, focus moves), not on fixed sleeps. A slow machine only
      // waits longer: the condition is checked once more at the deadline before it counts as a failure.
      const wait=fn=>new Promise(resolve=>{
        if(fn())return resolve(true);
        const events=['load','focusin','transitionend'];
        const done=value=>{observer.disconnect();for(const e of events)document.removeEventListener(e,recheck,true);clearTimeout(deadline);resolve(value);};
        const recheck=()=>{if(fn())done(true);};
        const observer=new MutationObserver(recheck);
        observer.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
        for(const e of events)document.addEventListener(e,recheck,true);
        const deadline=setTimeout(()=>done(!!fn()),10000);
      });
      const button=name=>[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===name||b.innerText===name);
      const panel=()=>document.querySelector('.local-preview');
      const text=()=>panel()?.innerText||'';
      const check=async name=>{
        const dt=new DataTransfer();
        dt.items.add(new File([Uint8Array.from(atob(files[name]),c=>c.charCodeAt(0))],name));
        const picker=document.querySelector('input[type=file][multiple][accept]');
        picker.files=dt.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
        await wait(()=>button('Remove '+name));
        if(!button('Preview '+name))throw Error('no preview action');
        button('Preview '+name).focus();button('Preview '+name).click();
        if(!await wait(()=>panel()&&text().includes(name)))throw Error('missing pane '+name);
        const expect=async fn=>{if(!await wait(fn))throw Error(name+' '+text().slice(0,120));};
        if(name==='quote.pdf'){
          await expect(()=>panel().querySelector('canvas')?.width>300&&button('Next page'));
          button('Next page').click();await expect(()=>text().includes('2 of 2'));
          button('Open full width').click();await expect(()=>panel().offsetWidth===innerWidth);
          button('Restore split view').click();await expect(()=>panel().offsetWidth<innerWidth);
          panel().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
          await expect(()=>!panel()&&document.activeElement===button('Preview '+name));
          button('Preview '+name).click();await expect(()=>!!panel());
        }else if(name==='budget.xlsx'){
          await expect(()=>text().includes('North')&&button('Totals'));
          button('Totals').click();await expect(()=>text().includes('42')&&!text().includes('North'));
        }else if(name==='brief.docx')await expect(()=>text().includes('Local brief')&&text().includes('External reference')&&!panel().querySelector('a[href]')&&panel().querySelector('img')?.naturalWidth>0);
        else if(name==='deck.pptx'){
          await expect(()=>text().includes('Review dates')&&button('Next slide'));
          button('Next slide').click();await expect(()=>text().includes('Launch window'));
        }else if(name==='draft.md'){
          await expect(()=>panel().querySelector('.md-body strong')&&!panel().querySelector('img,a[href]'));
          button('View source').click();await expect(()=>text().includes('## Local notes'));
        }else if(name==='sample.png')await expect(()=>panel().querySelector('img')?.naturalWidth>0);
        else if(name==='quote.csv')await expect(()=>text().includes('Two, items'));
        else if(name==='quote.tsv')await expect(()=>text().includes('Travel'));
        else if(name==='plain.txt')await expect(()=>text().includes('neverRun()')&&!panel().querySelector('script'));
        else await expect(()=>!!panel().querySelector('[role=alert]'));
        if(name!=='broken.docx'&&!panel().querySelector('[role=alert]')){
          if(!button('Annotate'))throw Error('Missing annotation action on '+name);
          button('Annotate').click();
          await expect(()=>text().includes('Private · Frappe'));
          if(panel().querySelector('.pin-number'))throw Error('Note leaked to '+name);
          // Wait for the surface itself: a PDF reopened a moment ago may still be drawing its page into a new canvas.
          const surface=()=>panel()?.querySelector('canvas, .local-grid td, .document-page, .local-text, .image-file img, .local-scroll');
          if(!await wait(()=>{const s=surface();return !!s&&(s.tagName!=='CANVAS'||s.width>300);}))throw Error('No surface '+name);
          const point=surface();
          const rect=point.getBoundingClientRect();
          for(const event of ['pointerdown','pointerup'])point.dispatchEvent(new PointerEvent(event,{bubbles:true,clientX:rect.left+6,clientY:rect.top+6,pointerId:4,button:0}));
          await expect(()=>panel().querySelector('[aria-label="Add a comment"]'));
          set(panel().querySelector('[aria-label="Add a comment"]'),'Check '+name);await expect(()=>button('Save comment')&&!button('Save comment').disabled);
          button('Save comment').click();await expect(()=>panel().querySelector('.pin-number')&&text().includes('Private · Frappe')&&text().includes('Check '+name));
          button('Annotate').click();
          button('Remove '+name).click();await expect(()=>!button('Remove '+name));
          const fresh=new DataTransfer();fresh.items.add(new File([Uint8Array.from(atob(files[name]),c=>c.charCodeAt(0))],name));
          const current=document.querySelector('input[type=file][multiple][accept]');
          current.files=fresh.files;current.dispatchEvent(new Event('change',{bubbles:true}));
          if(!await wait(()=>button('Preview '+name)))throw Error('No repeat preview for '+name);button('Preview '+name).click();await expect(()=>button('Annotate'));
          button('Annotate').click();await expect(()=>text().includes('Check '+name));
        }
        button('Remove '+name).click();
        if(!await wait(()=>!panel()&&!button('Remove '+name)))throw Error('removed preview still visible');
      };
      (async()=>{
        await wait(()=>document.querySelector('#site'));set(document.querySelector('#site'),site_id);await tick();
        document.querySelector('form').requestSubmit();await wait(()=>document.querySelector('textarea'));
        set(document.querySelector('textarea'),'Keep my draft');await tick();
        for(const name of Object.keys(files))await check(name);
        return {blocked,draft:document.querySelector('textarea').value};
      })().then(report,e=>report({error:e.message,trace:e.stack?.slice(0,300)}));
      function report(value){console.log('preview-result='+JSON.stringify(value));}
    `;
    await build({absWorkingDir:import.meta.dirname,bundle:true,minify:true,platform:'browser',target:'es2022',
      define:{'process.env.NODE_ENV':'"production"','import.meta.url':'undefined'},entryPoints:['entry.tsx'],
      outfile:join(dir,'enterprise/entry.js'),format:'iife',banner:{js:script}});
    const page=join(dir,'enterprise/entry.html');
    await copyFile(new URL('./entry.html',import.meta.url),page);
    await mkdir(join(dir,'renderer'));
    await copyFile(new URL('../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs',import.meta.url),join(dir,'renderer/pdf.worker.mjs'));
    const browser=spawn(chrome,['--headless','--disable-gpu','--allow-file-access-from-files','--disable-background-networking',
      '--window-size=1280,820','--enable-logging=stderr','--user-data-dir='+join(dir,'profile'),pathToFileURL(page).href],{stdio:['ignore','ignore','pipe']});
    const exit=once(browser,'exit');
    try{
      const value=await new Promise<string>((resolve,reject)=>{
        let log='';
        const timer=setTimeout(()=>reject(Error('Preview timed out '+log.slice(-500))),60000);
        browser.stderr.on('data',chunk=>{
          log+=chunk;
          const match=log.match(/preview-result=(\{[^}]+\})/);
          if(match){clearTimeout(timer);resolve(match[1]);}
        });
        browser.once('exit',()=>{clearTimeout(timer);reject(Error('Headless browser exited early'));});
      });
      assert.deepEqual(JSON.parse(value),{blocked:0,draft:'Keep my draft'});
    }finally{browser.kill();await exit;}
  }finally{await rm(dir,{recursive:true,force:true});}
});
