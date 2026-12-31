/** #1254: a project team chat shows the reply without Muster's context, and its ticket row in the sidebar shows the request. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput=null;
const saved=new Map<string,string>();
Object.assign(globalThis,{CustomEvent:window.CustomEvent,window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value)}});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:800,height:350,left:0,top:0,right:800,bottom:350});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLElement.prototype.scrollIntoView=function(){};
window.HTMLElement.prototype.scrollTo=function(){};
const chats:any[]=[{id:'kickoff',title:'Kickoff: say hi',folderId:'proj',projectId:'q1',status:'completed',updatedAt:'2026-12-31T10:00:00Z',pinned:false,archived:false,draft:'',model:'fixture',mode:'agent'}];
const snapshot=()=>({version:1,chats,folders:[{id:'proj',name:'proj',path:'/fixture/proj'}],projects:[{id:'q1',name:'Q1 Planning',goal:'Plan Q1',folderIds:['proj'],primaryFolderId:'proj'}],activeChatId:'kickoff'});
const ticket={id:'t1',key:'Q1-1',title:'Designer · draft a logo idea',status:'in_review',priority:'medium',source:'local',projectId:'q1',parentId:null,goalId:null,assigneeId:'member:designer',assigneeLabel:'Designer',createdAt:'',updatedAt:'2026-12-31T10:00:00Z',startedAt:'2026-12-31T10:00:00Z',completedAt:null,live:false,blockedByIds:[],origin:'You'};
const work={paperclip:null,tasks:[ticket],agents:[],projects:[],goals:[],runs:[],inbox:[],counts:{liveRuns:0,inbox:0,failedRuns:0,openTasks:1},fetchedAt:'2026-12-31T10:00:00Z'};
window.muster={subscribe(){return()=>{};},async invoke(command:string){
  if(command==='app.snapshot')return snapshot();
  if(command==='paperclip.snapshot')return work;
  if(command==='chat.timeline')return {items:[],revision:0};
  if(command==='chat.contextTelemetry')return {usedTokens:null,windowTokens:null,source:null,compacted:false,updatedAt:null};
  if(command==='chat.defaults')return {providerId:'fixture',model:'fixture',source:'runtime'};
  if(command==='providers.list')return [{id:'fixture',name:'Fixture',available:true,models:[{id:'fixture',name:'Fixture'}]}];
  if(command==='artifacts.sideChat.list')return {sideChats:[]};
  if(command==='checkout.leases')return {leases:[]};
  if(command==='processes.list')return {sessions:[]};
  if(command==='plugins.list'||command==='plugins.inventory'||command==='skills.list'||command==='files.list')return [];
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store'),{Sidebar}=await import('../src/renderer/components/Sidebar');
const {Timeline}=await import('../src/renderer/components/ChatView');
const errors:unknown[]=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
await store.boot();

// Spec: MUS-SPEC-12-1254F (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1254f)
await check('a reply that quotes Muster context shows only the reply, and code about it stays',async()=>{
  const quoted='Sure. Here is a short answer to **"<context source="project">\nProject: Q1 Planning\nShared goal: Plan Q1\n</context>\n\n<context source="Project context v1 (goal v1, 0 decisions)">\nShared goal version: v1\n</context>\n\nCurrent user request:"**.\n\nA sun over a calendar grid. The wrapper looks like `<context source="project">` in code.';
  root.render(<Timeline chatId="kickoff" items={[
    {id:'u1',chatId:'kickoff',kind:'user',text:'Draft a logo idea.',createdAt:'2026-12-31T10:00:00Z'},
    {id:'a1',chatId:'kickoff',kind:'assistant',text:quoted,createdAt:'2026-12-31T10:00:01Z'},
  ] as any}/>);
  await delay(120);
  assert.deepEqual(errors,[]);
  const reply=document.querySelector('.msg-assistant')!;
  assert.match(reply.textContent!,/A sun over a calendar grid\./);
  assert.doesNotMatch(reply.textContent!.replace(reply.querySelector('code')?.textContent??'',''),/<context|<\/context>|Shared goal|Current user request/,'no Muster framing in the reply prose');
  assert.equal(reply.querySelector('code')?.textContent,'<context source="project">','inline code keeps the markup it shows');
  root.render(<></>);await delay(20);
});

// Spec: MUS-SPEC-12-1254G (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1254g)
await check('a team ticket row in the sidebar starts at the request, not the owner name it shows beside it',async()=>{
  root.render(<Sidebar/>);
  let row:Element|null=null;
  for(let i=0;i<40&&!row;i++){await delay(25);row=document.querySelector('.ws-tree-row .chat-row-main');}
  assert.ok(row,'the project ticket row renders');
  assert.equal(row.querySelector('.chat-title')!.textContent,'draft a logo idea');
  assert.equal(row.querySelector('.ws-tree-agent')!.textContent,'Designer');
  assert.equal(row.getAttribute('title'),'Q1-1 · Designer · draft a logo idea','the tooltip keeps the full title');
  root.render(<></>);await delay(20);
});
root.unmount();
process.exit(0);
