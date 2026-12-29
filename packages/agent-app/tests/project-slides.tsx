import {parseHTML} from 'linkedom';
import assert from 'node:assert/strict';
const {window:w}=parseHTML('<html><body><div class="shell"><article id="app"></article></div></body></html>');
Object.assign(globalThis,{window:w,document:w.document,HTMLElement:w.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true,requestAnimationFrame:(fn:any)=>setTimeout(fn,0)});
w.HTMLElement.prototype.scrollIntoView=()=>{};
const calls:string[]=[];
(w as any).entry={run:async(op:string,args:any)=>{
 calls.push(op);
 if(op==='post'){assert.equal(args.visibility,'Agent');assert.equal(args.access_mode,'read-only');return {rows:[{author:'Mira',body:JSON.stringify({edit:[{title:'Launch',body:'Two delivery teams in Pune.'}],theme:'Ocean'})}]}}
 if(op==='saveDraft'){assert.equal(JSON.parse(args.body)[0].title,'Launch');return {rows:[{...args,id:'d',base:'v1',updated:'2026-12-29'}]}}
 return {rows:[]};
}};
const React=await import('react'),{act}=React,{createRoot}=await import('react-dom/client'),{Drafts}=await import('../src/enterprise/Drafts');
const root=createRoot(document.getElementById('app')!);
await act(async()=>root.render(<Drafts space={{id:'demo',drafts:true,agent:true,agent_name:'Mira'} as any} cache={new Map()}/>));
const click=async(label:string)=>{let button=Array.from(document.querySelectorAll('button')).find(x=>x.textContent?.trim()===label||x.getAttribute('aria-label')===label);assert.ok(button,label);await act(async()=>button!.click())};
await click('Presentation');
assert.ok(document.querySelector('.shell > .review-pane'),'slides beside prompt');
assert.equal(document.querySelector('[data-slide] h2')?.textContent,'');
const input=document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask about selection"]')!;
await act(async()=>{Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype,'value')!.set!.call(input,'Draft a launch deck'); input.dispatchEvent(new w.Event('input',{bubbles:true}))});
await click('Draft a first version');
assert.match(document.querySelector('[data-slide]')?.textContent||'',/Two delivery teams/);
assert.ok(!calls.includes('saveDraft'));
await click('Apply');
await click('Save');
assert.ok(calls.includes('saveDraft'));
await act(async()=>root.unmount());
