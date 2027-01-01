/** #920: the composer's Fast control. The runtime is a fake that answers `chat.fastStatus` and records `chat.setFast` and `chat.send`:
 *  no provider is contacted and nothing is spent. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput=null;
const saved=new Map<string,string>();
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,HTMLButtonElement:window.HTMLButtonElement,Element:window.Element,Node:window.Node,Event:window.Event,CustomEvent:window.CustomEvent,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value),removeItem:(key:string)=>saved.delete(key)}});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',visibility:'visible',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',lineHeight:'20px',paddingTop:'3px',paddingBottom:'3px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:600,height:30,left:0,top:0,right:600,bottom:30});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLElement.prototype.scrollIntoView=function(){};
window.HTMLTextAreaElement.prototype.setSelectionRange=function(start:number,end:number){this.selectionStart=start;this.selectionEnd=end;};
window.HTMLCanvasElement.prototype.getContext=()=>null;

Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:'Mozilla/5.0 Muster Electron/39.0.0',language:'en-US',platform:'MacIntel'}});
const FAST={tier:'priority',label:'Fast',speed:'1.5x',extraUsage:true};
const twoHoursAgo=new Date(Date.now()-2*3600_000).toISOString();
let chat:any={id:'one',title:'one',folderId:'folder',status:'completed',updatedAt:twoHoursAgo,pinned:false,archived:false,draft:'',model:'fast-model',mode:'agent',providerId:'codex-a'};
const listeners=new Set<(event:any)=>void>();
const snapshot=()=>JSON.parse(JSON.stringify({version:1,chats:[chat],folders:[{id:'folder',name:'Folder',path:'/fixture'}],projects:[],activeChatId:'one'}));
const emit=()=>{for(const fn of listeners)fn({type:'snapshot',snapshot:snapshot()});};
const calls:{command:string;input:any}[]=[];
const AVAILABLE={request:true,status:'available',reason:'Fast (1.5x speed) can use more of your credits than standard speed.'};
const NO_CREDITS={request:false,status:'insufficient',reason:'The account has no credits for Fast. This message uses standard speed.'};
let report:any={enabled:false,defaultOn:false,supported:true,tier:FAST,decision:AVAILABLE,credits:{kind:'balance',balance:'8'},accountType:'chatgpt',checkedAt:'2026-12-14T10:00:00Z'};
let settings:Record<string,unknown>={};
let refuseSetFast=false;
window.muster={subscribe(fn:any){listeners.add(fn);return()=>{listeners.delete(fn);};},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot();
  if(command==='chat.timeline')return {items:[],revision:0};
  if(command==='chat.send')return {runId:'run'};
  if(command==='chat.update'){chat={...chat,...input};return chat;}
  if(command==='chat.selectProvider'){chat={...chat,providerId:input.providerId,model:input.model};emit();return undefined;}
  if(command==='chat.fastStatus')return report;
  if(command==='chat.setFast'){if(refuseSetFast)throw new Error('The runtime is not reachable.');return undefined;}
  if(command==='chat.contextTelemetry')return {usedTokens:null,windowTokens:null,source:null,compacted:false,updatedAt:null};
  if(command==='providers.list')return [{id:'codex-a',name:'Codex A',available:true,bindingId:'acct-a',models:[{id:'fast-model',name:'Fast model',fast:FAST},{id:'plain-model',name:'Plain model'}]}];
  if(command==='plugins.list'||command==='plugins.inventory'||command==='skills.list'||command==='files.list')return [];
  if(command==='files.search')return {entries:[],truncated:false};
  if(command==='artifacts.sideChat.list')return {sideChats:[]};
  if(command==='computer.permissions')return {accessibility:'granted',screen:'granted'};
  if(command==='settings.get')return {values:settings};
  if(command==='settings.set'){settings={...settings,[input.key]:input.value};return {values:settings};}
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
const {Composer}=await import('../src/renderer/components/Composer');
const {PreferencesScreen}=await import('../src/renderer/components/PreferencesScreen');
const {useStoreSlice}=await import('../src/renderer/useStore');
function Screen(){useStoreSlice('snapshot','activeChatId');const active=store.activeChat();return active?<Composer chat={active}/>:null;}
const errors:unknown[]=[];const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
await store.boot();root.render(<Screen/>);await delay(400);
assert.deepEqual(errors,[]);
const until=async(ok:()=>unknown,what:string,ms=3000)=>{for(let t=0;t<ms&&!ok();t+=10)await delay(10);assert.ok(ok(),what);};
const $=(selector:string)=>document.querySelector(selector) as HTMLElement|null;
const field=()=>$('[data-testid="composer-input"]') as HTMLTextAreaElement;
const label=()=>$('[data-testid="composer-fast-label"]');
const count=(command:string)=>calls.filter(call=>call.command===command).length;
const setDraft=async(text:string)=>{store.setComposerDraft('one',text);await delay(40);};
const switchRow=()=>$('[data-testid="model-picker-fast"] [role="switch"]') as HTMLButtonElement|null;
const openPicker=async()=>{if(!$('[data-testid="model-picker-fast"]'))($('[data-testid="composer-model"]') as HTMLButtonElement).click();await until(()=>$('[data-testid="model-picker-fast"]'),'the picker shows the Fast row');};
const closePicker=async()=>{if($('[data-testid="model-picker-fast"]')||$('[aria-label="Select model"]'))($('[data-testid="composer-model"]') as HTMLButtonElement).click();await delay(40);};
const send=async(text:string)=>{await setDraft(text);const before=count('chat.send');($('[data-testid="composer-primary"]') as HTMLButtonElement).click();await until(()=>count('chat.send')===before+1,`${text} is sent`);await delay(60);return calls.filter(call=>call.command==='chat.send').at(-1)!.input;};

// Spec: MUS-SPEC-03-920Y (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920y)
await check('the picker offers Fast with the account credits, a choice shows on the model button and travels with the message, and a model without a faster tier shows none',async()=>{
  assert.equal(label(),null,'Fast is off until chosen');
  assert.equal(count('chat.fastStatus'),0,'nothing is read from the account while Fast is off and nothing asks about it');
  await openPicker();
  await until(()=>/Credits: 8 left/.test($('[data-testid="model-picker-fast-credits"]')?.textContent??''),'the credits show on their own line');
  assert.match($('[data-testid="model-picker-fast"]')!.textContent??'',/more credits than standard speed/,'the higher spend is said before the choice');
  assert.equal(switchRow()!.getAttribute('aria-checked'),'false');
  switchRow()!.click();
  await until(()=>calls.some(call=>call.command==='chat.setFast'&&call.input.fast===true&&call.input.id==='one'),'the choice goes to the runtime');
  await until(()=>label()?.textContent==='Fast','the model button says Fast');
  assert.equal(switchRow()!.getAttribute('aria-checked'),'true');
  assert.match($('.composer-status, [role="status"]')?.textContent??'',/Fast on · can use more credits/,'the composer says what turning it on means');
  await closePicker();
  const first=await send('use the faster tier');
  assert.equal(first.fast,true,'the message carries the chat’s choice');
  // The account runs out of credits: the label says it is paused and the picker says why, without turning the choice off.
  report={...report,decision:NO_CREDITS,credits:{kind:'none'}};
  await openPicker();
  await until(()=>label()?.textContent==='Fast paused','the button says Fast is paused');
  await until(()=>/no credits/.test($('[data-testid="model-picker-fast-fallback"]')?.textContent??''),'the picker explains the standard speed');
  assert.match($('[data-testid="model-picker-fast-credits"]')!.textContent??'',/none left/);
  assert.equal(switchRow()!.getAttribute('aria-checked'),'true','a paused Fast is still the person’s choice');
  switchRow()!.click();
  await until(()=>calls.some(call=>call.command==='chat.setFast'&&call.input.fast===false),'turning it off goes to the runtime');
  await until(()=>label()===null,'the label goes');
  await closePicker();
  const second=await send('standard again');
  assert.equal(second.fast,false,'an explicit off travels too, so the Settings default cannot turn it back on');
  // The status card keeps the credits on their own row, apart from the rate limits.
  const {ComposerInfoCard}=await import('../src/renderer/components/ComposerInfoCard');
  root.render(<ComposerInfoCard view="status" chat={chat} modelName="Fast model" accessLabel="Full access" plugins={[]} onClose={()=>{}}/>);
  await until(()=>/None left/.test($('[data-testid="status-credits"]')?.textContent??''),'the status card shows the credits');
  assert.deepEqual([...document.querySelectorAll('.composer-info-rows dt')].map(node=>node.textContent).filter(name=>name==='Credits'||name==='Rate limits'),['Credits','Rate limits'],'credits and rate limits are separate rows');
  root.render(<Screen/>);await delay(200);
  // A runtime that does not take the choice leaves the control where it was and says so.
  refuseSetFast=true;await openPicker();switchRow()!.click();
  await until(()=>/not reachable/.test($('[data-testid="model-picker-fast"] [role="alert"]')?.textContent??''),'a refused choice is explained');
  assert.equal(switchRow()!.getAttribute('aria-checked'),'false','and the control stays off');
  refuseSetFast=false;await closePicker();
  // A model that lists no faster tier: no row, no label, nothing read.
  const reads=count('chat.fastStatus');
  chat={...chat,model:'plain-model'};emit();await delay(120);
  await openPicker().catch(()=>undefined);
  assert.equal($('[data-testid="model-picker-fast"]'),null,'no Fast row for a model without a faster tier');
  assert.equal(label(),null);
  assert.equal(count('chat.fastStatus'),reads,'the account is not read for it');
  await closePicker();
  chat={...chat,model:'fast-model'};emit();await delay(60);
});

// Spec: MUS-SPEC-03-920Z (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920z)
await check('Settings › Conversations has Use Fast when available, off by default, and saves the default',async()=>{
  store.openAppSettings('general');
  root.render(<PreferencesScreen/>);
  const toggle=()=>$('[aria-label="Use Fast when available"]') as HTMLButtonElement|null;
  await until(()=>toggle(),'Settings shows the Fast default');
  assert.equal(toggle()!.getAttribute('aria-checked'),'false','off by default');
  const row=toggle()!.closest('.preference-row')!.textContent??'';
  assert.match(row,/more credits than standard speed/,'the higher spend is stated');
  assert.match(row,/credits cover it/,'the credit check is stated');
  toggle()!.click();
  await until(()=>calls.some(call=>call.command==='settings.set'&&call.input.key==='chats.fastByDefault'&&call.input.value===true),'the default is saved');
  assert.equal(toggle()!.getAttribute('aria-checked'),'true');
  root.render(<Screen/>);await delay(200);
  assert.equal(label(),null,'this chat chose standard speed itself, so the default does not change it');
  // The account has credits again, so the label settles on "Fast" and does not depend on when the status read lands.
  report={...report,decision:AVAILABLE,credits:{kind:'balance',balance:'8'}};
  saved.delete('muster.composer.fast.v1');(await import('../src/renderer/fastChoice')).resetFastMemory();
  root.render(<div/>);await delay(40);root.render(<Screen/>);
  await until(()=>label()?.textContent==='Fast','a chat with no choice of its own follows the new default');
});

// #1324: the error card's "Pick another model" opens this chat's model picker, and only this chat's.
// Spec: MUS-SPEC-03-1324E (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1324e)
await check('asking the composer to open its model picker opens it for that chat only',async()=>{
  const {openComposerModelPicker}=await import('../src/renderer/composerContext');
  await closePicker();
  assert.equal(openComposerModelPicker('another-chat'),false,'no composer takes another chat’s request');
  await delay(40);assert.equal($('[aria-label="Select model"]'),null);
  assert.equal(openComposerModelPicker('one'),true,'this chat’s composer takes it');
  await until(()=>$('[aria-label="Select model"]'),'the model picker opens');
  assert.ok($('[aria-label="Select model"]')!.textContent?.includes('Plain model'),'it lists the models to pick from');
  await closePicker();
});
assert.deepEqual(errors,[]);
process.exit(0);
