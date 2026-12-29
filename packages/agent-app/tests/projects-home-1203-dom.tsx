import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
window.document.oninput=null;
// Base UI's focus manager checks `instanceof KeyboardEvent` (and friends), which linkedom does not define.
for(const name of ['KeyboardEvent','MouseEvent','PointerEvent','FocusEvent'])if(!(window as any)[name])(window as any)[name]=class extends window.Event {constructor(type:string,init:any={}){super(type,init);Object.assign(this,init);}};
const storage=new Map<string,string>();
let intervals=0;
const realSetInterval=globalThis.setInterval;
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,CustomEvent:window.CustomEvent,
  localStorage:{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>{storage.set(k,String(v));},removeItem:(k:string)=>{storage.delete(k);}},
  requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout,ResizeObserver:class {observe(){} unobserve(){} disconnect(){}},
  setInterval:((fn:any,ms:number)=>{intervals++;return realSetInterval(fn,ms);}) as typeof setInterval});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',transitionDelay:'0s',animationDuration:'0s'});
Object.assign(globalThis,{getComputedStyle:styles});(window as any).getComputedStyle=styles;
(window.HTMLElement.prototype as any).getBoundingClientRect=function(){return {x:0,y:0,top:0,left:0,right:1000,bottom:800,width:1000,height:800};};
(window.HTMLElement.prototype as any).getClientRects=function(){return [this.getBoundingClientRect()];};
for(const [key,value] of [['offsetHeight',800],['offsetWidth',1000],['scrollHeight',1600],['clientHeight',800],['scrollWidth',1000],['clientWidth',1000]] as const)Object.defineProperty(window.HTMLElement.prototype,key,{configurable:true,get(){return value;}});
Object.defineProperty(window.HTMLElement.prototype,'scrollTop',{configurable:true,get(){return this._top??0;},set(v){this._top=v;}});
(window.HTMLElement.prototype as any).scrollTo=function(){};
Object.defineProperty(window.document,'visibilityState',{get(){return 'visible';}});

// #1203 Individual Projects home: header search + Create, tabbed nav, Continue working cards with real status,
// recent files scoped to personal projects only, grid/list toggle, task rows route to the existing task hub.
const now=new Date().toISOString();
const proj=(id:string,name:string,extra:object={})=>({id,name,status:'in_progress',description:'',source:'local',repo:null,cwd:null,taskCount:3,openCount:2,paused:false,memory:null,...extra});
const details=(id:string,name:string,archived=false)=>({id,name,goal:'',folderIds:[],primaryFolderId:null,archived,archivedAt:archived?now:null});
storage.set('muster.personalFiles.local.mine',JSON.stringify([{id:'f1',title:'Launch brief',kind:'doc',versions:[{at:'2026-12-01T10:00:00Z'}]}]));
storage.set('muster.personalFiles.local.old',JSON.stringify([{id:'f2',title:'Archived notes',kind:'note',versions:[{at:'2026-12-02T10:00:00Z'}]}]));
storage.set('muster.personalFiles.local.shy',JSON.stringify([{id:'f3',title:'Hidden sheet',kind:'sheet',versions:[{at:'2026-12-03T10:00:00Z'}]}]));
storage.set('muster.personalFiles.local.imp',JSON.stringify([{id:'f4',title:'Org deck',kind:'slides',versions:[{at:'2026-12-04T10:00:00Z'}]}]));
const snapshot=()=>({paperclip:null,goals:[],approvals:[],labels:[],agents:[],runs:[],counts:{liveRuns:0,inbox:0,failedRuns:0,openTasks:1},fetchedAt:now,inbox:[],
  tasks:[{id:'t1',title:'Draft outline',projectId:'mine',status:'todo',source:'local',updatedAt:now,createdAt:now}],
  projects:[proj('mine','Spring campaign',{status:'planned'}),proj('paused','Checkout app',{paused:true}),proj('old','Old thing'),proj('shy','Shy project',{hidden:true}),proj('imp','Data Pipeline',{org:'RagnarDataOps'})]});
const calls:{command:string;input:any}[]=[];
(window as any).muster={subscribe(){return()=>{};},async invoke(command:string,input:any){calls.push({command,input});
  if(command==='paperclip.snapshot')return snapshot();
  if(command==='mailbox.list')return {messages:[],unacked:0,pending:0};
  if(command==='project.list')return [details('mine','Spring campaign'),details('paused','Checkout app'),details('old','Old thing',true),details('shy','Shy project'),details('imp','Data Pipeline')];
  if(command==='app.snapshot')return {folders:[],chats:[],projects:['mine','paused','old','shy','imp'].map(id=>({id,name:id,goal:'',folderIds:[]})),version:1};
  return undefined;
}};
const {createRoot}=await import('react-dom/client');
const {ProjectsScreen}=await import('../src/renderer/components/ProjectsScreen');
const hub=await import('../src/renderer/hubStore');
await (await import('../src/renderer/store')).boot();
await hub.refreshWorkspace();
const text=(sel:string,el:ParentNode=document)=>[...el.querySelectorAll(sel)].map(n=>n.textContent?.trim());
const click=async(el:Element|undefined|null)=>{assert.ok(el,'element exists');el!.dispatchEvent(new window.Event('click',{bubbles:true}));await delay(60);};
const tab=(label:string)=>[...document.querySelectorAll('.ph-tab')].find(b=>b.textContent===label||b.getAttribute('aria-label')===label);
const root=createRoot(document.getElementById('root')!);
root.render(<ProjectsScreen onBack={()=>{}} onStartChat={()=>{}}/>);
// The shell renders snapshot IDs before the project.list response brings back names and archive flags.
for(let i=0;i<100;i++){
  const names=text('.ph-tile .ph-name');
  if(names.includes('Spring campaign')&&names.includes('Checkout app')&&text('.ph-tag').includes('Paused'))break;
  await delay(40);
}

assert.ok(document.querySelector('.ph-top h1'),'header heading');
assert.ok(document.querySelector('.ph-top input[aria-label="Search projects"]'),'header search');
assert.equal(document.querySelector('.ph-create')?.textContent?.trim(),'Create','header Create');
assert.deepEqual(text('.ph-nav .ph-tab:not(.ph-icon)'),['Suggested','All projects','Tasks','Discussions','Files','Automations']);
assert.equal(tab('Suggested')?.getAttribute('aria-current'),'page','Suggested is the default');
assert.ok(text('.ph-title h2').includes('Continue working'));
const tiles=text('.ph-tile .ph-name');
assert.ok(tiles.includes('Spring campaign')&&tiles.includes('Checkout app'),'real projects show as cards');
assert.ok(!tiles.includes('Old thing')&&!tiles.includes('Shy project'),'archived and hidden projects stay out of Continue working');
const tagOf=(name:string)=>[...document.querySelectorAll('.ph-tile')].find(t=>t.querySelector('.ph-name')?.textContent===name)?.querySelector('.ph-tag')?.textContent;
assert.equal(tagOf('Spring campaign'),'Planned','real status label');
assert.equal(tagOf('Checkout app'),'Paused','real paused state');
assert.equal(document.querySelector('.ph-cover svg.project-cover')?.getAttribute('viewBox'),'0 0 400 204','ProjectCover illustration in the 1.95 cover');
assert.ok(text('.ph-title h2').includes('Recent files'));
assert.deepEqual(text('.ph-rows .ph-name'),['Launch brief'],'recent files only from visible personal projects (not archived, hidden or org)');

await click(tab('List view'));
assert.equal(document.querySelectorAll('.ph-tile').length,0,'list view drops cards');
assert.ok(text('.ph-row .ph-name').includes('Spring campaign'),'list view shows rows');
await click(tab('Grid view'));
assert.ok(document.querySelectorAll('.ph-tile').length>0,'grid view restores cards');

await click(tab('Tasks'));
assert.equal(tab('Tasks')?.getAttribute('aria-current'),'page');
const taskRow=[...document.querySelectorAll('.ph-row')].find(r=>r.textContent?.includes('Draft outline'));
await click(taskRow);
assert.deepEqual([hub.hubRoute().page,hub.hubRoute().arg],['task','t1'],'task row routes to the existing task hub');

await click(tab('Files'));
assert.deepEqual(text('.ph-rows .ph-name'),['Launch brief'],'Files tab scoped to personal projects');
assert.ok(!document.querySelector(".ph-rows")?.textContent?.includes("Invalid Date"),"version timestamps display as calendar dates");
root.unmount();
console.log('✓ projects home 1203');
process.exit(0);
