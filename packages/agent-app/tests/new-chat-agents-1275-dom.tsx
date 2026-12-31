// #1275 (I-10, DOM): a fresh New chat draft aimed at a project lists the project's agents in its @ menu, as a project chat's
// composer does, and a message that names one goes to that agent as a team message.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
(globalThis as any).require=require;
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
window.document.oninput=null;window.getSelection=()=>({anchorNode:null,anchorOffset:0,focusNode:null,focusOffset:0,rangeCount:0});
let focused:any=window.document.body;
Object.defineProperty(window.document,'activeElement',{get:()=>focused});
window.HTMLElement.prototype.focus=function(){focused=this;this.dispatchEvent(new window.Event('focusin',{bubbles:true}));};
window.HTMLElement.prototype.blur=function(){focused=window.document.body;};
window.HTMLElement.prototype.getBoundingClientRect=()=>({height:200,width:600,top:0,left:0,right:600,bottom:200,x:0,y:0});
window.HTMLElement.prototype.getClientRects=function(){return this.closest('[hidden]')?[]:[this.getBoundingClientRect()];};
window.HTMLTextAreaElement.prototype.setSelectionRange=function(start:number,end:number){this.selectionStart=start;this.selectionEnd=end;};
if(!('defaultValue' in window.HTMLTextAreaElement.prototype))Object.defineProperty(window.HTMLTextAreaElement.prototype,'defaultValue',{get(){return this.textContent;},set(value){this.textContent=value;}});
Object.defineProperty(window.HTMLElement.prototype,'scrollHeight',{get:()=>40});
Object.defineProperty(window.HTMLElement.prototype,'clientWidth',{get:()=>600});
const style={minHeight:'26px',maxHeight:'200px',borderTopWidth:'0px',borderBottomWidth:'0px',lineHeight:'20px',paddingTop:'3px',paddingBottom:'3px',getPropertyValue:()=>'',display:'block',visibility:'visible',position:'static',overflow:'visible',animationName:'none',transitionDuration:'0s',transitionDelay:'0s',transitionProperty:'none',animationDuration:'0s',direction:'ltr',overflowX:'visible',overflowY:'visible',paddingLeft:'0px',paddingRight:'0px'};
window.getComputedStyle=()=>style;window.innerWidth=1200;window.innerHeight=800;
const memory=new Map<string,string>();
const localStorage={getItem:(key:string)=>memory.has(key)?memory.get(key)!:null,setItem:(key:string,value:string)=>{memory.set(key,String(value));},removeItem:(key:string)=>{memory.delete(key);}};
Object.assign(window,{localStorage});
Object.assign(globalThis,{window,document:window.document,Node:window.Node,HTMLElement:window.HTMLElement,HTMLButtonElement:window.HTMLButtonElement,Element:window.Element,ShadowRoot:window.ShadowRoot,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},localStorage,CustomEvent:window.CustomEvent,requestAnimationFrame:(callback:any)=>setTimeout(callback,0),cancelAnimationFrame:clearTimeout,getComputedStyle:()=>style});

const chats:any[]=[{id:'other',title:'Elsewhere',folderId:'loose',draft:'',pinned:false,archived:false,status:'completed',updatedAt:'',mode:'agent',permissionMode:'workspace',providerId:'fixture',model:'m'}];
const project={id:'project-one',name:'Q1 Planning',goal:'Plan Q1',folderIds:['folder'],primaryFolderId:'folder'};
const snapshot=()=>({chats,folders:[{id:'folder',name:'proj',path:'/proj'},{id:'loose',name:'loose',path:'/loose'}],projects:[project],version:1,activeChatId:'other'});
const calls:{command:string;input:any}[]=[],listeners=new Set<(event:any)=>void>();
const members=[{id:'lead',projectId:'project-one',name:'Lead',kind:'agent',title:'Agent'},{id:'designer',projectId:'project-one',name:'Designer',kind:'agent',title:'Agent'}];
(window as any).muster={subscribe(listener:any){listeners.add(listener);return()=>listeners.delete(listener);},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot();
  if(command==='chat.timeline')return {items:[],revision:1};
  if(command==='providers.list')return [{id:'fixture',name:'Fixture route',available:true,models:[{id:'m',name:'Model M'}]}];
  if(command==='project.members.list')return {members};
  if(command==='chat.create'){const chat={...chats[0],id:'created',title:'New chat',folderId:input.folderId,projectId:input.projectId};chats.push(chat);for(const listener of listeners)listener({type:'snapshot',snapshot:snapshot()});return chat;}
  if(command==='chat.defaults')return {providerId:'fixture',model:'m'};
  if(command==='project.team.message')return {tasks:['task-1']};
  if(command==='chat.send')return {runId:'run'};
  if(command==='files.list')return [{path:'README.md',kind:'file'},{path:'slides',kind:'directory'}];
  if(command==='plugins.list'||command==='plugins.inventory'||command==='attachments.list'||command==='providers.usage'||command==='mcp.servers.list')return [];
  if(command==='terminal.list')return [];
  if(command==='processes.summary')return {revision:1,sessions:[]};
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const {NewChatScreen}=await import('../src/renderer/components/NewChatScreen');
const {openNewChat,getNewChatDraft}=await import('../src/renderer/newChatDraft');
const store=await import('../src/renderer/store');
const errors:unknown[]=[],root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const render=async()=>{root.render(<NewChatScreen/>);await delay(60);};
const field=()=>document.querySelector('[data-testid="new-chat"] textarea.composer-input') as HTMLTextAreaElement;
// Write through the native setter so React's value tracker sees a real edit, as typing would.
const type=async(element:HTMLTextAreaElement,value:string)=>{let proto=Object.getPrototypeOf(element),descriptor;while(proto&&!(descriptor=Object.getOwnPropertyDescriptor(proto,'value')))proto=Object.getPrototypeOf(proto);descriptor!.set!.call(element,value);element.selectionStart=element.selectionEnd=value.length;element.dispatchEvent(new window.Event('input',{bubbles:true}));await delay(40);};
const sectionRows=(title:string)=>{const rows:HTMLElement[]=[];let node=Array.from(document.querySelectorAll('[data-testid="new-chat-popover"] .composer-menu-section')).find(header=>header.textContent===title)?.nextElementSibling;
  while(node&&!node.classList.contains('composer-menu-section')){rows.push(node as HTMLElement);node=node.nextElementSibling;}return rows;};
const label=(row:Element)=>row.querySelector('.composer-row-label')?.textContent;
const waitFor=async(test:()=>boolean,ms=2000)=>{for(let end=Date.now()+ms;!test()&&Date.now()<end;)await delay(20);};
await store.boot();
openNewChat({folderId:'folder',projectId:'project-one'});
await render();
assert.deepEqual(errors,[]);

// Spec: MUS-SPEC-01-1275A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1275a)
await check('a fresh New chat draft in a project lists the project agents in the @ menu, above its files',async()=>{
  await type(field(),'@');
  await waitFor(()=>sectionRows('Project agents').length>0&&sectionRows('Files').length>0);
  assert.deepEqual(sectionRows('Project agents').map(label),['Lead','Designer'],document.querySelector('[data-testid="new-chat-popover"]')?.textContent??'no menu');
  const sections=Array.from(document.querySelectorAll('[data-testid="new-chat-popover"] .composer-menu-section')).map(node=>node.textContent);
  assert.ok(sections.indexOf('Project agents')<sections.indexOf('Files'),`agents come first, as in a project chat: ${sections.join(', ')}`);
  await type(field(),'@des');
  await waitFor(()=>sectionRows('Project agents').length===1);
  assert.deepEqual(sectionRows('Project agents').map(label),['Designer'],'the typed name filters the agents');
});

// Spec: MUS-SPEC-01-1275B (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1275b)
await check('picking an agent in the New chat draft and sending makes the project chat and sends a team message to that agent',async()=>{
  sectionRows('Project agents')[0]!.click();await delay(60);
  assert.equal(getNewChatDraft().text,'@Designer ');
  await type(field(),'@Designer make the same deck');
  (document.querySelector('[data-testid="new-chat"] .composer-send') as HTMLButtonElement).click();
  await waitFor(()=>calls.some(call=>call.command==='project.team.message'));
  const created=calls.find(call=>call.command==='chat.create');
  assert.deepEqual(created?.input,{folderId:'folder',projectId:'project-one'});
  const sent=calls.find(call=>call.command==='project.team.message');
  assert.ok(sent,'a team message was sent');
  assert.equal(sent!.input.projectId,'project-one');assert.equal(sent!.input.chatId,'created');
  assert.deepEqual(sent!.input.memberIds,['designer']);
  assert.equal(sent!.input.text,'@Designer make the same deck');
  assert.equal(typeof sent!.input.requestId,'string');
  assert.equal(calls.some(call=>call.command==='chat.send'),false,'it does not also go out as a plain chat message');
  await waitFor(()=>store.getState().activeChatId==='created');
  assert.equal(store.getState().activeChatId,'created','the new project chat opens');
  assert.equal(getNewChatDraft().open,false);
});

root.unmount();
assert.deepEqual(errors,[]);
process.exit(0);
