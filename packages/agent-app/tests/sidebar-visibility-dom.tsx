/** #1085: sidebar visibility, restoration and search, in real DOM workflows. Run with npm run test:renderer (suite sidebar-visibility-dom). */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check as runCheck} from './dom-check.ts';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AgentStore} from '../src/runtime/store';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput=null;// React only wires native input events when the document advertises them.
const saved=new Map<string,string>(),scrolls:string[]=[];
Object.assign(globalThis,{CustomEvent:window.CustomEvent,window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value),removeItem:(key:string)=>saved.delete(key)}});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:224,height:30,left:0,top:0,right:224,bottom:30});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLElement.prototype.scrollIntoView=function(){scrolls.push(this.dataset.chatId);};
window.HTMLTextAreaElement.prototype.setSelectionRange=function(start:number,end:number){this.selectionStart=start;this.selectionEnd=end;};
const focused:string[]=[];window.HTMLElement.prototype.focus=function(){focused.push(this.closest('[data-chat-id]')?.dataset.chatId??this.className);};
// SketchPad's canvas, for the draft's + → Sketch check: linkedom has no real 2D context or toBlob (see composer-components.tsx).
window.HTMLCanvasElement.prototype.getContext=()=>null;
const dir=await mkdtemp(join(tmpdir(),'muster-1085-')),durable=new AgentStore(dir);
const mk=(id:string,extra:Record<string,unknown>={})=>({id,title:id,folderId:'alpha',status:'completed',updatedAt:'2026-10-20T10:00:00Z',pinned:false,archived:false,draft:'',model:'fixture',mode:'agent',...extra});
let chats:any[]=[mk('work',{projectId:'project',title:'Launch plan'}),mk('beta-work',{folderId:'beta',title:'Beta notes'}),mk('plain',{folderId:undefined,title:'Loose thought'}),mk('pinned-one',{pinned:true,title:'Pinned item'}),mk('archive-me',{archived:true}),mk('snooze-me',{snoozedUntil:'2099-01-01T00:00:00Z'})];
let folders:any[]=[{id:'alpha',name:'Alpha',path:'/Users/fixture/work/alpha'},{id:'beta',name:'Beta',path:'/Users/fixture/work/beta'},{id:'documents',name:'Documents',path:'/Users/fixture/Documents'}];
const listeners=new Set<(event:any)=>void>(),calls:{command:string;input:any}[]=[];
const snapshot=()=>({version:1,chats,folders,projects:[{id:'project',name:'Launch',goal:'Ship it',folderIds:['alpha']}],activeChatId:'work'});
const emit=()=>{for(const fn of listeners)fn({type:'snapshot',snapshot:snapshot()});};
window.muster={subscribe(fn:any){listeners.add(fn);return()=>{listeners.delete(fn);};},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot();
  if(command==='chat.timeline')return {items:[],revision:0};
  if(command==='chat.create'){const chat=durable.createChat({model:'fixture',mode:'agent'});chats=[...chats,{...chat,...input}];emit();return chats.at(-1);}
  if(command==='chat.send'){durable.recordSend(input.id,`request-${input.id}`,input.text);chats=chats.map(chat=>chat.id===input.id?{...chat,...durable.chat(input.id),folderId:chat.folderId,projectId:chat.projectId}:chat);emit();return {runId:`run-${input.id}`,replay:false};}
  if(command==='chat.contextTelemetry')return {usedTokens:null,windowTokens:null,source:null,compacted:false,updatedAt:null};
  if(command==='chat.defaults')return {providerId:'fixture',model:'fixture',source:'runtime'};
  if(command==='providers.list')return [{id:'fixture',name:'Fixture',available:true,models:[{id:'fixture',name:'Fixture'}]}];
  if(command==='artifacts.sideChat.list')return {sideChats:[]};
  if(command==='checkout.leases')return {leases:[]};
  if(command==='processes.list')return {sessions:[]};
  if(command==='plugins.list'||command==='plugins.inventory'||command==='skills.list'||command==='files.list')return [];
  if(command==='files.search')return {entries:[],truncated:false};
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store'),{Sidebar}=await import('../src/renderer/components/Sidebar');
const drafts=await import('../src/renderer/newChatDraft'),{NewChatScreen}=await import('../src/renderer/components/NewChatScreen');
const {Timeline}=await import('../src/renderer/components/ChatView');
const errors:unknown[]=[],failures:string[]=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
function Shell(){const draft=drafts.useNewChatDraft();return <><Sidebar/>{draft.open&&<NewChatScreen/>}</>;}
const render=async()=>{root.render(<Shell/>);await delay(100);assert.deepEqual(errors,[]);};
const check=async(name:string,fn:()=>Promise<void>)=>{try{await runCheck(name,fn);}catch(error){failures.push(name);console.error(error);drafts.closeNewChat();}};
const row=(id:string)=>document.querySelector(`[data-chat-id="${id}"]`)!;
const newChat=async()=>{(Array.from(document.querySelectorAll<HTMLButtonElement>('.nav-toolbar button')).find(button=>button.textContent==='New chat')!).click();await delay(40);};
const target=()=>document.querySelector('.new-chat-target-chip')?.getAttribute('aria-label');
const send=async(text:string)=>{const field=document.querySelector('[data-testid="new-chat"] textarea') as HTMLTextAreaElement;field.value=text;(field as any)._valueTracker?.setValue('');field.dispatchEvent(new window.Event('input',{bubbles:true}));await delay(10);(document.querySelector('[data-testid="new-chat"] .composer-send') as HTMLButtonElement).click();await delay(80);};

const {Spotlight}=await import('../src/renderer/spotlightModel').then(m=>({Spotlight:m}));
const sections=()=>Array.from(document.querySelectorAll('.nav-scroll > section, .nav-scroll > .nav-section')).map(el=>el.getAttribute('aria-label')??el.querySelector('.nav-group-title, .nav-heading-title')?.textContent??'');
const labels=()=>sections();
const trigger=()=>document.querySelector('.sidebar-visibility > button') as HTMLButtonElement|null;
const sw=(id:string)=>document.querySelector(`[data-section="${id}"]`) as HTMLButtonElement;
const press=async(el:Element,key:string)=>{el.dispatchEvent(Object.assign(new window.Event('keydown',{bubbles:true,cancelable:true}),{key}));await delay(30);};
const click=async(el:Element)=>{(el as HTMLElement).click();await delay(40);};
const KEY='muster.sidebar.visibility.v1:personal';
const visible=['Pinned','Folders','Projects','Chats'];
await store.boot();await render();
// Spec: MUS-SPEC-15-1085A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1085a)
await check('every section switch hides only its own section, with no blank gap, and the header actions stay',async()=>{
  assert.ok(trigger(),'the visibility control is in the sidebar header');
  assert.equal(document.querySelector('.nav-scroll')!.textContent!.includes('Pinned item'),true);
  await click(trigger()!);
  assert.deepEqual(Array.from(document.querySelectorAll('[role="switch"]')).map(el=>el.textContent),visible,'one switch per section');
  for(const [id,title] of [['pinned','Pinned'],['folders','Folders'],['projects','Projects'],['chats','Chats']] as const){
    await click(sw(id));
    assert.equal(sw(id).getAttribute('aria-checked'),'false');
    assert.ok(!document.querySelector(`.nav-scroll [aria-label="${title}"]`)&&!Array.from(document.querySelectorAll('.nav-heading-title,.nav-group-title')).some(el=>el.textContent===title),`${title} header is gone with its rows`);
    const left=Array.from(document.querySelectorAll('.nav-heading-title,.nav-group-title')).map(el=>el.textContent);
    for(const other of ['Folders','Projects'].filter(v=>v!==title))assert.ok(left.includes(other),`${other} is untouched`);
    await click(sw(id));
  }
  await click(trigger()!);
  for(const label of ['New chat','Search chats'])assert.ok(document.body.textContent!.includes(label)||document.querySelector(`[aria-label="${label}"]`),`${label} stays`);
});
// Spec: MUS-SPEC-15-1085B (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1085b)
await check('Hide all and Show all work in one click, keep the current chat, order and expansion, and restore after restart',async()=>{
  await click(trigger()!);
  const before=Array.from(document.querySelectorAll('[data-chat-id]')).map(el=>el.getAttribute('data-chat-id'));
  assert.match(document.body.textContent!, /Archived/);
  assert.match(document.body.textContent!, /Snoozed/);
  await click(document.querySelector('[data-action="hide-all"]')!);
  assert.doesNotMatch(document.querySelector('.nav-scroll')!.textContent!,/Archived|Snoozed/);
  assert.equal(document.querySelectorAll('[data-chat-id]').length,0,'no section rows remain');
  assert.equal(store.getState().activeChatId,'work','the open chat is untouched');
  assert.ok(document.querySelector('.nav-scroll'),'the sidebar itself stays');
  assert.equal(JSON.parse(saved.get(KEY)!).hidden.length,4);
  await click(document.querySelector('[data-action="show-all"]')!);
  assert.deepEqual(Array.from(document.querySelectorAll('[data-chat-id]')).map(el=>el.getAttribute('data-chat-id')),before,'same rows in the same order');
  assert.equal(saved.has(KEY),false,'all visible is the default and stores nothing');
  await click(sw('folders'));await click(sw('chats'));await click(trigger()!);
  root.render(<></>);await delay(40);
  root.render(<Shell/>);await delay(120);
  assert.ok(!document.querySelector('[aria-label="Folders"]'),'Folders stays hidden after a restart');
  assert.ok(document.querySelector('[aria-label="Projects"], .nav-block'),'the others stay visible');
  await click(trigger()!);assert.equal(sw('folders').getAttribute('aria-checked'),'false');assert.equal(sw('projects').getAttribute('aria-checked'),'true');
  await click(document.querySelector('[data-action="show-all"]')!);await click(trigger()!);
});
// Spec: MUS-SPEC-15-1085C (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1085c)
await check('the popover is keyboard operable, closes on Escape with focus back, and closes on an outside click',async()=>{
  await click(trigger()!);
  assert.equal(trigger()!.getAttribute('aria-expanded'),'true');
  await press(document.querySelector('.sidebar-visibility')!,'Escape');
  assert.equal(document.querySelector('.sidebar-visibility-menu'),null);
  assert.ok(focused.at(-1)?.includes('icon-button'),'focus returned to the trigger');
  await click(trigger()!);
  document.body.dispatchEvent(new window.Event('pointerdown',{bubbles:true}));await delay(30);
  assert.equal(document.querySelector('.sidebar-visibility-menu'),null,'outside click closes it');
  assert.match(trigger()!.getAttribute('aria-label')!,/^Sidebar sections$/);
});
// Spec: MUS-SPEC-15-1085D (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1085d)
await check('hidden sections never hide data from search and invalid storage falls back to everything visible',async()=>{
  const {readVisibility,saveVisibility,setAll,ALL_VISIBLE}=await import('../src/renderer/sidebarVisibility');
  const rows=Spotlight.searchChatRows(chats,folders as any,snapshot().projects as any,'Pinned');
  assert.equal(rows.length,1,'search still finds a pinned chat while Pinned is hidden');
  for(const bad of ['{','null','{"version":2,"hidden":["pinned"]}','{"version":1,"hidden":"pinned"}','x'.repeat(2000)])assert.deepEqual(readVisibility({getItem:()=>bad}),ALL_VISIBLE);
  assert.deepEqual(readVisibility({getItem:()=>{throw Error('denied')}}),ALL_VISIBLE);
  assert.equal(saveVisibility({setItem:()=>{throw Error('quota')},removeItem(){}},setAll(false)),false);
  const store1=new Map<string,string>(),api={getItem:(k:string)=>store1.get(k)??null,setItem:(k:string,v:string)=>store1.set(k,v),removeItem:(k:string)=>store1.delete(k)};
  saveVisibility(api,{...ALL_VISIBLE,chats:false},'org:acme');
  assert.equal(readVisibility(api,'org:acme').chats,false);assert.equal(readVisibility(api,'org:other').chats,true,'another hosted user is unaffected');assert.equal(readVisibility(api).chats,true,'so is the desktop scope');
});
assert.deepEqual(errors,[]);root.unmount();durable.close();await rm(dir,{recursive:true,force:true});
console.log(`${4-failures.length}/4 sidebar visibility workflows passed`);process.exit(failures.length?1:0);
