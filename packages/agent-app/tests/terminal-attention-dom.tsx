/** Run with npm run test:renderer (suite terminal-attention-dom). #1243: a terminal agent waiting for the user in Needs you. */
import assert from 'node:assert/strict';
import {check} from './dom-check.ts';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const saved=new Map<string,string>();
const storage={getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value),removeItem:(key:string)=>saved.delete(key)};
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:storage,sessionStorage:storage});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:224,height:30,left:0,top:0,right:224,bottom:30});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLElement.prototype.scrollIntoView=function(){};
window.HTMLElement.prototype.focus=function(){};
window.KeyboardEvent=class extends window.Event {};
window.MouseEvent=class extends window.Event {};
window.PointerEvent=class extends window.MouseEvent {};
window.getSelection=()=>({rangeCount:0,anchorNode:null,focusNode:null});
window.muster={subscribe(){return()=>{};},async invoke(command:string){
  if(command==='chat.timeline')return {items:[],revision:1};
  return {};
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const {PendingAttentionList,openAttention}=await import('../src/renderer/components/PendingAttention');
const store=await import('../src/renderer/store');
const {terminalDock}=await import('../src/renderer/processSummary');
const {buildActivity}=await import('../src/renderer/inboxModel');
const errors:unknown[]=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const terminal={itemId:'terminal:t1:wait-1',kind:'question' as const,createdAt:'2026-12-31T10:01:00.000Z',sourceLabel:'Terminal' as const,terminalId:'terminal:t1',terminalTitle:'claude'};
const attention={totalRequests:2,chats:[
  {chatId:'review',chatTitle:'Review the release',approvalCount:1,questionCount:0,requests:[{itemId:'approval-1',kind:'approval' as const,createdAt:'2026-12-31T10:00:00.000Z',sourceLabel:'Provider approval' as const}]},
  {chatId:'importer',chatTitle:'Fix the importer',approvalCount:0,questionCount:1,requests:[terminal]},
]};

// Spec: MUS-SPEC-16-1243D (docs/spec/clauses/16-notifications-and-attention.md#mus-spec-16-1243d)
await check('a waiting terminal agent is a Needs-you row like an approval and opens its chat with the terminal panel',async()=>{
  const opened:Array<[string,string,string]>=[];
  root.render(<PendingAttentionList attention={attention} onOpenTask={(chatId,itemId,request)=>opened.push([chatId,itemId,request.sourceLabel])}/>);await delay(30);
  assert.match(document.querySelector('.pending-attention__heading')!.textContent!,/Needs you.*2 pending/);
  const rows=[...document.querySelectorAll('.pending-attention li > button')] as HTMLButtonElement[];
  assert.equal(rows.length,2,'the terminal wait is listed next to the approval');
  // Same row: title, source line and the open arrow, in the same elements as a provider request.
  const [approvalRow,terminalRow]=rows;
  assert.equal(terminalRow!.className,approvalRow!.className);
  assert.equal(terminalRow!.querySelector('.pending-attention__task strong')!.textContent,'Fix the importer');
  assert.equal(terminalRow!.querySelector('.pending-attention__task > span')!.textContent,'Terminal · claude is waiting');
  assert.equal(terminalRow!.getAttribute('aria-label'),'Open task Fix the importer: Terminal · claude is waiting');
  assert.equal(terminalRow!.querySelectorAll('svg').length,approvalRow!.querySelectorAll('svg').length);
  terminalRow!.click();await delay(10);
  assert.deepEqual(opened,[['importer','terminal:t1:wait-1','Terminal']]);
  // Opening it shows the chat and its terminal panel; there is no card in the transcript to jump to.
  assert.equal(terminalDock().open,false);
  await openAttention('importer',terminal);
  assert.equal(store.getState().activeChatId,'importer');
  assert.equal(store.getState().pendingJump,undefined);
  assert.equal(terminalDock().open,true);
  // The Inbox row says the same and opens the chat.
  const chats=['review','importer'].map(id=>({id,title:id==='review'?'Review the release':'Fix the importer',status:'idle',draft:'',createdAt:'2026-12-31',updatedAt:'2026-12-31T10:00:00.000Z'}));
  const inbox=buildActivity({chats,folders:[],projects:[],attention} as never,null,Date.parse('2026-12-31T10:05:00.000Z'));
  const row=inbox.find(item=>item.title==='Fix the importer');
  assert.equal(row?.bucket,'needs');
  assert.equal(row?.why,'Terminal · claude is waiting');
  assert.deepEqual(row?.action,{kind:'chat',chatId:'importer'});
  root.unmount();assert.equal(errors.length,0,String(errors[0]??''));
});
console.log('PASS: terminal waits in Needs you');
