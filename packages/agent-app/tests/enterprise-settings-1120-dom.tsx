// Enterprise Settings (#1120): personal choices change the app at once and stay per site and user, sections the
// company withheld stay hidden, company-owned access is shown locked, and keyboard open/close keeps focus sane.
// linkedom DOM with an in-memory localStorage; no bridge, no runtime, no network.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
for(const name of ['KeyboardEvent','MouseEvent','PointerEvent','FocusEvent'])if(!(window as any)[name])(window as any)[name]=class extends window.Event {constructor(type:string,init:any={}){super(type,init);Object.assign(this,init);}};
const store=new Map<string,string>();
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,CustomEvent:window.CustomEvent,Event:window.Event,
  localStorage:{getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>void store.set(k,v),removeItem:(k:string)=>void store.delete(k)},requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout});
if(!('oninput' in window.document))(window.document as any).oninput=null;
const proto=(window as any).HTMLElement.prototype;
proto.showModal=function(){this.setAttribute('open','');};
let focused:Element|null=null;
proto.focus=function(){focused=this;};
proto.close=function(){this.removeAttribute('open');this.dispatchEvent(new (window as any).Event('close'));};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const {act}=await import('react');
const {Appearance,usePreferences}=await import('../src/enterprise/Appearance.tsx');
const {preferenceKey}=await import('../src/enterprise/preferences.ts');
const settle=async(ms=30)=>{await act(async()=>{await delay(ms);});};
const text=(el:Element|null|undefined)=>(el?.textContent??'').replace(/\s+/g,' ').trim();
const click=async(el:Element|undefined|null)=>{assert.ok(el,'click target');await act(async()=>{(el as HTMLElement).click();await delay(10);});};
const button=(label:string)=>[...document.querySelectorAll('button')].find(b=>text(b)===label||b.getAttribute('aria-label')===label);
const native=(el:Element,prop:string)=>{for(let p=Object.getPrototypeOf(el);p;p=Object.getPrototypeOf(p)){const d=Object.getOwnPropertyDescriptor(p,prop);if(d?.set)return d.set;}throw new Error('no setter '+prop);};
const type=async(el:HTMLInputElement,value:string)=>{await act(async()=>{native(el,'value').call(el,value);el.dispatchEvent(new (window as any).Event('input',{bubbles:true}));el.dispatchEvent(new (window as any).Event('change',{bubbles:true}));await delay(10);});assert.equal(el.value,value);};
const section=(title:string)=>[...document.querySelectorAll('nav[aria-label="Settings sections"] button')].find(b=>text(b)===title);

const longName='Synthetic Test Tenant With An Exceptionally Long Organisation Name For Wrapping';
const home={site_id:'site-a',user:'person.with.a.very.long.address@synthetic.test',name:longName,workspaces:[]} as any;
let opened=0;
function Harness(props:{connections:boolean;home:any}){
  const prefs=usePreferences(props.home);
  return <Appearance home={props.home} prefs={prefs} connections={props.connections} openConnections={()=>opened++}/>;
}
const host=document.getElementById('root')!;
const root=createRoot(host);
const render=async(connections:boolean,who=home)=>{await act(async()=>{root.render(<Harness key={who.site_id+who.user} home={who} connections={connections}/>);});await settle();};
const dialog=()=>document.querySelector('dialog.settings') as HTMLDialogElement;
const html=document.documentElement as HTMLElement;

await check('personal settings apply to the app at once and persist only for this site and user',async()=>{
  await render(false);
  await click(button('Settings'));
  assert.ok(dialog().hasAttribute('open'));
  const dark=document.querySelector('input[name="theme"][value="dark"]') as HTMLInputElement;
  await click(dark);
  assert.equal(html.dataset.theme,'dark');
  const motion=document.querySelector('[role=switch]') as HTMLInputElement;
  await act(async()=>{const set=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(motion),'checked')?.set;set?set.call(motion,true):(motion.checked=true);motion.dispatchEvent(new (window as any).Event('click',{bubbles:true}));await delay(10);});
  assert.equal(html.dataset.motion,'reduced');
  const saved=JSON.parse(store.get(preferenceKey('site-a',home.user))!);
  assert.equal(saved.theme,'dark');
  assert.equal(saved.reducedMotion,true);
  assert.equal(store.get(preferenceKey('site-b',home.user)),undefined);
  await render(false,{...home,site_id:'site-b'});
  assert.equal(html.dataset.theme,'system');
  assert.equal(html.dataset.motion,'system');
  await render(false);
  assert.equal(html.dataset.theme,'dark');
});

await check('withheld connections stay hidden from navigation and search until the company enables them',async()=>{
  await render(false);
  await click(button('Settings'));
  assert.equal(section('Connections'),undefined);
  const search=dialog().querySelector('input[aria-label="Search settings"]') as HTMLInputElement;
  await type(search,'connect');
  assert.match(text(dialog()),/No settings match/);
  assert.doesNotMatch(text(dialog()),/My connections/);
  await render(true);
  await click(button('Settings'));
  await click(section('Connections'));
  await click(button('Open'));
  assert.equal(opened,1);
  assert.ok(!dialog().hasAttribute('open'));
});

await check('company-owned access is shown locked and owned by the organisation, with no control to change it',async()=>{
  await render(false);
  await click(button('Settings'));
  await click(section('Account'));
  const locked=dialog().querySelector('[data-locked]');
  assert.ok(locked,'locked row');
  assert.match(text(locked),/Managed by/);
  assert.match(text(locked),new RegExp(longName));
  assert.equal(locked!.querySelector('input,select,button'),null);
  assert.match(text(dialog()),/person\.with\.a\.very\.long\.address@synthetic\.test/);
});

await check('opening focuses search and closing clears the filter so Settings reopens complete',async()=>{
  await render(true);
  await click(button('Settings'));
  const search=dialog().querySelector('input[aria-label="Search settings"]') as HTMLInputElement;
  assert.equal(focused,search);
  await type(search,'zzz');
  assert.match(text(dialog()),/No settings match/);
  await act(async()=>{dialog().close();await delay(10);});
  await click(button('Settings'));
  assert.equal((dialog().querySelector('input[aria-label="Search settings"]') as HTMLInputElement).value,'');
  assert.ok(section('Appearance'));
  assert.ok(section('Connections'));
});

await check('reset restores defaults on the page and forgets only this site and user',async()=>{
  store.set(preferenceKey('site-b',home.user),JSON.stringify({theme:'light'}));
  await render(false);
  await click(button('Settings'));
  await click(section('Account'));
  await click(button('Reset'));
  assert.equal(html.dataset.theme,'system');
  assert.equal(store.get(preferenceKey('site-a',home.user)),undefined);
  assert.ok(store.get(preferenceKey('site-b',home.user)));
});
await act(async()=>{root.unmount();});
process.exit(0);
