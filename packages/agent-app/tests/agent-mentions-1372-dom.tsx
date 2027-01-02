// #1372 (DOM): every draft's @ menu lists the user's named agents and the folder's Claude Code agent types; Project
// agents stay in Project chats, and a picked named agent gets the message in its own chat.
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


const base={draft:'',pinned:false,archived:false,status:'completed',updatedAt:'',mode:'agent',permissionMode:'workspace',providerId:'fixture',model:'m'};
const chats:any[]=[
  {...base,id:'folder-chat',title:'Shop work',folderId:'shop'},
  {...base,id:'project-chat',title:'Plan',folderId:'proj',projectId:'project-one'},
  {...base,id:'mira',title:'Mira',assistant:true,assistantAvatar:'fox',folderId:undefined},
  {...base,id:'old-agent',title:'Retired',assistant:true,archived:true},
];
const project={id:'project-one',name:'Q1 Planning',goal:'Plan Q1',folderIds:['proj'],primaryFolderId:'proj'};
const snapshot=()=>({chats,folders:[{id:'shop',name:'shop-demo',path:'/shop'},{id:'proj',name:'proj',path:'/proj'}],projects:[project],version:1,activeChatId:'folder-chat'});
const calls:{command:string;input:any}[]=[],listeners=new Set<(event:any)=>void>();
const members=[{id:'lead',projectId:'project-one',name:'Lead',kind:'agent',title:'Agent'}];
const claudeAgents:Record<string,any[]>={shop:[{name:'code-reviewer',description:'Reviews diffs for bugs'}],proj:[{name:'planner',description:'Breaks work into steps'}]};
(window as any).muster={subscribe(listener:any){listeners.add(listener);return()=>listeners.delete(listener);},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot();
  if(command==='chat.timeline')return {items:[],revision:1};
  if(command==='providers.list')return [{id:'fixture',name:'Fixture route',available:true,models:[{id:'m',name:'Model M'}]}];
  if(command==='project.members.list')return {members};
  if(command==='claudeAgents.list')return claudeAgents[input.folderId]??[];
  if(command==='chat.defaults')return {providerId:'fixture',model:'m'};
  if(command==='chat.send')return {runId:'run'};
  if(command==='chat.create')throw new Error('no chat is created for a named agent');
  if(command==='files.list')return [{path:'README.md',kind:'file'}];
  if(command==='plugins.list'||command==='plugins.inventory'||command==='attachments.list'||command==='providers.usage'||command==='mcp.servers.list'||command==='skills.list')return [];
  if(command==='terminal.list')return [];
  if(command==='processes.summary')return {revision:1,sessions:[]};
  if(command==='chat.contextTelemetry')return {usedTokens:null,windowTokens:null,source:null,compacted:false,updatedAt:null};
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const {NewChatScreen}=await import('../src/renderer/components/NewChatScreen');
const {Composer}=await import('../src/renderer/components/Composer');
const {openNewChat,closeNewChat,getNewChatDraft}=await import('../src/renderer/newChatDraft');
const store=await import('../src/renderer/store');
const errors:unknown[]=[],root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const type=async(element:HTMLTextAreaElement,value:string)=>{let proto=Object.getPrototypeOf(element),descriptor;while(proto&&!(descriptor=Object.getOwnPropertyDescriptor(proto,'value')))proto=Object.getPrototypeOf(proto);descriptor!.set!.call(element,value);element.selectionStart=element.selectionEnd=value.length;element.dispatchEvent(new window.Event('input',{bubbles:true}));await delay(40);};
const sectionRows=(popover:string,title:string)=>{const rows:HTMLElement[]=[];let node=Array.from(document.querySelectorAll(`${popover} .composer-menu-section`)).find(header=>header.textContent===title)?.nextElementSibling;
  while(node&&!node.classList.contains('composer-menu-section')){rows.push(node as HTMLElement);node=node.nextElementSibling;}return rows;};
const label=(row:Element)=>row.querySelector('.composer-row-label')?.textContent;
const sections=(popover:string)=>Array.from(document.querySelectorAll(`${popover} .composer-menu-section`)).map(node=>node.textContent);
const waitFor=async(test:()=>boolean,ms=2000)=>{for(let end=Date.now()+ms;!test()&&Date.now()<end;)await delay(20);};
const NEW='[data-testid="new-chat-popover"]',CHAT='[data-testid="composer-popover"]';
const newField=()=>document.querySelector('[data-testid="new-chat"] textarea.composer-input') as HTMLTextAreaElement;
const chatField=()=>document.querySelector('[data-testid="composer-input"]') as HTMLTextAreaElement;
const chat=(id:string)=>store.getState().snapshot!.chats.find(entry=>entry.id===id)!;
await store.boot();

// Spec: MUS-SPEC-01-1372A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1372a)
await check('#1372 the New chat @ menu lists the user\'s agents and the folder\'s Claude Code agent types outside a Project',async()=>{
  openNewChat({folderId:'shop'});root.render(<NewChatScreen/>);await delay(60);
  await type(newField(),'@');
  await waitFor(()=>sectionRows(NEW,'Agents').length===2);
  assert.deepEqual(sectionRows(NEW,'Agents').map(label),['Mira','code-reviewer'],document.querySelector(NEW)?.textContent??'no menu');
  assert.equal(sectionRows(NEW,'Project agents').length,0,'no Project agents outside a Project');
  assert.ok(sections(NEW).indexOf('Agents')<sections(NEW).indexOf('Files'),sections(NEW).join(', '));
  await type(newField(),'@rev');
  await waitFor(()=>sectionRows(NEW,'Agents').length===1);
  assert.deepEqual(sectionRows(NEW,'Agents').map(label),['code-reviewer'],'the typed name filters the agents');
  sectionRows(NEW,'Agents')[0]!.click();await delay(40);
  assert.equal(getNewChatDraft().text,'@agent-code-reviewer ','a Claude Code agent type is asked for with @agent-<name>');
  assert.deepEqual(errors,[]);
});

// Spec: MUS-SPEC-01-1372B (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1372b)
await check('#1372 picking one of the user\'s agents in New chat outside a Project and sending starts that agent with the message',async()=>{
  await type(newField(),'@');
  await waitFor(()=>sectionRows(NEW,'Agents').length===2);
  sectionRows(NEW,'Agents')[0]!.click();await delay(40);
  assert.equal(getNewChatDraft().text,'@Mira ');
  await type(newField(),'@Mira check the shop checkout flow');
  const from=calls.length;
  (document.querySelector('[data-testid="new-chat"] .composer-send') as HTMLButtonElement).click();
  await waitFor(()=>calls.slice(from).some(call=>call.command==='chat.send'));
  const sent=calls.slice(from).filter(call=>call.command==='chat.send');
  assert.equal(sent.length,1);
  assert.equal(sent[0]!.input.id,'mira','the message goes to the agent\'s own chat');
  assert.equal(sent[0]!.input.text,'@Mira check the shop checkout flow');
  assert.equal(calls.slice(from).some(call=>call.command==='chat.create'||call.command==='project.team.message'),false,'no new chat and no team message');
  await waitFor(()=>store.getState().activeChatId==='mira');
  assert.equal(store.getState().activeChatId,'mira','the agent opens');
  assert.equal(getNewChatDraft().open,false);
  assert.deepEqual(errors,[]);
  root.render(<></>);await delay(20);
});

// Spec: MUS-SPEC-01-1372C (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1372c)
await check('#1372 a folder chat\'s @ menu lists the user\'s agents and the folder\'s Claude Code agent types, and a picked agent gets the message',async()=>{
  closeNewChat();await store.selectChat('folder-chat');
  root.render(<Composer chat={chat('folder-chat')}/>);await delay(80);
  await type(chatField(),'@');
  await waitFor(()=>sectionRows(CHAT,'Agents').length===2);
  assert.deepEqual(sectionRows(CHAT,'Agents').map(label),['Mira','code-reviewer'],document.querySelector(CHAT)?.textContent??'no menu');
  assert.equal(sectionRows(CHAT,'Project agents').length,0);
  sectionRows(CHAT,'Agents')[0]!.click();await delay(40);
  await type(chatField(),'@Mira summarise this chat');
  const from=calls.length;
  (document.querySelector('.composer-send') as HTMLButtonElement).click();
  await waitFor(()=>calls.slice(from).some(call=>call.command==='chat.send'));
  assert.deepEqual(calls.slice(from).filter(call=>call.command==='chat.send').map(call=>[call.input.id,call.input.text]),[['mira','@Mira summarise this chat']]);
  await waitFor(()=>store.getState().activeChatId==='mira');
  assert.equal(store.getState().activeChatId,'mira');
  assert.deepEqual(errors,[]);
  root.render(<></>);await delay(20);
});

// Spec: MUS-SPEC-01-1372D (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1372d)
await check('#1372 a Project chat\'s @ menu keeps its Project agents and also lists the user\'s agents and the folder\'s agent types',async()=>{
  await store.selectChat('project-chat');
  root.render(<Composer chat={chat('project-chat')}/>);await delay(80);
  await type(chatField(),'@');
  await waitFor(()=>sectionRows(CHAT,'Project agents').length===1&&sectionRows(CHAT,'Agents').length===2);
  assert.deepEqual(sectionRows(CHAT,'Project agents').map(label),['Lead']);
  assert.deepEqual(sectionRows(CHAT,'Agents').map(label),['Mira','planner']);
  const order=sections(CHAT);
  assert.ok(order.indexOf('Project agents')<order.indexOf('Agents'),order.join(', '));
  assert.deepEqual(errors,[]);
});

root.unmount();
assert.deepEqual(errors,[]);
process.exit(0);
