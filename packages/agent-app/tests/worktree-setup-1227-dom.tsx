// #1227: the worktree setup form (shown in the new-worktree picker) and the port and copied files on worktree rows. linkedom DOM, stubbed bridge.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput=null;
const saved=new Map<string,string>();
const storage={getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>{saved.set(key,value);},removeItem:(key:string)=>{saved.delete(key);}};
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,CustomEvent:window.CustomEvent,Event:window.Event,
  ResizeObserver:class{observe(){}disconnect(){}unobserve(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:storage,sessionStorage:storage});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s'});
Object.assign(globalThis,{getComputedStyle:styles});(window as any).getComputedStyle=styles;
(window.HTMLElement.prototype as any).getBoundingClientRect=function(){return {x:0,y:0,width:300,height:30,left:0,top:0,right:300,bottom:30};};
(window.HTMLElement.prototype as any).scrollIntoView=function(){};
(window.document as any).hasFocus=()=>true;

const calls:{command:string;input:any}[]=[];
let setup={enabled:false,copy:['.env*'],basePort:3000};
window.muster={subscribe(){return()=>{};},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return {version:1,chats:[],folders:[{id:'f',name:'Repo',path:'/repo'}],projects:[]};
  if(command==='git.worktree.setup')return setup;
  if(command==='git.worktree.setupSave'){setup={enabled:input.enabled,copy:input.copy,basePort:input.basePort};return setup;}
  if(command==='git.worktree.list')return [
    {path:'/repo',branch:'main',head:'x',main:true,current:true,dirty:false,locked:false,prunable:false,folderId:'f'},
    {path:'/data/wt/task-a',branch:'task-a',head:'y',main:false,current:false,dirty:false,locked:false,prunable:false,setup:{port:3010,offset:10,copied:['.env']}},
  ];
  return undefined;
}};
const React=await import('react');
const {act}=React;
const {createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
const {WorktreeSetupForm}=await import('../src/renderer/components/WorktreeSetupForm');
const {WorktreeList}=await import('../src/renderer/components/WorktreeList');
await store.boot();
const host=document.getElementById('root')!;
const settle=async(ms=60)=>{await act(async()=>{await delay(ms);});};
const until=async(ok:()=>unknown,what:string,ms=3000)=>{for(const end=Date.now()+ms;Date.now()<end;await settle(20))if(ok())return;assert.fail(`timed out waiting for ${what}`);};
const text=(el:Element|null|undefined)=>(el?.textContent??'').replace(/\s+/g,' ').trim();
const type=async(input:HTMLInputElement,value:string)=>{await act(async()=>{const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value')?.set;setter?setter.call(input,value):(input.value=value);input.dispatchEvent(new window.Event('input',{bubbles:true}));await delay(20);});};
const click=async(el:Element|null|undefined,what:string)=>{assert.ok(el,`${what} exists`);await act(async()=>{(el as HTMLElement).click();await delay(30);});};

const root=createRoot(host);
// Spec: MUS-SPEC-08-1227D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1227d)
await check('the worktree setup shows the default list, saves edits, and worktree rows show their port and copied files',async()=>{
  await act(async()=>{root.render(<WorktreeSetupForm folderId="f"/>);});
  const field=(label:string)=>host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  await until(()=>field('Copy these ignored files')?.value==='.env*','the default list');
  assert.equal(field('Base port')?.value,'3000');
  assert.equal(field('Prepare new worktrees')?.checked,false,'off until the user turns it on');
  assert.match(text(host),/main checkout is unchanged/i);
  await act(async()=>{const box=field('Prepare new worktrees')!;box.checked=true;box.dispatchEvent(new window.Event('click',{bubbles:true}));await delay(20);});
  await type(field('Copy these ignored files')!,'.env*, config/local.json');
  await type(field('Base port')!,'4100');
  await click([...host.querySelectorAll('button')].find(button=>text(button)==='Save'),'Save');
  await until(()=>calls.some(call=>call.command==='git.worktree.setupSave'),'the save');
  assert.deepEqual(calls.find(call=>call.command==='git.worktree.setupSave')?.input,{folderId:'f',enabled:true,copy:['.env*','config/local.json'],basePort:4100});

  await act(async()=>{root.render(<WorktreeList folderId="f"/>);});
  await until(()=>host.querySelectorAll('.worktree-row').length===2,'the worktree rows');
  const row=[...host.querySelectorAll('.worktree-row')].find(node=>text(node).includes('task-a'));
  assert.match(text(row),/PORT 3010/);
  assert.match(text(row),/\.env copied/);
  assert.doesNotMatch(text(host.querySelector('.worktree-row')),/PORT/,'the main checkout row has no port');
});

await act(async()=>{root.unmount();});
process.exit(0);
