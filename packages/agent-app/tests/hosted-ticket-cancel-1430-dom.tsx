/** Cancel ticket and Restart ticket on a hosted ticket page: offered only to someone who may control the project, asked once before
 *  cancelling, and sent with this ticket's id. A stubbed bridge records what is sent. */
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
const sent:{command:string;input:any}[]=[];
(window as any).muster={subscribe(){return()=>{};},async invoke(command:string,input:any){
  if(command==='paperclip.task')return current;
  if(command==='project.tasks.cancel'||command==='project.tasks.restart'){sent.push({command,input});return {state:'running',changed:true,cancelled:command==='project.tasks.cancel'?1:0,inFlight:command==='project.tasks.cancel'?1:0,restarted:command==='project.tasks.restart'?1:0,taskId:input.taskId};}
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
const button=(text:string)=>[...document.querySelectorAll<HTMLButtonElement>('.ws-ticket-control button')].find(b=>b.textContent!.trim()===text);
const click=async(b:HTMLButtonElement|undefined)=>{assert.ok(b,'button present');b!.click();await delay(60);};
const NOTE='A worker on this server does this ticket and reports here. Messages to a worker are not sent from here.';
// Spec: MUS-SPEC-13-1430E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1430e)
await check('On a hosted ticket, Cancel ticket asks once before it stops the work and Restart ticket brings a cancelled one back, and neither is offered to someone who may not use them',async()=>{
current={...detail({hosted:true},NOTE),hostedControl:{canControl:true}};
await mount();
await click(button('Cancel ticket…'));
assert.ok(button('Cancel this ticket')&&button('Keep it'),'cancelling asks first');
assert.equal(sent.length,0,'nothing is sent before the person confirms');
await click(button('Keep it'));
assert.equal(sent.length,0,'Keep it sends nothing');
assert.ok(button('Cancel ticket…'));
await click(button('Cancel ticket…'));
await click(button('Cancel this ticket'));
assert.deepEqual(sent.map(x=>[x.command,x.input.projectId,x.input.taskId]),[['project.tasks.cancel','p1','t1']],'one cancel, for this ticket only');
assert.equal(typeof sent[0]!.input.requestId,'string');
assert.match(document.querySelector('.ws-ticket-control [role="status"]')!.textContent!,/^Cancelled\. A worker was running it; anything it sends now is refused\.$/);

sent.length=0;
current={...detail({hosted:true,status:'cancelled'},NOTE),hostedControl:{canControl:true}};
root.render(<div/>);await delay(50);
await mount();
assert.ok(!button('Cancel ticket…'),'a cancelled ticket is not offered Cancel');
await click(button('Restart ticket'));
assert.deepEqual(sent.map(x=>[x.command,x.input.taskId]),[['project.tasks.restart','t1']]);
assert.match(document.querySelector('.ws-ticket-control [role="status"]')!.textContent!,/back on the board/);

for(const [extra,status] of [[{hostedControl:{canControl:false}},'todo'],[{},'todo'],[{hostedControl:{canControl:false}},'cancelled']] as const){
  current={...detail({hosted:true,status},NOTE),...extra};
  root.render(<div/>);await delay(50);
  await mount();
  assert.ok(!document.querySelector('.ws-ticket-control'),`no ticket controls without permission (${status})`);
}
current={...detail({hosted:true,status:'in_review'},NOTE),hostedControl:{canControl:true}};
root.render(<div/>);await delay(50);
await mount();
assert.ok(!document.querySelector('.ws-ticket-control'),'a ticket waiting for review has nothing to cancel');
});
root.unmount();
process.exit(0);
