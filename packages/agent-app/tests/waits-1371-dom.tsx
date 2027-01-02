/** #1371: a chat that waits on background work after its turn looks busy (working row with what it waits on and a timer,
 *  the sidebar's working spinner), and the wake report reads as Muster's note on the left, never the user's bubble. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
window.innerWidth=1000;window.innerHeight=800;
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:{getItem:()=>null,setItem(){}}});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;(window as any).getSelection=()=>({anchorNode:null,anchorOffset:0,focusNode:null,focusOffset:0,rangeCount:0});
class Highlight extends Set<any>{constructor(...ranges:any[]){super(ranges);}}
Object.assign(globalThis,{Highlight,CSS:{highlights:new Map<string,Highlight>()}});
Object.defineProperty(window.HTMLElement.prototype,'clientHeight',{get(){return 600;}});
Object.defineProperty(window.HTMLElement.prototype,'scrollHeight',{get(){return Number.parseFloat(this.querySelector?.('.timeline-inner')?.style.height||'600');}});
Object.defineProperty(window.HTMLElement.prototype,'offsetHeight',{get(){return this.classList.contains('timeline-row')?40:600;}});
Object.defineProperty(window.HTMLElement.prototype,'offsetWidth',{get(){return 800;}});
window.HTMLElement.prototype.getBoundingClientRect=function(){return{x:0,y:0,height:this.classList.contains('timeline-row')?40:600,width:800,top:0,left:0,bottom:600,right:800};};
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLElement.prototype.scrollIntoView=function(){};
window.HTMLElement.prototype.scrollTo=function({top}:any){this.scrollTop=Math.max(0,Math.min(top,this.scrollHeight-this.clientHeight));};
window.HTMLTextAreaElement.prototype.setSelectionRange=function(start:number,end:number){this.selectionStart=start;this.selectionEnd=end;};
window.HTMLCanvasElement.prototype.getContext=()=>null;
(globalThis as any).CustomEvent=window.CustomEvent;

const at=new Date(Date.now()-60_000).toISOString(),waitedSince=new Date(Date.now()-23_000).toISOString();
const mk=(id:string,title:string,extra:Record<string,unknown>={})=>({id,title,folderId:'folder',status:'completed',updatedAt:at,pinned:false,archived:false,draft:'',model:'alpha-1',mode:'agent',providerId:'alpha',titleSource:'generated',...extra});
const chats=[mk('bg','Run sleep 45 in background',{waits:{count:1,kinds:{command:1}}}),mk('done','Finished chat')];
const bgItems=[
  {id:'u1',chatId:'bg',kind:'user',text:'Run "sleep 45 && echo done" in the background and tell me when it finishes.',createdAt:at},
  {id:'a1',chatId:'bg',kind:'assistant',text:'I started `sleep 45 && echo done` in the background.',status:'completed',createdAt:at},
];
const report='Muster: background work you were waiting on ended. This is its report, not a message from the user.\n\nBackground process "sleep 45" exited (exit code 0) after your last turn ended.\n\nLast 40 lines of its output:\n```\ndone\n```\n\nContinue the task from here: check the result, carry on with the next step, and report what happened.\n\nNothing else is running for you.';
const wokeItems=[...bgItems,{id:'w1',chatId:'bg',kind:'user',text:report,createdAt:at,data:{origin:'muster-report'}},{id:'a2',chatId:'bg',kind:'assistant',text:'The background command finished and printed `done`.',status:'completed',createdAt:at}];
const listeners=new Set<(event:any)=>void>();
window.muster={subscribe(fn:any){listeners.add(fn);return()=>{listeners.delete(fn);};},async invoke(command:string,input:any){
  if(command==='app.snapshot')return {version:1,chats,folders:[{id:'folder',name:'shop-demo',path:'/fixture/shop-demo'}],projects:[],activeChatId:'bg'};
  if(command==='chat.timeline')return {items:input.id==='bg'?bgItems:[],revision:1};
  if(command==='waits.list')return input.chatId==='bg'?[{id:'w-1',chatId:'bg',kind:'command',name:'sleep 45',task:'sleep 45 && echo done',state:'waiting',startedAt:waitedSince}]:[];
  if(command==='chat.contextTelemetry')return {usedTokens:null,windowTokens:null,source:null,compacted:false,updatedAt:null};
  if(command==='chat.defaults')return {providerId:'alpha',model:'alpha-1',source:'runtime'};
  if(command==='providers.list')return [{id:'alpha',name:'Alpha',available:true,models:[{id:'alpha-1',name:'Alpha One'}]}];
  if(command==='processes.list')return {sessions:[]};
  if(command==='artifacts.sideChat.list')return {sideChats:[]};
  if(command==='checkout.leases')return {leases:[]};
  if(command==='plugins.list'||command==='plugins.inventory'||command==='skills.list'||command==='files.list')return [];
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
const {ChatView,Timeline}=await import('../src/renderer/components/ChatView');
const {Sidebar}=await import('../src/renderer/components/Sidebar');
const errors:unknown[]=[];const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
await store.boot();await delay(60);
const text=(selector:string)=>document.querySelector(selector)?.textContent??null;

// Spec: MUS-SPEC-14-1371B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1371b)
await check('#1371 after its turn, a chat waiting on a background command shows "Waiting on sleep 45" with a timer, the working spinner, and counts as working',async()=>{
  root.render(<><Sidebar/><ChatView/></>);
  for(let i=0;i<100&&!document.querySelector('.working-tail.is-waiting');i++)await delay(20);
  const row=document.querySelector('.working-tail.is-waiting');
  assert.ok(row,'the working row shows while the chat waits');
  assert.equal(row!.querySelector('.live-activity > .work-line-label')?.textContent,'Waiting on sleep 45');
  assert.match(row!.querySelector('.working-tail-time')?.textContent??'',/^· 0:2[3-5]$/,'a running timer from when the wait began');
  assert.equal(document.querySelectorAll('.working-tail').length,1,'one working row');
  // The sidebar row keeps the working spinner and counts as working; a finished chat does not.
  const bg=document.querySelector('[data-chat-id="bg"]')!,done=document.querySelector('[data-chat-id="done"]')!;
  assert.equal(bg.querySelector('.status-dot')?.getAttribute('data-status'),'running');
  assert.equal(bg.querySelector('.status-dot')?.getAttribute('aria-label'),'Working');
  assert.equal(bg.getAttribute('data-running'),'true');
  assert.equal(done.querySelector('.status-dot')?.getAttribute('data-status'),'completed');
  assert.equal(done.getAttribute('data-running'),null);
  // The chat's own header says Working too.
  assert.equal(text('.chat-head .status-dot .status-label'),'Working');
  // The timer ticks.
  const first=row!.querySelector('.working-tail-time')!.textContent;
  await delay(1100);
  assert.notEqual(document.querySelector('.working-tail.is-waiting .working-tail-time')?.textContent,first,'the timer moves on');
  assert.deepEqual(errors,[]);
  root.render(<></>);await delay(20);
});

// Spec: MUS-SPEC-14-1371C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1371c)
await check('#1371 the wake report reads as Muster\'s event row on the left with its markdown, never as the user\'s bubble',async()=>{
  root.render(<Timeline chatId="bg" items={wokeItems as any} running={false}/>);
  for(let i=0;i<100&&!document.querySelector('[data-testid="wake-event"]');i++)await delay(15);
  const row=document.querySelector('[data-testid="wake-event"]');
  assert.ok(row,'the report is an event row');
  assert.equal(row!.querySelector('.wake-event-summary')?.textContent,'Command "sleep 45" finished');
  assert.ok(!row!.textContent!.includes('Muster'),'the row has no "Muster" prefix');
  await (row!.querySelector('.wake-event-head') as HTMLElement).click();
  for(let i=0;i<100&&!row!.querySelector('.wake-event-body');i++)await delay(15);
  const body=row!.querySelector('.wake-event-body');
  assert.ok(body,'the report opens behind the chevron');
  // Markdown: the fenced output is a code block, not literal fences.
  assert.equal(body!.querySelector('pre')?.textContent?.trim(),'done');
  assert.ok(!(body!.textContent??'').includes('```'),'no literal fences');
  assert.ok(!(body!.textContent??'').includes('not a message from the user'),'the line meant for the agent is not shown');
  // The instructions for the agent are not shown; what ended, its exit code and its output are.
  for(const line of ['Continue the task from here','Nothing else is running for you'])assert.ok(!(body!.textContent??'').includes(line),`"${line}" is not shown`);
  assert.deepEqual([...body!.querySelectorAll('p')].map(node=>node.textContent),['Background process "sleep 45" exited (exit code 0) after your last turn ended.','Last 40 lines of its output:'],'only the exit line and the output label stay as text');
  const bubbles=[...document.querySelectorAll('.msg-user')].map(node=>node.textContent??'');
  assert.equal(bubbles.length,1,'only the user\'s own message is a bubble');
  assert.match(bubbles[0]!,/^Run "sleep 45/);
  assert.equal(row!.closest('.user-message-row'),null,'the row is not in a user row');
  assert.deepEqual(errors,[]);
});
root.unmount();
process.exit(0);
