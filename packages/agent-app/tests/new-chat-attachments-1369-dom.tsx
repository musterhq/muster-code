// #1369 (DOM): a file sent from New chat leaves the new chat's composer once the send is accepted, even though that
// composer mounts (and restores still-staged files) before the send lands. A send that fails keeps the file.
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

// A small runtime: staged files per chat, marked sent only when chat.send is accepted (as recordSend does), and a
// send that answers after a delay, so the new chat's composer mounts and lists its staged files first.
const chats:any[]=[{id:'other',title:'Elsewhere',folderId:'loose',draft:'',pinned:false,archived:false,status:'completed',updatedAt:'',mode:'agent',permissionMode:'workspace',providerId:'fixture',model:'m'}];
const snapshot=()=>({chats,folders:[{id:'folder',name:'proj',path:'/proj'},{id:'loose',name:'loose',path:'/loose'}],projects:[],version:1,activeChatId:'other'});
const calls:{command:string;input:any}[]=[],listeners=new Set<(event:any)=>void>();
const staged=new Map<string,any>();let stagedCount=0,created=0,failNextSend=false;
(window as any).muster={subscribe(listener:any){listeners.add(listener);return()=>listeners.delete(listener);},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot();
  if(command==='chat.timeline')return {items:[],revision:1};
  if(command==='providers.list')return [{id:'fixture',name:'Fixture route',available:true,models:[{id:'m',name:'Model M'}]}];
  if(command==='chat.create'){const chat={...chats[0],id:`created-${++created}`,title:'New chat',folderId:input.folderId};chats.push(chat);for(const listener of listeners)listener({type:'snapshot',snapshot:snapshot()});return chat;}
  if(command==='chat.defaults')return {providerId:'fixture',model:'m'};
  if(command==='attachments.stage'){const ref={id:`att-${++stagedCount}`,chatId:input.chatId,name:input.name,mime:input.mime,size:4,kind:input.mime.startsWith('image/')?'image':'file',state:'staged'};staged.set(ref.id,ref);return ref;}
  if(command==='attachments.list')return [...staged.values()].filter(ref=>ref.chatId===input.chatId&&ref.state==='staged');
  if(command==='attachments.preview')return {dataUrl:'data:image/png;base64,AAAA'};
  if(command==='chat.send'){
    await delay(150);
    if(failNextSend){failNextSend=false;throw new Error('The provider refused this message.');}
    for(const id of input.attachmentIds??[])staged.get(id).state='sent';
    return {runId:'run'};
  }
  if(command==='plugins.list'||command==='plugins.inventory'||command==='providers.usage'||command==='mcp.servers.list'||command==='terminal.list'||command==='files.list')return [];
  if(command==='processes.summary')return {revision:1,sessions:[]};
  if(command==='processes.list')return {chatId:input.chatId,sessions:[]};
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const {NewChatScreen}=await import('../src/renderer/components/NewChatScreen');
const {Composer}=await import('../src/renderer/components/Composer');
const {useStore}=await import('../src/renderer/useStore');
const drafts=await import('../src/renderer/newChatDraft');
const store=await import('../src/renderer/store');
// The app's shape: the New chat draft while it is open, otherwise the active chat's composer (keyed by chat, as ChatView does).
function Shell(){const state=useStore(),draft=drafts.useNewChatDraft();const chat=state.snapshot?.chats.find(item=>item.id===state.activeChatId);
  return draft.open?<NewChatScreen/>:chat?<Composer key={`composer:${chat.id}`} chat={chat}/>:null;}
const errors:unknown[]=[],root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const field=()=>document.querySelector('[data-testid="new-chat"] textarea.composer-input') as HTMLTextAreaElement;
const type=async(element:HTMLTextAreaElement,value:string)=>{let proto=Object.getPrototypeOf(element),descriptor;while(proto&&!(descriptor=Object.getOwnPropertyDescriptor(proto,'value')))proto=Object.getPrototypeOf(proto);descriptor!.set!.call(element,value);element.selectionStart=element.selectionEnd=value.length;element.dispatchEvent(new window.Event('input',{bubbles:true}));await delay(40);};
const attach=async(name:string)=>{const input=document.querySelector('[data-testid="new-chat"] input[type="file"]') as HTMLInputElement;assert.ok(input,'the draft has its file input');
  Object.defineProperty(input,'files',{configurable:true,value:[new File(['png!'],name,{type:'image/png',lastModified:1})]});input.dispatchEvent(new window.Event('change',{bubbles:true}));await delay(40);};
const tileNames=()=>Array.from(document.querySelectorAll('[data-testid="attachment-tile"]')).map(tile=>tile.getAttribute('title')??'');
const waitFor=async(test:()=>boolean,ms=2000)=>{for(let end=Date.now()+ms;!test()&&Date.now()<end;)await delay(20);};
const sendFromNewChat=async(text:string,file:string)=>{
  drafts.openNewChat({folderId:'folder'});await delay(80);
  await attach(file);
  assert.equal(tileNames().filter(name=>name.includes(file)).length,1,`the draft shows ${file} before sending`);
  await type(field(),text);
  (document.querySelector('[data-testid="new-chat"] .composer-send') as HTMLButtonElement).click();
  await waitFor(()=>!drafts.getNewChatDraft().open&&Boolean(document.querySelector('textarea')));
  const id=store.getState().activeChatId!;
  await waitFor(()=>calls.some(call=>call.command==='attachments.list'&&call.input.chatId===id),1000);
  return id;
};
await store.boot();
root.render(<Shell/>);await delay(60);
assert.deepEqual(errors,[]);

// Spec: MUS-SPEC-01-1369A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1369a)
await check('an image sent from New chat is gone from the new chat composer once the send is accepted',async()=>{
  const id=await sendFromNewChat('look at this','shot.png');
  await waitFor(()=>calls.some(call=>call.command==='chat.send'&&call.input.id===id));
  const sent=calls.find(call=>call.command==='chat.send'&&call.input.id===id)!;
  assert.deepEqual(sent.input.attachmentIds,['att-1'],'the send carries the staged image');
  await delay(400);
  assert.equal(staged.get('att-1').state,'sent','the runtime accepted it');
  assert.deepEqual(tileNames(),[],`the new chat's composer is empty after the send; it shows: ${tileNames().join(', ')}`);
});

// Spec: MUS-SPEC-01-1369B (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1369b)
await check('an image from a New chat send that fails stays in the new chat composer',async()=>{
  failNextSend=true;
  const id=await sendFromNewChat('try this','retry.png');
  await delay(400);
  const ref=[...staged.values()].find(item=>item.chatId===id)!;
  assert.equal(ref.state,'staged','the runtime still holds the file as staged');
  assert.equal(tileNames().filter(name=>name.includes('retry.png')).length,1,`the failed send keeps the image; tiles: ${tileNames().join(', ')}`);
});

root.unmount();
assert.deepEqual(errors.map(String),[]);
process.exit(0);
