// #1077 (DOM): hosted setup checklist and role-aware model and personal-agent controls.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
(globalThis as any).require=require;
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
window.getSelection=()=>({anchorNode:null,anchorOffset:0,focusNode:null,focusOffset:0,rangeCount:0});
window.HTMLElement.prototype.getBoundingClientRect=()=>({height:200,width:600,top:0,left:0,right:600,bottom:200,x:0,y:0});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLTextAreaElement.prototype.setSelectionRange=function(start:number,end:number){this.selectionStart=start;this.selectionEnd=end;};
const style={minHeight:'26px',maxHeight:'200px',borderTopWidth:'0px',borderBottomWidth:'0px',lineHeight:'20px',paddingTop:'3px',paddingBottom:'3px',getPropertyValue:()=>'',display:'block',visibility:'visible',position:'static',overflow:'visible',animationName:'none',transitionDuration:'0s',transitionDelay:'0s',transitionProperty:'none',animationDuration:'0s',direction:'ltr',overflowX:'visible',overflowY:'visible',paddingLeft:'0px',paddingRight:'0px'};
window.getComputedStyle=()=>style;window.innerWidth=1200;window.innerHeight=800;
const memory=new Map<string,string>();
const localStorage={getItem:(key:string)=>memory.has(key)?memory.get(key)!:null,setItem:(key:string,value:string)=>{memory.set(key,String(value));},removeItem:(key:string)=>{memory.delete(key);}};
Object.assign(window,{localStorage});
Object.assign(globalThis,{window,document:window.document,Node:window.Node,HTMLElement:window.HTMLElement,HTMLButtonElement:window.HTMLButtonElement,Element:window.Element,ShadowRoot:window.ShadowRoot,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},localStorage,CustomEvent:window.CustomEvent,Event:window.Event,requestAnimationFrame:(callback:any)=>setTimeout(callback,0),cancelAnimationFrame:clearTimeout,getComputedStyle:()=>style});

let role:'admin'|'member'='admin',policy:any|undefined={personalAgents:false,showModelControls:false,canManage:true},projects:any[]=[{id:'p1',name:'Finance',role:'owner',canManage:true,members:[{userId:'u1',username:'ana',displayName:'Ana',role:'owner',status:'active'},{userId:'u2',username:'raj',displayName:'Raj',role:'editor',status:'active'}],invites:[]}];
const writes:any[]=[],local:string[]=[];
const chat:any={id:'chat',title:'New',folderId:'folder',draft:'',pinned:false,archived:false,status:'completed',updatedAt:'',mode:'agent',permissionMode:'workspace',providerId:'terra',model:'terra-1'};
(window as any).muster={host:'web',subscribe:()=>()=>{},async invoke(command:string,input:any){
  local.push(command);
  if(command==='app.snapshot')return {chats:[chat],folders:[{id:'folder',name:'Workspace',path:'/workspace'}],projects:[],version:1,activeChatId:'chat'};
  if(command==='providers.list')return [{id:'terra',name:'Terra',available:true,models:[{id:'terra-1',name:'Terra One'}]}];
  if(command==='chat.defaults')return {providerId:'terra',model:'terra-1',source:'builtin'};
  if(command==='chat.create')return {...chat,id:'new'};
  if(command==='chat.send')return {runId:'run'};
  if(command==='chat.timeline')return {items:[],revision:1};
  if(['attachments.list','providers.usage','files.list','plugins.list','mcp.servers.list','terminal.list'].includes(command))return [];
  if(command==='settings.get')return {values:{}};
  return undefined;
}};
(window as any).musterServer={ready:Promise.resolve(),info:()=>({user:{id:'u1',username:'ana',displayName:'Ana',role,status:'active'},server:{version:'1',name:'Acme'}}),
  async invoke(command:string,input:any){
    if(command==='server.teamPolicy.get'){if(!policy)throw new Error('Unknown command');return policy;}
    if(command==='server.teamPolicy.set'){writes.push(input);policy={...policy,...input};return policy;}
    if(command==='server.projects.mine')return projects;
    if(command==='server.memory.get')return {engine:'local',locked:false,account:null,effective:'local'};
    if(command==='server.users.list')return [{id:'u1',username:'ana',displayName:'Ana',role:'admin',status:'active',activeSessions:1,projects:[]},{id:'u2',username:'raj',displayName:'Raj',role:'member',status:'active',activeSessions:0,projects:[]}];
    if(command==='server.access.list')return {projects:[],access:[]};
    if(command==='server.cost')return null;
    return [];
  },signOut:async()=>{}};
const {createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
const {ServerSettings}=await import('../src/renderer/components/settings/ServerSettings');
const {NewChatScreen}=await import('../src/renderer/components/NewChatScreen');
const {openNewChat,setNewChatText}=await import('../src/renderer/newChatDraft');
const errors:unknown[]=[],root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
await store.boot();
const q=(selector:string)=>document.querySelector(selector) as HTMLElement|null;
const until=async(ready:()=>unknown,why:string)=>{for(let i=0;i<150&&!ready();i++)await delay(20);assert.ok(ready(),why);};
const step=(id:string)=>q(`[data-setup-step="${id}"]`);

// Spec: MUS-SPEC-13-1077A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1077a)
await check('admins review setup and change optional team controls',async()=>{
  root.render(<ServerSettings/>);
  await until(()=>step('memory')?.getAttribute('data-state')==='done','the checklist loads');
  assert.deepEqual(['teams','provider','access','memory'].map(id=>step(id)?.getAttribute('data-state')),['done','done','done','done'],'steps come from real teams, provider, access and memory');
  const personal=q('[aria-label="Personal agents"]')!,models=q('[aria-label="Show model controls to employees"]')!;
  assert.equal(personal.getAttribute('aria-checked'),'false');
  personal.click();await delay(60);
  assert.deepEqual(writes,[{personalAgents:true,showModelControls:false}],'one write, both flags');
  assert.equal(q('[aria-label="Personal agents"]')!.getAttribute('aria-checked'),'true');
  models.click();await delay(60);
  assert.deepEqual(writes[1],{personalAgents:true,showModelControls:true});
  assert.doesNotMatch(document.body.textContent!,/sk-[a-z0-9]|apiKey|token/i);
  projects=[];policy=undefined;root.unmount();
  const next=createRoot(document.getElementById('root')!);next.render(<ServerSettings/>);
  await until(()=>step('teams')?.getAttribute('data-state')==='todo','an empty team is a to-do');
  await until(()=>q('[aria-label="Personal agents"]')?.hasAttribute('disabled'),'a missing policy disables editing');
  assert.equal(writes.length,2);
  next.unmount();
});

// Spec: MUS-SPEC-13-1077B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1077b)
await check('members send with the default when policy is unavailable',async()=>{
  role='member';policy=undefined;local.length=0;
  const host=document.createElement('div');document.body.appendChild(host);
  const view=createRoot(host);
  view.render(<NewChatScreen/>);openNewChat();
  await until(()=>q('textarea'),'composer renders');
  await delay(100);
  assert.ok(!q('.composer-model-button'),'no model picker for employees');
  setNewChatText('Draft the weekly note');await delay(60);
  (q('.composer-send')||q('[data-testid="composer-primary"]'))!.click();await delay(150);
  assert.ok(local.includes('chat.send'),'the message was sent');
  assert.ok(!local.includes('chat.selectProvider'),'with the existing default model');
  view.unmount();
  assert.deepEqual(errors,[]);
});
process.exit(0);
