/** Preview round 2: after an interrupt, an empty composer's send button is Resume; typing turns it back into Send.
 *  The runtime is a fake that records `chat.resume` and `chat.send`: no provider is contacted. Checks compare text and counts. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput=null;
const saved=new Map<string,string>();
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,HTMLButtonElement:window.HTMLButtonElement,Element:window.Element,Node:window.Node,Event:window.Event,CustomEvent:window.CustomEvent,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value),removeItem:(key:string)=>saved.delete(key)}});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',visibility:'visible',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',lineHeight:'20px',paddingTop:'3px',paddingBottom:'3px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:600,height:30,left:0,top:0,right:600,bottom:30});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLElement.prototype.scrollIntoView=function(){};
window.HTMLTextAreaElement.prototype.setSelectionRange=function(start:number,end:number){this.selectionStart=start;this.selectionEnd=end;};
window.HTMLCanvasElement.prototype.getContext=()=>null;
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:'Mozilla/5.0 Muster Electron/39.0.0',language:'en-US',platform:'MacIntel'}});

let chat:any={id:'one',title:'Migrate orders',folderId:'folder',status:'interrupted',updatedAt:new Date().toISOString(),pinned:false,archived:false,draft:'',model:'fixture-model',mode:'agent',providerId:'hybrow'};
const listeners=new Set<(event:any)=>void>();
const snapshot=()=>JSON.parse(JSON.stringify({version:1,chats:[chat],folders:[{id:'folder',name:'Folder',path:'/fixture'}],projects:[],activeChatId:'one'}));
const emit=()=>{for(const fn of listeners)fn({type:'snapshot',snapshot:snapshot()});};
const calls:{command:string;input:any}[]=[];
window.muster={subscribe(fn:any){listeners.add(fn);return()=>{listeners.delete(fn);};},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot();
  if(command==='chat.timeline')return {items:[{id:'u1',chatId:'one',kind:'user',text:'migrate the orders table',status:'completed',createdAt:chat.updatedAt}],revision:1};
  if(command==='chat.resume'){chat={...chat,status:'running'};emit();return {runId:'run-2'};}
  if(command==='chat.send')return {runId:'run'};
  if(command==='chat.contextTelemetry')return {usedTokens:null,windowTokens:null,source:null,compacted:false,updatedAt:null};
  if(command==='providers.list')return [{id:'hybrow',name:'Hybrow',available:true,models:[{id:'fixture-model',name:'Fixture'}]}];
  if(command==='plugins.list'||command==='plugins.inventory'||command==='skills.list'||command==='files.list')return [];
  if(command==='files.search')return {entries:[],truncated:false};
  if(command==='artifacts.sideChat.list')return {sideChats:[]};
  if(command==='settings.get')return {values:{}};
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
const {Composer}=await import('../src/renderer/components/Composer');
const {useStoreSlice}=await import('../src/renderer/useStore');
function Screen(){useStoreSlice('snapshot','activeChatId');const active=store.activeChat();return active?<Composer chat={active}/>:null;}
const errors:unknown[]=[];const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
await store.boot();root.render(<Screen/>);await delay(400);
assert.deepEqual(errors,[]);
const until=async(ok:()=>unknown,what:string,ms=3000)=>{for(let t=0;t<ms&&!ok();t+=10)await delay(10);assert.ok(ok(),what);};
const $=(selector:string)=>document.querySelector(selector) as HTMLElement|null;
const primary=()=>$('[data-testid="composer-primary"]') as HTMLButtonElement|null;
const count=(command:string)=>calls.filter(call=>call.command===command).length;
const setDraft=async(text:string)=>{store.setComposerDraft('one',text);await delay(40);};

await check('an empty composer after an interrupt shows Resume; typing turns it back into Send; clearing brings Resume back',async()=>{
  await until(()=>primary()?.getAttribute('aria-label')==='Resume where it stopped','the send button is Resume');
  assert.equal(primary()!.getAttribute('data-action'),'resume');
  assert.equal(primary()!.disabled,false);
  assert.equal(document.querySelectorAll('[data-action="resume"]').length,1,'one Resume action');
  assert.equal(/interrupted/i.test(document.querySelector('[data-testid="composer"]')?.textContent??''),false,'the composer shows no interrupted badge or word');
  await setDraft('actually, skip the index');
  await until(()=>primary()?.getAttribute('aria-label')==='Send (Enter)','typing switches it to Send');
  assert.equal(primary()!.getAttribute('data-action'),null);
  await setDraft('');
  await until(()=>primary()?.getAttribute('aria-label')==='Resume where it stopped','an empty composer offers Resume again');
});

await check('Resume continues the turn without sending a message; Enter in the empty composer does the same',async()=>{
  primary()!.click();
  await until(()=>count('chat.resume')===1,'Resume asks the runtime to continue');
  assert.deepEqual(calls.find(call=>call.command==='chat.resume')!.input,{id:'one'});
  assert.equal(count('chat.send'),0,'no message is sent');
  await until(()=>primary()?.getAttribute('aria-label')==='Stop','the chat works again and the button is Stop');
  // Interrupted again: Enter in the empty composer resumes too.
  chat={...chat,status:'interrupted'};emit();
  await until(()=>primary()?.getAttribute('aria-label')==='Resume where it stopped','Resume is back after the next interrupt');
  const field=$('[data-testid="composer-input"]') as HTMLTextAreaElement;
  field.dispatchEvent(Object.assign(new window.Event('keydown',{bubbles:true,cancelable:true}),{key:'Enter'}));
  await until(()=>count('chat.resume')===2,'Enter resumes');
  assert.equal(count('chat.send'),0);
});

await check('a chat that finished normally never offers Resume',async()=>{
  chat={...chat,status:'completed'};emit();
  await until(()=>primary()?.getAttribute('aria-label')==='Send (Enter)','a completed chat shows Send');
  assert.equal(document.querySelectorAll('[data-action="resume"]').length,0);
});
assert.deepEqual(errors,[]);
process.exit(0);
