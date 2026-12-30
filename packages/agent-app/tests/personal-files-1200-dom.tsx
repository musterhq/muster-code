import {parseHTML} from 'linkedom';
import assert from 'node:assert/strict';
const {window:w}=parseHTML('<html><body><article class="pp"><div class="pp-head"><div class="pp-actions" id="actions"></div></div><section class="discussion">Discussion</section></article></body></html>');
const store=new Map<string,string>();
Object.assign(globalThis,{window:w,document:w.document,HTMLElement:w.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true,requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:{getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>store.set(k,v)}});
(w as any).localStorage=(globalThis as any).localStorage;
w.HTMLElement.prototype.scrollIntoView=()=>{};
if(!('oninput' in w.document))(w.document as any).oninput=null;
const calls:[string,any][]=[];let answer='';
(w as any).muster={invoke:async(op:string,args:any)=>{
 calls.push([op,args]);
 if(op==='chat.create'){assert.equal(args.projectId,'p1');return {id:'c1',model:'configured',mode:'agent'}}
 if(op==='chat.update'){assert.equal(args.mode,'ask');assert.equal(args.model,undefined);return {id:'c1',mode:'ask'}}
 if(op==='chat.send')return {runId:'r'};
 if(op==='chat.timeline')return {revision:1,items:[{id:'u',kind:'user',text:args.id,createdAt:''},{id:'a0',kind:'assistant',text:'partial',status:'running',createdAt:''},{id:'a',kind:'assistant',text:answer,status:'completed',createdAt:''}]};
 throw Error('unexpected '+op);
}};
const React=await import('react'),{act}=React,{createRoot}=await import('react-dom/client'),{ProjectFileButton}=await import('../src/project-studio/ProjectFileButton');
const root=createRoot(document.getElementById('actions')!);
await act(async()=>root.render(<ProjectFileButton projectId="p1"/>));
const buttons=()=>Array.from(document.querySelectorAll('button'));
const click=async(label:string)=>{const b=buttons().find(x=>x.textContent?.trim()===label||x.getAttribute('aria-label')===label);assert.ok(b,label);await act(async()=>b!.click())};
const type=async(el:any,value:string)=>{await act(async()=>{Object.getOwnPropertyDescriptor(el.tagName==="TEXTAREA"?w.HTMLTextAreaElement.prototype:w.HTMLInputElement.prototype,"value")!.set!.call(el,value);el.dispatchEvent(new w.Event('input',{bubbles:true}))})};
const article=document.querySelector('article.pp')!;
// MUS-SPEC-13-1200S1: Note is one click, separate from the type menu
await click('Note');
assert.ok(article.classList.contains('pf-open'));
const pane=article.querySelector(':scope > .pf-pane')!;assert.ok(pane,'pane is a sibling of .pp-head');
assert.ok(article.querySelector(':scope > .discussion'),'discussion stays');
assert.equal(pane.querySelector<HTMLTextAreaElement>('textarea[aria-label="File content"]')!.value,'');
assert.ok(!document.querySelector('[role=menu]'));
await click('Close file');
assert.ok(!article.classList.contains('pf-open'));assert.ok(!article.querySelector('.pf-pane'));
// MUS-SPEC-13-1200S2: menu has Word, Excel, PowerPoint only; sheet starts blank and proposal waits for Apply
await click('New file');
const items=Array.from(document.querySelectorAll('[role=menuitem]')).map(x=>x.textContent);
assert.deepEqual(items,['Word document','Excel workbook','PowerPoint deck']);
await click('Excel workbook');
assert.ok(document.querySelector('[role=tablist]'),'tabs for narrow widths');
answer=JSON.stringify({cells:[['Item','Cost'],['A','2'],['Total','=SUM(B2:B2)']]});
await type(document.querySelector('textarea[aria-label="Ask about this file"]'),'Make a budget');

await click('Ask');
await act(async()=>new Promise(r=>setTimeout(r,50)));
const ops=calls.map(c=>c[0]);
assert.deepEqual(ops.slice(0,3),['chat.create','chat.update','chat.send']);assert.ok(ops.includes('chat.timeline'));
assert.match(document.querySelector('.pf-proposal')?.textContent||'',/Total/);
assert.ok(!document.querySelector('.pf-edit input[value="Total"]'),'not applied before review');
await click('Apply');
assert.ok(document.querySelector('.pf-edit input[value="Total"]'));
// edit, versions, restore-as-new, comments, persistence
const cell=document.querySelector<HTMLInputElement>('.pf-edit input[value="A"]')!;await type(cell,'B');
await click('Save version');
assert.equal(document.querySelectorAll('.pf-versions li').length,3);
await click('Restore version 2');
assert.equal(document.querySelectorAll('.pf-versions li').length,4);
assert.ok(document.querySelector('.pf-edit input[value="A"]'));
await type(document.querySelector('textarea[aria-label="Comment"]'),'Check totals');
await click('Add comment');
assert.match(document.querySelector('.pf-comments')?.textContent||'',/Check totals/);
const key=[...store.keys()].find(k=>k.includes('p1'))!;assert.match(key,/^muster\.personalFiles\.local\./);
assert.match(store.get(key)!,/Check totals/);
assert.ok(!calls.some(c=>/write|file\.|work\./.test(c[0])),'no agent writes');
await click('Close file');
assert.equal(article.className,'pp');
await act(async()=>root.unmount());
console.log('personal-files-1200 ok');
