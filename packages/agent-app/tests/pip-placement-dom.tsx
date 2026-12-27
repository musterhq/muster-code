/** A placed live preview keeps its spot and width across a reload of the window, can be resized, and is forgotten when it goes back to the chat. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
import {check} from './dom-check.ts';
const {window}=parseHTML('<html><body><main class="center"><div class="chat"><div class="timeline-shell"><div class="timeline"></div></div></div></main><div id="root"></div></body></html>');
const storage=new Map<string,string>();
const memory={getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>{storage.set(key,String(value));},removeItem:(key:string)=>{storage.delete(key);}};
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:(callback:any)=>setTimeout(callback,0),cancelAnimationFrame:clearTimeout,localStorage:memory,sessionStorage:memory,CustomEvent:window.CustomEvent});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s'});
Object.assign(globalThis,{getComputedStyle:styles});(window as any).getComputedStyle=styles;
let narrow=false;
window.HTMLElement.prototype.getBoundingClientRect=function(){
  if(narrow&&this.matches('main.center'))return {x:260,y:0,width:920,height:700,top:0,left:260,right:1180,bottom:700};
  if(narrow&&this.matches('.summary-card'))return {x:846,y:56,width:320,height:600,top:56,left:846,right:1166,bottom:656};
  if(this.matches('.timeline-shell'))return {x:260,y:56,width:920,height:600,top:56,left:260,right:1180,bottom:656};
  if(this.matches('main.center'))return {x:0,y:0,width:1000,height:900,top:0,left:0,right:1000,bottom:900};
  if(this.matches('.timeline')){
    const center=document.querySelector<HTMLElement>('main.center')!;
    const reserve=Number.parseFloat(center.style.getPropertyValue('--pip-reserve'))||0;
    const left=center.dataset.pipSide==='left'?reserve:0;
    const right=center.dataset.pipSide==='right'?1000-reserve:1000;
    return {x:left,y:0,width:right-left,height:900,top:0,left,right,bottom:900};
  }
  return {x:0,y:0,width:300,height:188,top:0,left:0,right:300,bottom:188};
};
(window as any).innerWidth=1400;(window as any).innerHeight=900;
const calls:{command:string;input:any}[]=[];
const chat={id:'c1',title:'Research',folderId:'repo',pinned:false,archived:false,draft:'',status:'running',updatedAt:'',model:'test',mode:'agent'};
const snapshot={chats:[chat],folders:[{id:'repo',name:'repo',path:'/repo'}],projects:[],version:1,activeChatId:'c1'};
const listeners=new Set<(event:any)=>void>();
// A browser step from minutes ago (a past session in the transcript): it must never get a PiP.
const oldStep={id:'old1',chatId:'c1',kind:'tool',text:'',status:'completed',createdAt:new Date(Date.now()-10*60_000).toISOString(),data:{type:'mcpToolCall',server:'computer-use',tool:'screenshot',arguments:'{"app":"Mail"}'}};
(window as any).muster={subscribe(listener:any){listeners.add(listener);return()=>listeners.delete(listener);},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot;
  if(command==='chat.timeline')return {items:[oldStep],cursor:null};
  if(command==='browser.status')throw new Error('closed');
  return undefined;
}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
const ui=await import('../src/renderer/computerUse');
const {ComputerPip}=await import('../src/renderer/components/ComputerPip');
await store.boot();await delay(30);

const frame=(host:string,at:number)=>({chatId:'c1',owner:'',profileId:'personal',dataUrl:'data:image/jpeg;base64,AA',width:2,height:1,url:`https://${host}/`,title:host,action:'Opened '+host,at});
const KEY='muster.pipPlacement';
// A window reloaded while the preview was parked at (200,150), 360px wide.
storage.set(KEY,JSON.stringify({x:200,y:150,width:360}));
ui.applyComputerEvent({type:'computerFrame',frame:frame('a.test',Date.now()-1000)});
const errors:unknown[]=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
root.render(<ComputerPip/>);
await delay(120);
const stack=()=>document.querySelector<HTMLElement>('.pip-stack')!;
const press=async(key:string,extra:Record<string,unknown>={})=>{const event=new window.Event('keydown',{bubbles:true,cancelable:true});Object.assign(event,{key,...extra});handle()!.dispatchEvent(event);await delay(30);};
const handle=()=>document.querySelector<HTMLElement>('.pip-resize');
// Spec: MUS-SPEC-09-1245C (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1245c)
await check('a preview parked by the user is back in the same spot and size after the window reloads, and stays there',async()=>{
  assert.deepEqual(errors,[]);
  assert.ok(stack().classList.contains('is-placed'),'it is placed, not back under the summary card');
  assert.equal(stack().style.width,'360px');
  assert.equal(stack().style.top,'150px');
  assert.equal(stack().style.right,`${1400-200-360}px`);
  await delay(900); // past the 700ms anchor poll: nothing pulls it back
  assert.equal(stack().style.top,'150px','no snap-back');
  assert.equal(stack().style.right,`${1400-200-360}px`,'no snap-back');
});
// Spec: MUS-SPEC-09-1245D (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1245d)
await check('a placed preview has a resize handle: the arrow keys widen and narrow it within limits, and the size is kept',async()=>{
  assert.ok(handle(),'a resize handle is there');
  assert.equal(handle()!.getAttribute('aria-label'),'Resize the live view');
  await press('ArrowRight');
  assert.equal(stack().style.width,'376px');
  assert.equal(JSON.parse(storage.get(KEY)!).width,376,'kept for the next reload');
  assert.equal(stack().style.top,'150px','the top-left stays put');
  for(let i=0;i<5;i++)await press('ArrowLeft',{shiftKey:true});
  assert.equal(stack().style.width,'200px','never narrower than the minimum');
});
// Spec: MUS-SPEC-09-1108A (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1108a)
await check('resize follows the pointer without storing intermediate positions and supports cancel and precise movement',async()=>{
  const element=handle()!;
  element.setPointerCapture=()=>{};
  const pointer=async(type:string,x:number)=>{
    const event=new window.Event(type,{bubbles:true,cancelable:true});
    Object.assign(event,{clientX:x,pointerId:3,button:0,isPrimary:true});
    element.dispatchEvent(event);await delay(32);
  };
  await pointer('pointerdown',400);await pointer('pointermove',460);
  assert.equal(stack().style.width,'260px');
  assert.equal(JSON.parse(storage.get(KEY)!).width,200);
  await pointer('pointercancel',460);
  assert.equal(stack().style.width,'200px');
  await pointer('pointerdown',400);await pointer('pointerup',492);
  assert.equal(JSON.parse(storage.get(KEY)!).width,292);
  await press('ArrowDown',{altKey:true});
  assert.equal(JSON.parse(storage.get(KEY)!).y,158);
  await press('End');assert.equal(stack().style.width,'640px');
  await press('Home');assert.equal(stack().style.width,'200px');
});
// Spec: MUS-SPEC-09-1245E (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1245e)
await check('returning the preview to the chat forgets the kept spot',async()=>{
  ui.floatSession(undefined);
  await delay(80);
  assert.equal(storage.has(KEY),false,'nothing kept');
  assert.equal(stack().classList.contains('is-placed'),false,'back under the summary card');
  assert.equal(handle(),null,'no resize handle when not placed');
});
console.log('pip-placement-dom ok');
process.exit(0);
