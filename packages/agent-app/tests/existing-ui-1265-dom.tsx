/** #1265 in the DOM, with the platform pinned to Linux and the clock to India (UTC+5:30): a `/word` mid-sentence
 *  stays text, shortcut labels name Ctrl and Alt, and the project Discussion reads like the chat view (local clock,
 *  rendered Markdown). Run with npm run test:renderer (suite existing-ui-1265-dom). */
process.env.TZ='Asia/Kolkata';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
Object.defineProperty(globalThis,'navigator',{value:{platform:'Linux x86_64',userAgent:'Mozilla/5.0 (X11; Linux x86_64)',language:'en-US',languages:['en-US'],clipboard:{writeText:async()=>{}}},configurable:true});
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
(globalThis as any).require=require;
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
window.document.oninput=null;window.getSelection=()=>({anchorNode:null,anchorOffset:0,focusNode:null,focusOffset:0,rangeCount:0});
let focused:any=window.document.body;
Object.defineProperty(window.document,'activeElement',{get:()=>focused});
(window.document as any).hasFocus=()=>true;
window.HTMLElement.prototype.focus=function(){focused=this;this.dispatchEvent(new window.Event('focusin',{bubbles:true}));};
window.HTMLElement.prototype.blur=function(){focused=window.document.body;};
window.HTMLElement.prototype.getBoundingClientRect=()=>({height:200,width:600,top:0,left:0,right:600,bottom:200,x:0,y:0});
window.HTMLElement.prototype.getClientRects=function(){return this.closest('[hidden]')?[]:[this.getBoundingClientRect()];};
window.HTMLElement.prototype.scrollIntoView=function(){};
window.HTMLTextAreaElement.prototype.setSelectionRange=function(start:number,end:number){this.selectionStart=start;this.selectionEnd=end;};
(window.HTMLInputElement.prototype as any).setSelectionRange=function(){};
Object.defineProperty(window.HTMLElement.prototype,'scrollHeight',{get:()=>40});
Object.defineProperty(window.HTMLElement.prototype,'clientWidth',{get:()=>600});
const style={minHeight:'26px',maxHeight:'200px',borderTopWidth:'0px',borderBottomWidth:'0px',lineHeight:'20px',paddingTop:'3px',paddingBottom:'3px',getPropertyValue:()=>'',display:'block',visibility:'visible',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',animationName:'none',animationDuration:'0s',transitionDuration:'0s',transitionDelay:'0s',transitionProperty:'none',direction:'ltr'};
window.getComputedStyle=()=>style;window.innerWidth=1200;window.innerHeight=800;
const memory=new Map<string,string>();
const localStorage={getItem:(key:string)=>memory.has(key)?memory.get(key)!:null,setItem:(key:string,value:string)=>{memory.set(key,String(value));},removeItem:(key:string)=>{memory.delete(key);}};
Object.assign(window,{localStorage,setTimeout,clearTimeout});
Object.assign(globalThis,{window,document:window.document,Node:window.Node,HTMLElement:window.HTMLElement,HTMLButtonElement:window.HTMLButtonElement,HTMLTextAreaElement:window.HTMLTextAreaElement,Element:window.Element,ShadowRoot:window.ShadowRoot,KeyboardEvent:window.KeyboardEvent??window.Event,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},IntersectionObserver:class{observe(){}disconnect(){}unobserve(){}},localStorage,CustomEvent:window.CustomEvent,requestAnimationFrame:(callback:any)=>setTimeout(callback,0),cancelAnimationFrame:clearTimeout,getComputedStyle:()=>style});

const ASKED='2026-12-31T20:43:14.735Z',ANSWERED='2026-12-31T20:45:02.234Z';
let chat:any={id:'chat',title:'Migration',folderId:'folder',draft:'',pinned:false,archived:false,status:'completed',updatedAt:'',mode:'agent',permissionMode:'workspace',providerId:'local',model:'m'};
const discussion:any={id:'disc',title:'Summarize open items',folderId:'folder',projectId:'proj',draft:'',pinned:false,archived:false,status:'completed',updatedAt:ANSWERED,mode:'agent',permissionMode:'workspace',providerId:'local',model:'m'};
const reply='## Beta open items\n\n**Gaps**\n- No automated tests\n- `npm test` finds no tests';
const calls:{command:string;input:any}[]=[],listeners=new Set<(event:any)=>void>();
const snapshot=()=>({chats:[chat,discussion],folders:[{id:'folder',name:'taskboard',path:'/work/taskboard'}],projects:[{id:'proj',name:'Taskboard',goal:'',folderIds:['folder']}],version:1,activeChatId:'chat'});
const emit=()=>{for(const listener of listeners)listener({type:'snapshot',snapshot:snapshot()});};
(window as any).muster={subscribe(listener:any){listeners.add(listener);return()=>listeners.delete(listener);},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot();
  if(command==='chat.timeline')return input.id==='disc'
    ?{items:[{id:'u1',chatId:'disc',kind:'user',text:'Summarize the open items',status:'completed',createdAt:ASKED},{id:'a1',chatId:'disc',kind:'assistant',text:reply,status:'completed',createdAt:ANSWERED}],revision:1}
    :{items:[],revision:1};
  if(command==='providers.list')return [{id:'local',name:'Local',available:true,models:[{id:'m',name:'Model M'}]}];
  if(command==='plugins.list'||command==='plugins.inventory'||command==='attachments.list'||command==='providers.usage'||command==='mcp.servers.list')return [];
  if(command==='chat.search')return input.query.includes('migration')?[{chatId:'chat',snippet:'Taskboard migration plan This is a synthetic reply',itemId:'i1',ranges:[[10,19]],matches:1}]:[];
  if(command==='search.workspace')return {query:input.query,scope:'all',rows:[],counts:{tasks:0,agents:0,projects:0,documents:0,comments:0,outputs:0,decisions:0},identifier:null,truncated:false};
  if(command==='files.quickOpen')return {results:[]};
  if(command==='git.info')return {branch:'main',detached:false,fetchedAt:null,hasRemote:false,worktree:null};
  if(command==='processes.list')return {chatId:input.chatId,sessions:[]};
  if(command==='chat.create'){const created={...chat,id:'created',title:'',draft:'',folderId:input.folderId};return created;}
  if(command==='chat.send')return {runId:'run'};
  if(command==='chat.steer')return {steered:true};
  return undefined;
}};
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=false;
const React=await import('react'),{createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
const draft=await import('../src/renderer/newChatDraft');
const {useStore}=await import('../src/renderer/useStore');
const {Composer}=await import('../src/renderer/components/Composer');
const {NewChatScreen}=await import('../src/renderer/components/NewChatScreen');
const {ProjectDiscussion}=await import('../src/renderer/components/ProjectDiscussion');
const {MessageMeta}=await import('../src/renderer/components/MessageMeta');
const spotlight=await import('../src/renderer/components/SpotlightSearch');
const errors:unknown[]=[],root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
let generation=0,view:'composer'|'newchat'|'discussion'|'search'='composer';
function Harness(){const state=useStore();if(!state.snapshot)return null;
  if(view==='newchat')return <NewChatScreen/>;
  if(view==='discussion')return <div><ProjectDiscussion projectId="proj" archived={false} chats={state.snapshot.chats}/><div className="chat-view-meta"><MessageMeta text="x" createdAt={ASKED}/></div></div>;
  if(view==='search')return <spotlight.SpotlightSearchHost/>;
  return <Composer key={generation} chat={state.snapshot.chats.find(c=>c.id==='chat')!}/>;}
const render=async()=>{root.render(<Harness/>);await delay(60);};
const byTest=(id:string)=>document.querySelector(`[data-testid="${id}"]`) as HTMLElement|null;
const key=async(element:Element,value:string,extra:Record<string,unknown>={})=>{const event=new window.Event('keydown',{bubbles:true,cancelable:true});Object.assign(event,{key:value,...extra});element.dispatchEvent(event);await delay(40);return event;};
const type=async(element:any,value:string)=>{let proto=Object.getPrototypeOf(element),descriptor;while(proto&&!(descriptor=Object.getOwnPropertyDescriptor(proto,'value')))proto=Object.getPrototypeOf(proto);descriptor!.set!.call(element,value);element.selectionStart=element.selectionEnd=value.length;element.dispatchEvent(new window.Event('input',{bubbles:true}));await delay(40);};
const rowLabels=()=>Array.from(document.querySelectorAll('[data-testid="composer-row"] .composer-row-label')).map(node=>node.textContent);
const waitFor=async(test:()=>unknown,label:string)=>{for(let end=Date.now()+3000;!test();){if(Date.now()>end)throw new Error(`timed out: ${label}`);await delay(20);}};
await store.boot();await store.selectChat('chat');await render();

// Spec: MUS-SPEC-01-1265A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1265a)
await check('a /word typed mid-sentence that is not a command name stays text and Enter sends it',async()=>{
  // In a chat: "/long" only reaches /goal through its keywords, which mid-sentence no longer counts.
  store.setComposerDraft('chat','Write the migration plan /long');generation++;await render();
  assert.ok(!rowLabels().includes('/goal'),`rows: ${JSON.stringify(rowLabels())}`);
  await key(byTest('composer-input')!,'Enter');await delay(40);
  assert.equal(calls.filter(call=>call.command==='chat.send').at(-1)?.input.text,'Write the migration plan /long','Enter sends the message as typed');
  assert.ok(!byTest('goal-editor'),'the goal editor stays closed');
  // A command name still works mid-sentence, and at the start of the input the keywords still find /goal.
  store.setComposerDraft('chat','Finish the docs /go');generation++;await render();
  assert.equal(rowLabels()[0],'/goal');
  store.setComposerDraft('chat','/long');generation++;await render();
  assert.equal(rowLabels()[0],'/goal','a leading / still searches command keywords');
  store.setComposerDraft('chat','');generation++;await render();
  // In a new chat the same text starts the chat instead of opening the goal box.
  view='newchat';draft.openNewChat({folderId:'folder'});await render();
  const field=document.querySelector('[data-testid="new-chat"] textarea') as HTMLTextAreaElement;
  await type(field,'Write the migration plan /long');
  assert.ok(!Array.from(document.querySelectorAll('[data-testid="new-chat-popover"] [role=option]')).some(row=>/\/goal/.test(row.textContent??'')),'no /goal row');
  const before=calls.length;
  await key(field,'Enter');
  await waitFor(()=>calls.slice(before).some(call=>call.command==='chat.send'),'new chat send');
  assert.ok(calls.slice(before).some(call=>call.command==='chat.create'),'a new chat is created');
  assert.equal(calls.filter(call=>call.command==='chat.send').at(-1)!.input.text,'Write the migration plan /long');
  assert.ok(!document.querySelector('.new-chat-goal-popover'),'the goal box stays closed');
});

// Spec: MUS-SPEC-01-1265C (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1265c)
await check('on Linux the send button names Ctrl+Enter, never the Mac key',async()=>{
  view='composer';draft.closeNewChat?.();chat={...chat,status:'running'};emit();await render();
  store.setComposerDraft('chat','also list the owners');await delay(40);
  const label=byTest('composer-primary')!.getAttribute('aria-label')!;
  assert.equal(label,'Steer (Enter) · Queue Ctrl+Enter');
  assert.doesNotMatch(label,/[⌘⌥]/);
  chat={...chat,status:'completed'};emit();await delay(40);
  store.setComposerDraft('chat','');await delay(30);
});

// Spec: MUS-SPEC-07-1265A (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1265a)
await check('on Linux the search result shortcut reads Ctrl+1',async()=>{
  view='search';await render();
  spotlight.openSpotlightSearch();await delay(40);
  const input=document.querySelector<HTMLInputElement>('.spotlight-panel input')!;
  await type(input,'migration');await delay(320);
  await waitFor(()=>document.querySelector('.spotlight-shortcut'),'a chat row with its shortcut');
  const keys=[...document.querySelectorAll('.spotlight-row .spotlight-shortcut')].map(node=>node.textContent);
  assert.equal(keys[0],'Ctrl+1');
  assert.ok(keys.every(text=>!/[⌘⌥⇧]/.test(text??'')),`keys: ${JSON.stringify(keys)}`);
  spotlight.closeSpotlightSearch?.();await delay(30);
});

view='discussion';await render();
await waitFor(()=>document.querySelectorAll('.pd-item').length>=2,'the discussion transcript');
// Spec: MUS-SPEC-12-1265A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1265a)
await check('the project Discussion shows message times in the same local clock as the chat view',async()=>{
  const chatClock=document.querySelector('.chat-view-meta time')!.textContent;
  assert.equal(chatClock,'02:13','the chat view clock in India time');
  const times=[...document.querySelectorAll('.pd-item time')].map(node=>node.textContent);
  assert.deepEqual(times,['02:13','02:15'],'not the UTC 20:43 and 20:45');
  assert.equal(document.querySelector('.pd-item time')!.getAttribute('title'),document.querySelector('.chat-view-meta time')!.getAttribute('title'),'the same full date on hover');
});

// Spec: MUS-SPEC-12-1265B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1265b)
await check('the project Discussion renders an agent reply as Markdown, like the chat view',async()=>{
  const bubble=document.querySelector('.pd-item.is-assistant .gb-text')!;
  assert.ok(bubble.querySelector('.md-body'),'the chat view renderer');
  assert.equal(bubble.querySelector('h2')?.textContent,'Beta open items');
  assert.equal(bubble.querySelector('strong')?.textContent,'Gaps');
  assert.equal(bubble.querySelectorAll('li').length,2);
  assert.ok(bubble.querySelector('code'),'inline code');
  assert.doesNotMatch(bubble.textContent??'',/\*\*|^##|`/m,'no raw Markdown marks');
  assert.equal(document.querySelector('.pd-item.is-user .gb-text')?.textContent,'Summarize the open items','your own message stays plain text');
});
assert.deepEqual(errors,[]);
root.unmount();
console.log('existing-ui-1265-dom: ok');
process.exit(0);
