/** #1233: on a repository bank shared on a memory server, the existing Remember controls name the team; local, Personal and
 *  no-remote banks keep their usual words. Real MemoryScreen with a fake bridge. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput=null;
const saved=new Map<string,string>();
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,Event:window.Event,CustomEvent:window.CustomEvent,
  MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,
  localStorage:{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value),removeItem:(key:string)=>saved.delete(key)}});
(window.HTMLElement.prototype as any).attachEvent=function(){};(window.HTMLElement.prototype as any).detachEvent=function(){};

const ENDPOINT='http://memory.team.example:8888';
let status:any={};
window.muster={subscribe(){return()=>{};},async invoke(command:string){
  if(command==='memory.browse')return {records:[],status};
  if(command==='memory.config.get')return {endpoint:ENDPOINT,hasApiKey:false,keyStorage:'none',autoRecall:true,autoRetain:'ask',source:'app'};
  if(command==='memory.offers')return {offers:[{itemId:'o1',chatId:'c1',chatTitle:'Repo chat',runId:'r1',summary:'Use pnpm in this repository',createdAt:'2026-12-31T00:00:00Z'}]};
  if(command==='memory.deletes.list')return {deletes:[]};
  return undefined;
}} as any;

const React=await import('react'),{createRoot}=await import('react-dom/client');
const {MemoryScreen}=await import('../src/renderer/components/MemoryScreen');
const errors:unknown[]=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const until=async(ready:()=>boolean)=>{for(let i=0;i<200&&!ready();i++)await delay(10);assert.ok(ready(),'the screen loaded');};
const buttons=(within:ParentNode)=>[...within.querySelectorAll<HTMLButtonElement>('button')].map(item=>item.textContent?.trim());
let mounts=0;

/** The words on the suggestion's Remember button and on the "Remember something" form's save button. */
async function rememberWords(next:any){
  status=next;
  root.render(null);await until(()=>document.querySelector('.memory-screen')===null);
  root.render(<MemoryScreen key={++mounts}/>);
  await until(()=>document.querySelector('.memory-offer-summary')!==null&&document.querySelector('.memory-status-pill[data-connection="checking"]')===null);
  (document.querySelector('.memory-offer-summary') as HTMLButtonElement).click();await delay(20);
  const offer=buttons(document.querySelector('.memory-offer')!).at(-1);
  ([...document.querySelectorAll<HTMLButtonElement>('.settings-title button')].find(item=>item.textContent?.trim()==='Remember something'))!.click();await delay(20);
  const form=(document.querySelector('.new-memory button[type="submit"]') as HTMLButtonElement).textContent?.trim();
  assert.deepEqual(errors,[]);
  return {offer,form};
}

// Spec: MUS-SPEC-11-1233A (docs/spec/clauses/11-memory.md#mus-spec-11-1233a)
await check('on a repository bank shared on a memory server the Remember controls name the team, and local or personal banks keep their words',async()=>{
  assert.deepEqual(await rememberWords({connection:'connected',endpoint:ENDPOINT,sharing:'team'}),{offer:'Remember for team',form:'Save for team'},'shared server, repository bank');
  assert.deepEqual(await rememberWords({connection:'unchecked',endpoint:ENDPOINT,sharing:'team'}),{offer:'Remember for team',form:'Save for team'},'configured but not checked yet: still the team bank');
  const usual={offer:'Remember',form:'Save memory'};
  assert.deepEqual(await rememberWords({connection:'local-only',sharing:'team'}),usual,'no memory server (local only)');
  assert.deepEqual(await rememberWords({connection:'not-configured'}),usual,'memory server not set up');
  assert.deepEqual(await rememberWords({connection:'connected',endpoint:ENDPOINT,sharing:'personal'}),usual,'Personal bank');
  assert.deepEqual(await rememberWords({connection:'connected',endpoint:ENDPOINT,sharing:'private'}),usual,'folder without a remote');
});
root.unmount();
console.log('memory-team-wording-dom ok');
process.exit(0);
