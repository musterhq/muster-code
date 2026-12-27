/** #911 step 3: a browser tab opens in the copied Chrome profile that holds a sign-in for its page, and never overrides a store the person chose. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import type {BrowserEvent,BrowserState} from '../src/shared/browser-protocol';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body></body></html>');
const storage=new Map<string,string>();
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:(callback:any)=>setTimeout(callback,0),cancelAnimationFrame:clearTimeout,
  localStorage:{getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>{storage.set(key,String(value));},removeItem:(key:string)=>{storage.delete(key);}},
  CustomEvent:window.CustomEvent});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s'});
Object.assign(globalThis,{getComputedStyle:styles});(window as any).getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:400,y:80,width:500,height:600,top:80,left:400,right:900,bottom:680});
// React falls back to Internet Explorer's property-change watching where the DOM has no input event; linkedom is such a DOM.
Object.assign(window.HTMLElement.prototype,{attachEvent(){},detachEvent(){}});
window.HTMLElement.prototype.getClientRects=function(){return this.closest('[hidden]')?[]:[this.getBoundingClientRect()];};

// Everything here is synthetic: a fake main process that knows two copied Chrome profiles. No real Chrome profile, cookie or site is touched.
const calls:{command:string;input:any}[]=[],listeners=new Set<(event:BrowserEvent)=>void>();
const states=new Map<string,BrowserState>();
/** The copied stores' sign-ins, by host. The first answer main gives for a host. */
const SIGNED_IN:Record<string,string>={'acme.atlassian.net':'chrome-profile-1','mail.google.com':'chrome-default'};
let routingDown=false;
const chat={id:'chat',title:'Browser work',folderId:'repo',pinned:false,archived:false,draft:'',status:'completed',updatedAt:'',model:'test',mode:'agent'};
const snapshot={chats:[chat],folders:[{id:'repo',name:'muster-fixture-repo',path:'/repo'}],projects:[],version:1,activeChatId:'chat'};
const DEFAULT='folder-repo';
const emit=(owner:string,patch:Partial<BrowserState>)=>{const prior=states.get(owner)!,state={...prior,...patch,revision:prior.revision+1};states.set(owner,state);for(const listener of listeners)listener({type:'browserState',state});};
(window as any).muster={subscribe(listener:any){listeners.add(listener);return()=>listeners.delete(listener);},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='browser.open'){const state:BrowserState={owner:input.owner,profileId:input.profileId,revision:(states.get(input.owner)?.revision??0)+1,url:input.url,title:'',loading:false,canGoBack:false,canGoForward:false,visible:false,viewport:'fill',consoleCount:0,consoleErrors:0};states.set(input.owner,state);return state;}
  if(command==='browser.status')return states.get(input.owner);
  if(command==='browser.release'){states.delete(input.owner);return undefined;}
  if(command==='browser.navigate'){emit(input.owner,{url:input.url});return states.get(input.owner);}
  if(command==='app.snapshot')return snapshot;
  if(command==='browser.profiles')return [{id:DEFAULT,label:'muster-fixture-repo',tabs:0}];
  if(command==='browser.signins')return {available:true,profiles:[
    {id:'chrome-default',dir:'Default',name:'Personal',imported:{at:1,sites:3,cookies:9}},
    {id:'chrome-profile-1',dir:'Profile 1',name:'Work',imported:{at:1,sites:2,cookies:6}},
    {id:'chrome-profile-2',dir:'Profile 2',name:'Not copied yet'}]};
  if(command==='browser.routeSignin'){
    if(routingDown)throw new Error('main did not answer');
    const host=new URL(input.url).hostname;
    if(input.used)SIGNED_IN[host]=input.used;
    return {profileId:SIGNED_IN[host]??null};
  }
}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const {act}=await import('react');
const {BrowserTab}=await import('../src/renderer/components/BrowserTab');
const store=await import('../src/renderer/store');
await store.boot();await delay(20);
const errors:unknown[]=[];

const until=async(done:()=>boolean,what:string,ms=4000)=>{for(let end=Date.now()+ms;Date.now()<end&&!errors.length;){if(done())return;await delay(20);}assert.ok(done(),what);};
const opens=(owner:string)=>calls.filter(call=>call.command==='browser.open'&&call.input.owner===owner).map(call=>[call.input.profileId,call.input.url]);
const routed=()=>calls.filter(call=>call.command==='browser.routeSignin').map(call=>call.input);
const mounted:{root:ReturnType<typeof createRoot>;host:HTMLElement}[]=[];
async function mount(owner:string,initialUrl:string){
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host,{onUncaughtError:error=>errors.push(error)});mounted.push({root,host});
  root.render(<BrowserTab owner={owner} profileId="personal" initialUrl={initialUrl}/>);
  await until(()=>opens(owner).length>0,`${owner} opened`);
  await until(()=>!(document.querySelector('[aria-label="Website address"]') as HTMLInputElement|null)?.disabled,`${owner} ready`);
  await delay(40);
}
async function unmountAll(){for(const item of mounted.splice(0)){item.root.unmount();item.host.remove();}await delay(20);}
const profileButton=()=>document.querySelector('[aria-label^="Browser profile"]') as HTMLElement|null;
const setValue=(el:Element,value:string)=>{let proto=Object.getPrototypeOf(el),descriptor:PropertyDescriptor|undefined;while(proto&&!(descriptor=Object.getOwnPropertyDescriptor(proto,'value')))proto=Object.getPrototypeOf(proto);descriptor!.set!.call(el,value);el.dispatchEvent(new window.Event('input',{bubbles:true}));};
async function typeAddress(value:string){
  await until(()=>!(document.querySelector('[aria-label="Website address"]') as HTMLInputElement|null)?.disabled,'the address bar is ready');
  const input=document.querySelector('[aria-label="Website address"]');assert.ok(input,'the address bar');
  // linkedom reports no default type for an input, and React only wires onChange for a text input it can identify; a browser's default is text.
  // It also has no native input event, so React watches key events instead: a keyup after the value changes is what reports it.
  if(!input.getAttribute('type'))input.setAttribute('type','text');
  await act(async()=>{input.dispatchEvent(new window.Event('focusin',{bubbles:true}));setValue(input,value);input.dispatchEvent(new window.Event('keyup',{bubbles:true}));await delay(20);});
  await act(async()=>{document.querySelector('form.browser-address-form')!.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await delay(60);});
}
const remembered=(owner:string)=>{try{return JSON.parse(storage.get('muster.browserProfiles')??'{}')[owner];}catch{return undefined;}};

// Spec: MUS-SPEC-09-911K (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911k)
await check('a tab opens in the Chrome profile that holds a sign-in for its page, and in its usual store when none does',async()=>{
  await mount('browser:k1','https://acme.atlassian.net/browse/A-1');
  assert.deepEqual(opens('browser:k1'),[['chrome-profile-1','https://acme.atlassian.net/browse/A-1']],'the page opens in the store that holds its sign-in, and never first in the usual one');
  assert.deepEqual(routed(),[{url:'https://acme.atlassian.net/browse/A-1'}],'main was asked once, and no choice was recorded');
  assert.equal(remembered('browser:k1'),'chrome-profile-1','the tab stays in that store');
  await until(()=>profileButton()?.getAttribute('aria-label')==='Browser profile: Chrome · Work','the toolbar names the profile the way Chrome does');
  await unmountAll();
  await mount('browser:k2','https://news.example.org/');
  assert.deepEqual(opens('browser:k2'),[[DEFAULT,'https://news.example.org/']],'a page with no copied sign-in opens as it always did');
  await unmountAll();
  const before=routed().length;
  await mount('browser:k3','about:blank');
  assert.deepEqual(opens('browser:k3'),[[DEFAULT,'about:blank']]);assert.equal(routed().length,before,'a blank tab asks nothing');
  await unmountAll();
  assert.equal(errors.length,0,String(errors[0]??''));
});

// Spec: MUS-SPEC-09-911L (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911l)
await check('the first address typed into a blank tab picks the store, and a tab already showing a page keeps its own',async()=>{
  await mount('browser:l1','about:blank');
  await typeAddress('acme.atlassian.net/browse/A-2');
  await until(()=>opens('browser:l1').length===2,'the tab was opened again in the Chrome profile');
  assert.deepEqual(opens('browser:l1'),[[DEFAULT,'about:blank'],['chrome-profile-1','https://acme.atlassian.net/browse/A-2']],'the typed page opens in the store that holds its sign-in');
  assert.equal(calls.filter(call=>call.command==='browser.navigate'&&call.input.owner==='browser:l1').length,0,'it was opened there, not navigated in the wrong store');
  assert.ok(calls.some(call=>call.command==='browser.release'&&call.input.owner==='browser:l1'),'the blank page in the first store was let go');
  await until(()=>(states.get('browser:l1')?.profileId)==='chrome-profile-1','main holds the tab in the Chrome store');
  // A tab that already shows a page keeps its store, even for an address that has a sign-in elsewhere.
  const asked=routed().length;
  await typeAddress('mail.google.com/mail');
  await until(()=>calls.some(call=>call.command==='browser.navigate'&&call.input.owner==='browser:l1'),'the address was navigated');
  assert.equal(routed().length,asked,'main is not asked again for a tab that already shows a page');
  assert.deepEqual(opens('browser:l1').length,2,'no new open: the store did not change');
  assert.equal(states.get('browser:l1')?.profileId,'chrome-profile-1');
  await unmountAll();
  // A blank tab typed into with an address nobody has a sign-in for stays where it is.
  await mount('browser:l2','about:blank');
  await typeAddress('docs.example.org');
  await until(()=>calls.some(call=>call.command==='browser.navigate'&&call.input.owner==='browser:l2'),'the address was navigated');
  assert.equal(opens('browser:l2').length,1,'no second open');assert.equal(states.get('browser:l2')?.profileId,DEFAULT);
  // Now it shows a page. An address with a sign-in in a Chrome profile opens in the page's own store: the tab is not moved.
  await until(()=>states.get('browser:l2')?.url==='https://docs.example.org/','the page is showing');await delay(40);
  const asked2=routed().length;
  await typeAddress('mail.google.com/mail');
  await until(()=>states.get('browser:l2')?.url==='https://mail.google.com/mail','the second address was navigated');
  assert.equal(routed().length,asked2,'main is not asked for a tab that already shows a page');
  assert.equal(opens('browser:l2').length,1,'and the tab is not opened again');assert.equal(states.get('browser:l2')?.profileId,DEFAULT);
  await unmountAll();
  assert.equal(errors.length,0,String(errors[0]??''));
});

// Spec: MUS-SPEC-09-911M (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911m)
await check('the profile menu offers the copied stores, and a store the person picked is never replaced and is remembered for the site',async()=>{
  await mount('browser:m1','about:blank');
  emit('browser:m1',{url:'https://mail.google.com/mail'});await delay(40);
  profileButton()!.click();
  await until(()=>([...document.querySelectorAll('[role="menuitemradio"]')] as HTMLElement[]).length>=3,'the menu lists the stores');
  const menuItems=()=>([...document.querySelectorAll('[role="menuitemradio"]')] as HTMLElement[]);
  const items=menuItems().map(item=>(item.textContent??'').replace(/\s+/g,' ').trim());
  assert.ok(items.some(text=>/^Chrome · Personal\s*Copied from Chrome$/.test(text)),`the Personal Chrome profile is offered: ${JSON.stringify(items)}`);
  assert.ok(items.some(text=>/^Chrome · Work\s*Copied from Chrome$/.test(text)),'the Work Chrome profile is offered');
  assert.ok(!items.some(text=>/Not copied yet/.test(text)),'a profile that was not copied is not offered');
  menuItems().find(item=>/Chrome · Work/.test(item.textContent??''))!.click();await delay(80);
  assert.deepEqual(routed().at(-1),{url:'https://mail.google.com/mail',used:'chrome-profile-1'},'the person’s pick is recorded for that site');
  assert.equal(SIGNED_IN['mail.google.com'],'chrome-profile-1','so it wins the next time two stores fit');
  await until(()=>opens('browser:m1').at(-1)?.[0]==='chrome-profile-1','the tab moved to the picked store');
  assert.equal(JSON.parse(storage.get('muster.browserProfilePicked')??'[]').includes('browser:m1'),true,'the pick is kept across a reload');
  await unmountAll();
  // The pick holds on a reload: a tab the person put back in its usual store is not moved to a Chrome store again.
  storage.set('muster.browserProfiles',JSON.stringify({...JSON.parse(storage.get('muster.browserProfiles')??'{}'),'browser:m2':DEFAULT}));
  storage.set('muster.browserProfilePicked',JSON.stringify([...JSON.parse(storage.get('muster.browserProfilePicked')??'[]'),'browser:m2']));
  const asked=routed().length;
  await mount('browser:m2','https://acme.atlassian.net/browse/A-3');
  assert.deepEqual(opens('browser:m2'),[[DEFAULT,'https://acme.atlassian.net/browse/A-3']],'a store the person chose is not replaced');
  assert.equal(routed().length,asked,'and main is not asked');
  await unmountAll();
  assert.equal(errors.length,0,String(errors[0]??''));
});

// Spec: MUS-SPEC-09-911N (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911n)
await check('when main cannot say which store fits, or the page is not a website, the tab opens where it would have',async()=>{
  routingDown=true;
  await mount('browser:n1','https://acme.atlassian.net/browse/A-4');
  assert.deepEqual(opens('browser:n1'),[[DEFAULT,'https://acme.atlassian.net/browse/A-4']],'a failed answer never stops a page from opening');
  await unmountAll();
  routingDown=false;
  const asked=routed().length;
  for(const [owner,url] of [['browser:n2','file:///tmp/report.html'],['browser:n3','http://localhost:5173/']] as const){
    await mount(owner,url);
    assert.deepEqual(opens(owner),[[DEFAULT,url]],`${url} opens in the usual store`);
    await unmountAll();
  }
  assert.equal(routed().filter(input=>/^file:/.test(input.url)).length,0,'a file address is never sent to main');
  assert.ok(routed().length>=asked,'sanity');
  assert.equal(errors.length,0,String(errors[0]??''));
});
await unmountAll();
process.exit(0);
