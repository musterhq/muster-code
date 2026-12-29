import {parseHTML} from 'linkedom';
import assert from 'node:assert/strict';
const {window:w}=parseHTML('<html><body><div class="shell"><article id="app"></article></div></body></html>');
Object.assign(globalThis,{window:w,document:w.document,HTMLElement:w.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true,requestAnimationFrame:(fn:any)=>setTimeout(fn,0)});
w.HTMLElement.prototype.scrollIntoView=()=>{};
const calls:string[]=[];
(w as any).entry={run:async(op:string,args:any)=>{
 calls.push(op);
 if(op==='post'){assert.equal(args.visibility,'Agent');assert.equal(args.access_mode,'read-only');return {rows:[{author:'Mira',body:JSON.stringify({edit:'Two delivery teams in Pune.'})}]}}
 if(op==='saveDraft'){assert.equal(args.body,'Two delivery teams in Pune.');return {rows:[{...args,id:'d',base:'v1',updated:'2026-12-29'}]}}
 return {rows:[]};
}};
const React=await import('react'),{act}=React,{createRoot}=await import('react-dom/client'),{Drafts}=await import('../src/enterprise/Drafts');
const root=createRoot(document.getElementById('app')!);
await act(async()=>root.render(<Drafts space={{id:'demo',drafts:true,agent:true,agent_name:'Mira'} as any} cache={new Map()}/>));
const click=async(label:string)=>{let button=Array.from(document.querySelectorAll('button')).find(x=>x.textContent?.trim()===label||x.getAttribute('aria-label')===label);assert.ok(button,label);await act(async()=>button!.click())};
if(process.argv[2]==='sheet'){
 await click('Spreadsheet');
 assert.equal(document.querySelectorAll('table').length,1,'show a single editable grid');
 assert.ok(document.querySelector('article [role="log"]'),'a conversation beside the file');
 assert.equal(document.querySelectorAll('article .draft-name,article .draft-export,article .draft-heading').length,0);
 assert.equal(document.querySelectorAll('article textarea[aria-label="Ask about selection"]').length,1);
 assert.ok(document.querySelector('.review-pane [aria-label="File name"]'));
 assert.ok(!calls.includes('post'));
 const first=document.querySelector<HTMLElement>('[data-cell="A1"]')!;
 await act(async()=>first.click());
 assert.ok(!document.querySelector('.at-selection'));
 await click('Full view');
 assert.ok(document.querySelector('.review-full [aria-label="Cell formula"]'));
 await click('Exit full view');
} else {
await click('Report');
assert.ok(document.querySelector('.shell > .review-pane'),'right-hand review pane');
const input=document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask about selection"]')!;
await act(async()=>{Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype,'value')!.set!.call(input,'Write a two-team plan'); input.dispatchEvent(new w.Event('input',{bubbles:true}))});
await click('Draft a first version');
assert.match(document.querySelector('.review-pane ins')?.textContent||'',/Two delivery teams/);
assert.ok(!calls.includes('saveDraft'));
await click('Apply');
await act(async()=>{document.querySelector('form')!.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}))});
assert.equal(calls.filter(c=>c==='saveDraft').length,1);
}
await act(async()=>root.unmount());
