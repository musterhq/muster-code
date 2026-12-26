/** A hosted ticket (a worker does it on a Muster Server) shows only the controls that mean something there: no Delegate, no status
 *  picker, no Labels, Goal or Services, and a composer note that says why a message is not sent. A desktop task keeps all of them. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,
  localStorage:{getItem(){return null;},setItem(){}},requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout,
  ResizeObserver:class {observe(){} unobserve(){} disconnect(){}},
  getComputedStyle:()=>({getPropertyValue:()=>'',display:'block',transitionDuration:'0s',transitionDelay:'0s',animationName:'none'})});
(window.HTMLElement.prototype as any).getBoundingClientRect=function(){return {x:0,y:0,top:0,left:0,right:1000,bottom:800,width:1000,height:800};};
for(const [k,v] of [['offsetHeight',800],['offsetWidth',1000],['clientHeight',800],['clientWidth',1000]] as const)Object.defineProperty(window.HTMLElement.prototype,k,{configurable:true,get(){return v;}});
(window.HTMLElement.prototype as any).scrollTo=function(){};
const now=new Date().toISOString();
const base={id:'t1',key:'RAG-1',title:'Invoice 50/46',status:'todo',priority:'high',source:'local',projectId:'p1',parentId:null,goalId:null,assigneeId:null,assigneeLabel:'lea',createdAt:now,updatedAt:now,startedAt:null,completedAt:null,live:false,blockedByIds:[],origin:'You'};
const detail=(extra:object,note:string)=>({task:{...base,...extra},description:'',comments:[],runs:[],addressee:null,composerNote:note,subtasks:[],blocking:[],receipts:[],cards:[],mentionable:[]});
let current:any=detail({hosted:true},'A worker on this server does this ticket and reports here. Messages to a worker are not sent from here.');
(window as any).muster={subscribe(){return()=>{};},async invoke(command:string){
  if(command==='paperclip.task')return current;
  if(command==='paperclip.memory')return {scope:{kind:'project',label:'Payroll',folderId:null},repo:null,query:'',records:[],engine:'not-configured',note:''};
  return undefined;
}};
const {createRoot}=await import('react-dom/client');
const {TaskView}=await import('../src/renderer/components/HubTask');
const root=createRoot(document.getElementById('root')!);
const snapshot={projects:[{id:'p1',name:'Payroll',status:'in_progress',description:'',source:'local'}],tasks:[base],goals:[],agents:[],runs:[],inbox:[]};
const mount=async()=>{root.render(<TaskView taskId="t1" snapshot={snapshot as any} onOpenTask={()=>{}} onOpenAgent={()=>{}}/>);await delay(250);};
const labels=()=>[...document.querySelectorAll('.ws-prop dt')].map(e=>e.textContent!.trim());

import {check} from './dom-check.ts';
// Spec: MUS-SPEC-13-1279A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1279a)
await check('a hosted ticket page hides Delegate, status editing, Labels, Goal and Services and says why a message is not sent; a desktop task keeps them',async()=>{
await mount();
assert.ok(!document.querySelector('.ws-delegate'),'a hosted ticket offers no Delegate');
assert.ok(!labels().includes('Labels')&&!labels().includes('Goal'),'no Labels or Goal rows on a hosted ticket');
assert.equal(document.querySelector<HTMLSelectElement>('select[aria-label="Status"]')!.disabled,true,'the status is shown, not editable');
assert.ok(![...document.querySelectorAll('[role="tab"]')].some(t=>/Services/.test(t.textContent!)),'no Services tab');
const composer=document.querySelector<HTMLTextAreaElement>('.ws-thread textarea, textarea')!;
assert.equal(composer.disabled,true,'a message cannot be typed to a worker from here');
assert.match(composer.getAttribute('placeholder')??'',/A worker on this server does this ticket/,'the composer says why a message is not sent');
const status=document.querySelector<HTMLSelectElement>('select[aria-label="Status"]')!;
const why=document.getElementById(status.getAttribute('aria-describedby')??'none');
assert.ok(why,'the status picker points at a sentence that says why it is read-only');
assert.match(why!.textContent!,/reviewer accepts it or sends it back/,'a ticket changes status by a reviewer deciding, in plain words');
assert.equal(status.getAttribute('title'),why!.textContent,'the same sentence is the tooltip');

// A desktop task keeps every one of them.
current=detail({}, 'This task is yours. Assign it to a Roster agent to message its runs.');
root.render(<div/>);await delay(50);
await mount();
assert.ok(labels().includes('Labels')&&labels().includes('Goal'),'a desktop task keeps Labels and Goal');
assert.equal(document.querySelector<HTMLSelectElement>('select[aria-label="Status"]')!.disabled,false);
assert.ok(!document.querySelector('[data-testid="role-reason"]'),'a desktop task shows no role note');
assert.ok([...document.querySelectorAll('[role="tab"]')].some(t=>/Services/.test(t.textContent!)),'a desktop task keeps Services');
});
// Spec: MUS-SPEC-13-1420B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1420b)
await check('on a hosted ticket the disabled Comment box and Send button each carry the reason, as a tooltip and as their description',async()=>{
current=detail({hosted:true},'A worker on this server does this ticket and reports here. Messages to a worker are not sent from here.');
root.render(<div/>);await delay(50);
await mount();
const field=document.querySelector<HTMLTextAreaElement>('textarea')!;
const send=document.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
assert.equal(send.disabled,true,'Send is off on a hosted ticket');
const reason=field.getAttribute('placeholder')!;
assert.match(reason,/A worker on this server does this ticket/);
assert.equal(field.getAttribute('title'),reason,'the Comment box has the reason as its tooltip');
for(const control of [field,send]){
  const why=document.getElementById(control.getAttribute('aria-describedby')??'none');
  assert.ok(why,`${control.tagName} points at the sentence that says why it is off`);
  assert.equal(why!.textContent,reason,'the same words as the composer placeholder');
}
assert.ok(send.closest('.tip-anchor'),'Send sits in a tooltip anchor, so the reason shows on hover even though the button is disabled');
});
root.unmount();
process.exit(0);
