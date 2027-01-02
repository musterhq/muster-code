// #1357 (DOM): the real New chat draft opens on the model and effort last picked, sends the first message with them, and
// goes back to Settings › General's default once that default changes. A folder default still wins in its folder.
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
window.HTMLElement.prototype.scrollIntoView=function(){};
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

// Settings › General default: plain Advisor, no effort (the report in #1357).
let settingsDefault:any={providerId:'hybrow',model:'advisor'},folderDefault:any=null,created=0;
const chats:any[]=[{id:'other',title:'Elsewhere',folderId:'loose',draft:'',pinned:false,archived:false,status:'completed',updatedAt:'',mode:'agent',permissionMode:'workspace',providerId:'hybrow',model:'advisor'}];
const snapshot=()=>({chats,folders:[{id:'folder',name:'proj',path:'/proj'},{id:'loose',name:'loose',path:'/loose'}],projects:[],version:1,activeChatId:'other'});
const calls:{command:string;input:any}[]=[],listeners=new Set<(event:any)=>void>();
const emit=(event:any)=>{for(const listener of listeners)listener(event);};
(window as any).muster={subscribe(listener:any){listeners.add(listener);return()=>listeners.delete(listener);},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot();
  if(command==='settings.get')return {values:{'general.defaultModel':settingsDefault}};
  if(command==='chat.timeline')return {items:[],revision:1};
  if(command==='providers.list')return [{id:'hybrow',name:'Hybrow',available:true,identityMasked:'',models:[{id:'advisor',name:'Advisor'},{id:'fable',name:'Fable',efforts:['low','medium','high'],defaultEffort:'medium'}]}];
  if(command==='chat.defaults'){
    if(folderDefault&&input.folderId==='folder')return {...folderDefault,source:'folder'};
    return {providerId:settingsDefault.providerId,model:settingsDefault.model,...(settingsDefault.effort?{effort:settingsDefault.effort}:{}),source:'user'};
  }
  // The runtime creates a new chat on chat.defaults' model, never on the renderer's last pick.
  if(command==='chat.create'){const chat={...chats[0],id:`created-${++created}`,title:'New chat',folderId:input.folderId,providerId:settingsDefault.providerId,model:settingsDefault.model};chats.push(chat);emit({type:'snapshot',snapshot:snapshot()});return chat;}
  if(command==='chat.selectProvider'){const chat=chats.find(item=>item.id===input.id);Object.assign(chat,{providerId:input.providerId,model:input.model});emit({type:'snapshot',snapshot:snapshot()});return chat;}
  if(command==='chat.send')return {runId:'run'};
  if(command==='plugins.list'||command==='plugins.inventory'||command==='attachments.list'||command==='providers.usage'||command==='mcp.servers.list'||command==='files.list'||command==='terminal.list')return [];
  if(command==='processes.summary')return {revision:1,sessions:[]};
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const {NewChatScreen}=await import('../src/renderer/components/NewChatScreen');
const {openNewChat}=await import('../src/renderer/newChatDraft');
const store=await import('../src/renderer/store');
const errors:unknown[]=[],root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const waitFor=async(test:()=>boolean,label:string,ms=2000)=>{for(let end=Date.now()+ms;!test()&&Date.now()<end;)await delay(20);assert.ok(test(),label);};
const chip=()=>document.querySelector('[data-testid="new-chat"] .composer-model')?.textContent;
const effortChip=()=>document.querySelector('[data-testid="new-chat"] .composer-effort-label')?.textContent??'';
const field=()=>document.querySelector('[data-testid="new-chat"] textarea.composer-input') as HTMLTextAreaElement;
const type=async(value:string)=>{const element=field();let proto=Object.getPrototypeOf(element),descriptor;while(proto&&!(descriptor=Object.getOwnPropertyDescriptor(proto,'value')))proto=Object.getPrototypeOf(proto);descriptor!.set!.call(element,value);element.selectionStart=element.selectionEnd=value.length;element.dispatchEvent(new window.Event('input',{bubbles:true}));await delay(40);};
const send=async(text:string)=>{const before=calls.filter(call=>call.command==='chat.send').length;await type(text);(document.querySelector('[data-testid="new-chat"] .composer-send') as HTMLButtonElement).click();
  await waitFor(()=>calls.filter(call=>call.command==='chat.send').length>before,`"${text}" was sent`);return calls.filter(call=>call.command==='chat.send').at(-1)!.input;};
const modelOf=(chatId:string)=>chats.find(chat=>chat.id===chatId)?.model;
const openDraft=async()=>{openNewChat({folderId:'folder'});root.render(<NewChatScreen key={Math.random()}/>);await delay(80);};
await store.boot();await delay(40);

// Spec: MUS-SPEC-01-1357A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1357a)
await check('a new chat opens on the model and effort last picked, until the Settings default changes',async()=>{
  await openDraft();
  await waitFor(()=>chip()==='Advisor','before any pick the draft shows the Settings default');
  // Pick Fable · High in the draft and start a chat with it.
  (document.querySelector('[data-testid="new-chat"] .composer-model-button') as HTMLButtonElement).click();await delay(40);
  (document.querySelector('[role="option"][data-model="fable"]') as HTMLButtonElement).click();await delay(40);
  (Array.from(document.querySelectorAll<HTMLButtonElement>('.model-picker-levels [role="radio"]')).find(button=>button.querySelector('.model-picker-level-text > span')?.textContent==='High')!).click();await delay(40);
  let sent=await send('first chat');
  assert.equal(modelOf(sent.id),'fable');assert.equal(sent.effort,'high');
  // The next New chat opens on that pick with nothing chosen, and its first message runs on it.
  await openDraft();
  await waitFor(()=>chip()==='Fable','the next draft opens on the last pick');
  assert.equal(effortChip(),'High','with its effort');
  sent=await send('second chat');
  assert.notEqual(sent.id,'created-1','a new chat');
  assert.equal(modelOf(sent.id),'fable','created on the default, then put on the last pick');
  assert.equal(sent.effort,'high','and the first message carries the picked effort');
  assert.ok(calls.some(call=>call.command==='chat.selectProvider'&&call.input.id===sent.id&&call.input.model==='fable'));
  // A new Settings default is a new choice: it applies until the next pick.
  settingsDefault={providerId:'hybrow',model:'advisor',effort:'low'};
  emit({type:'settingsChanged',values:{...store.getState().settings,'general.defaultModel':settingsDefault}});emit({type:'chatDefaultsChanged'});
  await openDraft();
  await waitFor(()=>chip()==='Advisor','changing the Settings default brings it back');
  assert.deepEqual(errors.map(String),[]);
});

// Spec: MUS-SPEC-01-1357B (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1357b)
await check('a folder default still wins over the last pick in its folder',async()=>{
  (document.querySelector('[data-testid="new-chat"] .composer-model-button') as HTMLButtonElement).click();await delay(40);
  (document.querySelector('[role="option"][data-model="fable"]') as HTMLButtonElement).click();await delay(40);
  await send('third chat');
  folderDefault={providerId:'hybrow',model:'advisor'};emit({type:'chatDefaultsChanged'});
  await openDraft();
  await waitFor(()=>chip()==='Advisor','the folder default, not the last pick');
  folderDefault=null;emit({type:'chatDefaultsChanged'});
  await waitFor(()=>chip()==='Fable','without it, the last pick again');
  assert.deepEqual(errors.map(String),[]);
});
root.unmount();
process.exit(0);
