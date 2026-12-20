/** Run with npm run test:renderer (suite pending-attention); dynamic chunks initialize UI after the DOM. */
import assert from 'node:assert/strict';
import {check} from './dom-check.ts';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const saved=new Map<string,string>(),scrolls:string[]=[];
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value)}});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:224,height:30,left:0,top:0,right:224,bottom:30});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLElement.prototype.scrollIntoView=function(){scrolls.push(this.dataset.chatId);};
window.KeyboardEvent=class extends window.Event {};
window.MouseEvent=class extends window.Event {};
window.PointerEvent=class extends window.MouseEvent {};
let focused:Element|null=null;
Object.defineProperty(document,'activeElement',{get:()=>focused??document.body});
window.HTMLElement.prototype.focus=function(){focused=this;};
window.HTMLElement.prototype.blur=function(){focused=null;};
const chats=['source','inactive'].map(id=>({id,title:id,projectId:'project',status:'running',draft:'',createdAt:'2026-12-19',updatedAt:'2026-12-19'}));
const snapshot=()=>({version:1,chats,activeChatId:'source',folders:[],projects:[{id:'project',name:'Test',folderIds:[]}],attention});
const subscribers = new Set<(event:any)=>void>();
function deliver(event:any) { for (const listener of subscribers) listener(event); }
let release!:()=>void;
const cold=new Promise<void>(resolve=>{release=resolve;});
const items=Array.from({length:240},(_,i)=>({chatId:'inactive',createdAt:'2026-12-19T10:00:00Z',text:`Message ${i}`,
  ...(i===47?{id:'approval-1',kind:'approval',status:'pending'}:i===134?{id:'question-1',kind:'question',status:'pending'}:{id:`row-${i}`,kind:'assistant'})}));
const decisions:string[]=[];
let refresh:Promise<unknown>|undefined;
window.muster={subscribe(fn:any){subscribers.add(fn);return()=>{subscribers.delete(fn);};},async invoke(command:string,input:any){
  if(command==='app.snapshot')return refresh??snapshot();
  if(command==='paperclip.snapshot')return null;
  if(command==='work.inbox.meta'||command==='paperclip.inbox.dismissed')return {items:[]};
  if(command==='chat.timeline'){if(input.id==='inactive')await cold;return {items:input.id==='inactive'?items:[],revision:1};}
  if(command==='approval.respond'||command==='question.respond'){
    decisions.push(input.id);
    if(decisions.length===1)throw new Error('Offline');
  }
  return {};
}};
window.getSelection=()=>({rangeCount:0,anchorNode:null,focusNode:null});
Object.defineProperties(window.HTMLElement.prototype,{
  clientHeight:{get:()=>350},scrollHeight:{get(){return parseFloat(this.querySelector('.timeline-inner')?.style.height||'350');}},
  offsetHeight:{get(){return this.classList.contains('timeline-row')?70:350;}},offsetWidth:{get:()=>800}
});
window.HTMLElement.prototype.scrollTo=function({top}:any){this.scrollTop=Math.max(0,Math.min(top,this.scrollHeight-this.clientHeight));queueMicrotask(()=>this.dispatchEvent(new window.Event('scroll')));};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const {PendingAttentionControl}=await import('../src/renderer/components/PendingAttention');
const errors:unknown[]=[],opened:Array<[string,string|undefined]>=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const attention={totalRequests:2,chats:[{chatId:'inactive',chatTitle:'Inactive task',approvalCount:1,questionCount:1,requests:[{itemId:'approval-1',kind:'approval' as const,createdAt:'now',sourceLabel:'Provider approval' as const},{itemId:'question-1',kind:'question' as const,createdAt:'now',sourceLabel:'Provider question' as const}]}]};
// Spec: MUS-SPEC-16-2A (docs/spec/clauses/16-notifications-and-attention.md#mus-spec-16-2a)
await check('open the exact pending action after a cold chat switch',async()=>{
  console.log('attention: popover');
  root.render(<PendingAttentionControl attention={attention} onOpenTask={(id,itemId)=>opened.push([id,itemId])}/>);await delay(40);
  const trigger=document.querySelector('[aria-label="2 requests need input"]') as HTMLButtonElement;assert.ok(trigger);
  assert.equal(!!document.querySelector('[data-native-preview-overlay]'),false,'requests are not an always-visible inline list');
  trigger.focus();trigger.click();await delay(60);assert.equal(errors.length,0,String(errors[0]??''));
  assert.ok(document.querySelector('[data-native-preview-overlay]'));
  const destination=document.querySelector('[aria-label="Open task Inactive task: Provider approval · 1 of 2"]') as HTMLButtonElement;assert.ok(destination);
  assert.equal(!!document.querySelector('input,textarea'),false,'global attention never answers a request');
  console.log('attention: escape');
  const escape=new window.KeyboardEvent('keydown',{bubbles:true,cancelable:true});Object.assign(escape,{key:'Escape',code:'Escape'});destination.dispatchEvent(escape);await delay(50);
  assert.equal(trigger.getAttribute('aria-expanded'),'false');assert.equal(document.activeElement===trigger,true,'Escape restores trigger focus');
  trigger.click();await delay(50);(document.querySelector('[aria-label="Open task Inactive task: Provider approval · 1 of 2"]') as HTMLButtonElement).click();await delay(40);
  assert.deepEqual(opened,[['inactive','approval-1']],'Needs you must open the exact pending action, not just its chat');assert.equal(trigger.getAttribute('aria-expanded'),'false');
  root.render(<PendingAttentionControl attention={{totalRequests:0,chats:[]}} onOpenTask={()=>{}}/>);await delay(20);
  assert.equal(!!document.querySelector('.pending-attention-trigger'),false);assert.equal(errors.length,0,String(errors[0]??''));
  const {PendingAttention}=await import('../src/renderer/components/PendingAttention');
  const {Timeline}=await import('../src/renderer/components/ChatView');
  const store=await import('../src/renderer/store'),{useStoreSlice}=await import('../src/renderer/useStore');
  const {HubScreen}=await import('../src/renderer/components/HubScreen');
  const {openHub}=await import('../src/renderer/hubStore');
  const draft=await import('../src/renderer/newChatDraft');
  function Connected(){
    const {activeChatId:id,timelines,screen}=useStoreSlice('activeChatId','timelines','screen');
    const rows=id&&timelines[id]?.value;
    const composing=draft.useNewChatDraft().open;
    if(screen==='hub')return <HubScreen/>;
    return <><PendingAttention/>{!composing&&id&&rows&&<Timeline key={id} items={rows} chatId={id} running/>}</>;
  }
  async function until(ok:()=>unknown){
    for(let i=0;i<100&&!ok()&&!errors.length;i++)await delay(10);
    assert.equal(errors.length,0,String(errors[0]??''));
    assert.equal(Boolean(ok()),true,`Timed out: ${ok}`);
  }
  console.log('attention: boot');
  await store.boot();
  const boot=store.getState().boot;
  assert.equal(boot.phase,'ready',boot.error ?? 'The renderer fixture must boot');
  root.render(<Connected/>);
  await until(()=>document.querySelector('.pending-attention-trigger'));
  (document.querySelector('.pending-attention-trigger') as HTMLButtonElement).click();
  await until(()=>document.querySelector('.pending-attention__task'));
  (document.querySelector('.pending-attention__task')!.closest('button') as HTMLButtonElement).click();
  await until(()=>store.getState().activeChatId==='inactive');
  assert.equal(store.getState().activeChatId,'inactive');
  assert.equal(!!document.querySelector('[data-item-id="approval-1"]'),false);
  console.log('attention: cold release');
  release();
  const focusedId=()=>document.activeElement?.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
  await until(()=>focusedId()==='approval-1');
  assert.equal(focusedId(),'approval-1','connected Needs you must focus the pending row, not the latest message');
  console.log('attention: focused approval');
  assert.ok(document.querySelector('[data-item-id="approval-1"] .approval-approve'));
  assert.equal(!!document.querySelector('[data-item-id="row-239"]'),false,'tail is outside the virtual window');
  assert.deepEqual(decisions,[],'opening must never decide');
  const approve=()=>document.querySelector<HTMLButtonElement>('.approval-approve')!;
  approve().click();await until(()=>document.querySelector('.approval-error'));
  assert.match(document.querySelector('.approval-error')!.textContent!,/Offline/);
  approve().click();approve().click();await delay(30);
  assert.deepEqual(decisions,['approval-1','approval-1'],'offline failure permits one explicit retry, not a double click');
  console.log('attention: retry');
  const repeat={type:'snapshot',snapshot:snapshot()};
  (document.querySelector('.pending-attention-trigger') as HTMLButtonElement).focus();
  deliver(repeat);deliver(repeat);await delay(35);assert.equal(focusedId(),undefined,'duplicate snapshots never re-focus');
  (document.querySelector('.pending-attention-trigger') as HTMLButtonElement).click();
  await until(()=>document.querySelectorAll('.pending-attention__task').length===2);
  console.log('attention: switch to question');
  const second=document.querySelectorAll('.pending-attention__task')[1]?.closest('button');
  assert.ok(second,'each pending request must be independently reachable');second.click();
  await until(()=>focusedId()==='question-1');assert.equal(focusedId(),'question-1');
  console.log('attention: same-chat Inbox over draft');
  draft.openNewChat();draft.setNewChatText('resume this draft');openHub('inbox');
  await until(()=>document.querySelectorAll('.ws-inbox-row').length===2);
  const approvalLink=Array.from(document.querySelectorAll<HTMLButtonElement>('.ws-inbox-row .ws-row-link')).find(link=>link.textContent?.includes('Provider approval'));
  assert.ok(approvalLink,'Inbox lists the exact approval independently from the question');
  approvalLink.click();await until(()=>store.getState().screen==='work');
  assert.equal(draft.getNewChatDraft().open,false,'Inbox must reveal even the chat under New chat');
  assert.equal(draft.getNewChatDraft().text,'resume this draft');
  await until(()=>focusedId()==='approval-1');
  assert.equal(decisions.length,2,'neither Inbox nor the focus jump submits an answer');
  assert.equal(approve().disabled,true,'a recycled virtual row must not resubmit an accepted decision');
  console.log('attention: revoke');
  const cleared={...snapshot(),attention:{totalRequests:0,chats:[]}};
  const unrelated={...attention.chats[0],chatId:'source',chatTitle:'Source',approvalCount:0,requests:[{...attention.chats[0].requests[1],itemId:'source-1'}]};
  deliver({type:'snapshot',snapshot:{...snapshot(),attention:{totalRequests:1,chats:[unrelated]}}});
  await until(()=>document.querySelector('.pending-attention-trigger')?.textContent==='1');
  assert.equal(store.getState().snapshot?.attention?.totalRequests,1);
  assert.equal(document.querySelector('.pending-attention-trigger')?.textContent,'1','an unrelated pending request stays visible');
  assert.equal(approve().disabled,true);
  deliver({type:'snapshot',snapshot:cleared});
  await until(()=>!document.querySelector('.pending-attention-trigger'));
  assert.equal(store.getState().snapshot?.attention?.totalRequests,0);
  assert.equal(!!document.querySelector('.pending-attention-trigger'),false);
  assert.equal(approve().disabled,true,'revoked handler cannot be invoked through stale timeline');
  await store.selectChat('inactive','question-1');await delay(35);
  assert.equal(focusedId(),'approval-1','withdrawn request is not reopened');
  assert.equal(store.getState().pendingJump,undefined);
  // A reconnect can start a pull before the runtime pushes the withdrawal.
  console.log('attention: late reconnect');
  let finish!:(value:unknown)=>void;
  refresh=new Promise(resolve=>{finish=resolve;});
  const reconnect=store.boot();
  deliver({type:'snapshot',snapshot:cleared});
  finish(snapshot());await reconnect;await delay(25);
  assert.equal(store.getState().snapshot?.attention?.totalRequests,0,'an old pull must not resurrect a withdrawn request');
  assert.equal(!!document.querySelector('.pending-attention-trigger'),false);
  root.unmount();assert.equal(errors.length,0,String(errors[0]??''));
});
console.log('PASS: compact attention popup, source navigation, Escape focus restoration and zero-state removal');
