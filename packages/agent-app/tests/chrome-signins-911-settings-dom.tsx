// #911: Settings › Integrations › Browser sign-ins. Each Chrome profile is listed with a Copy button; a copy says what it did and refreshes the row,
// a refusal by macOS shows its words and records nothing, and Remove clears only that profile's store. linkedom DOM, the real component, a stubbed bridge; no Chrome, no Keychain.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput=null;
for(const name of ['KeyboardEvent','MouseEvent','PointerEvent','FocusEvent'])if(!(window as any)[name])(window as any)[name]=class extends window.Event {constructor(type:string,init:any={}){super(type,init);Object.assign(this,init);}};
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,CustomEvent:window.CustomEvent,Event:window.Event,
  localStorage:{getItem:()=>null,setItem:()=>undefined,removeItem:()=>undefined},
  requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout,ResizeObserver:class {observe(){} unobserve(){} disconnect(){}}});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',transitionDelay:'0s',animationDuration:'0s'});
Object.assign(globalThis,{getComputedStyle:styles});(window as any).getComputedStyle=styles;
(window.HTMLElement.prototype as any).getBoundingClientRect=function(){return {x:0,y:0,top:0,left:0,right:1000,bottom:800,width:1000,height:800};};
(window.HTMLElement.prototype as any).getClientRects=function(){return [this.getBoundingClientRect()];};
// linkedom does not track focus: record the element focus() was last called on.
let focused:Element|null=null;
(window.HTMLElement.prototype as any).focus=function(){focused=this;};
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{platform:'MacIntel',userAgent:'linkedom',clipboard:{writeText:async()=>undefined}}});
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const {act}=await import('react');
const settle=async(ms=60)=>{await act(async()=>{await delay(ms);});};
const text=(el:Element|null|undefined)=>(el?.textContent??'').replace(/\s+/g,' ').trim();
const click=async(el:Element|undefined|null)=>{assert.ok(el,'click target');await act(async()=>{(el as HTMLElement).click();await delay(30);});await settle();};
const type=async(el:Element|null,value:string)=>{assert.ok(el,'input');let proto=Object.getPrototypeOf(el),descriptor:PropertyDescriptor|undefined;while(proto&&!(descriptor=Object.getOwnPropertyDescriptor(proto,'value')))proto=Object.getPrototypeOf(proto);await act(async()=>{descriptor!.set!.call(el,value);el!.dispatchEvent(new window.Event('input',{bubbles:true}));await delay(20);});};
const button=(label:RegExp)=>[...document.querySelectorAll('button')].find(b=>label.test(text(b)));

interface Imported {at: number; sites: number; cookies: number}
const profiles: Array<{id: string; name: string; email?: string; imported?: Imported}> = [
  {id: 'chrome-default', name: 'Personal', email: 'me@example.org'},
  {id: 'chrome-profile-1', name: 'Work', email: 'me@acme.example'},
];
const calls: {command: string; input: any}[] = [];
const removal = Promise.withResolvers<void>();
let refuse = false, available = true;
(window as any).muster = {subscribe() { return () => {}; }, async invoke(command: string, input: any) {
  calls.push({command, input});
  if (command === 'browser.signins') return available ? {available: true, profiles: profiles.map(profile => ({...profile}))} : {available: false, reason: 'Copying sign-ins from Chrome is only available on macOS for now.', profiles: []};
  if (command === 'browser.importSignins') {
    if (refuse) throw new Error("Error invoking remote method 'runtime:invoke': Error: browser.importSignins: macOS did not allow Muster to read Chrome’s sign-in key. Try again and choose Allow when it asks.");
    const profile = profiles.find(item => item.id === input.profileId)!;
    profile.imported = {at: Date.now(), sites: 31, cookies: 214};
    return {profileId: profile.id, cookies: 214, sites: 31, skipped: 9, undecryptable: 4};
  }
  if (command === 'browser.clearData') { await removal.promise; const profile = profiles.find(item => item.id === input.profileId)!; delete profile.imported; return undefined; }
  return undefined;
}};

const {ChromeSignIns} = await import('../src/renderer/components/settings/ChromeSignIns');
const host = document.getElementById('root')!, root = createRoot(host);
await act(async () => { root.render(<ChromeSignIns/>); await delay(60); });
await settle(80);
const rows = () => [...host.querySelectorAll('li.forge-account')].map(row => [...row.children].map(text).join(' '));

// Spec: MUS-SPEC-09-911H (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911h)
await check('Settings lists each Chrome profile and copies its sign-ins on request, then says what was copied', async () => {
  assert.deepEqual(rows(), ['Chrome · Personal · me@example.org Not copied Copy sign-ins', 'Chrome · Work · me@acme.example Not copied Copy sign-ins']);
  await click(host.querySelector('button[aria-label="Copy sign-ins from Chrome · Work"]'));
  assert.deepEqual(calls.filter(call => call.command === 'browser.importSignins').map(call => call.input), [{profileId: 'chrome-profile-1'}], 'only the chosen profile is copied');
  assert.match(text(host.querySelector('[role=status]')), /^Copied 31 sign-ins from Work\. 4 cookies are tied to .+ by Chrome, so those sites will ask you to sign in again\.$/);
  assert.deepEqual(rows(), ['Chrome · Personal · me@example.org Not copied Copy sign-ins', 'Chrome · Work · me@acme.example 31 sites · just now Copy again Remove']);
  assert.ok(!host.textContent!.includes('Error invoking'), 'no error is shown');
});

// Spec: MUS-SPEC-09-911I (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911i)
await check('when macOS refuses the key the screen shows its words and the row stays as it was', async () => {
  refuse = true;
  const before = rows();
  await click(host.querySelector('button[aria-label="Copy sign-ins from Chrome · Personal"]'));
  const alert = text(host.querySelector('[role=alert]'));
  assert.equal(alert, 'macOS did not allow Muster to read Chrome’s sign-in key. Try again and choose Allow when it asks.', 'the message, without the bridge’s wrapping');
  assert.deepEqual(rows(), before, 'nothing was recorded');
  assert.equal([...host.querySelectorAll('button')].every(button => !(button as HTMLButtonElement).disabled), true, 'the buttons are usable again to try once more');
  refuse = false;
  await click(host.querySelector('button[aria-label="Copy sign-ins from Chrome · Personal"]'));
  assert.equal(!!host.querySelector('[role=alert]'), false, 'the message clears on the next try');
  assert.match(rows()[0], /31 sites/);
});

// Spec: MUS-SPEC-09-911J (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911j)
await check('Remove clears only that profile’s store, and a computer without Chrome sign-ins says why', async () => {
  const clears = () => calls.filter(call => call.command === 'browser.clearData').map(call => call.input);
  await click(host.querySelector('button[aria-label="Remove the sign-ins copied from Chrome · Work"]'));
  assert.match(rows()[1]!, /Removing…/);
  await act(async () => { removal.resolve(); });
  await settle();
  assert.deepEqual(clears(), [{profileId: 'chrome-profile-1'}], 'one store, named by its id; Chrome is untouched');
  assert.deepEqual(rows(), ['Chrome · Personal · me@example.org 31 sites · just now Copy again Remove', 'Chrome · Work · me@acme.example Not copied Copy sign-ins']);
  available = false;
  await act(async () => { root.unmount(); }); const again = createRoot(host);
  await act(async () => { again.render(<ChromeSignIns/>); await delay(60); }); await settle(80);
  assert.match(text(host.querySelector('.forge-note')), /^Copying sign-ins from Chrome is only available on macOS for now\./);
  assert.equal(host.querySelectorAll('li.forge-account').length, 0);
  assert.ok(!/Mac\b/.test(text(host)) || /macOS/.test(text(host)), 'the machine is named through the helper');
  const {SETTINGS_SECTIONS} = await import('../src/renderer/components/settings/sections');
  assert.ok(SETTINGS_SECTIONS.find(section => section.id === 'integrations')!.keywords.includes('chrome'), 'Settings search finds it');
  await act(async () => { again.unmount(); });
});

console.log('chrome-signins-911-settings-dom: ok');
process.exit(0);
