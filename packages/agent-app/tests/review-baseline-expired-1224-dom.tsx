/** #1224: a turn baseline Git already cleaned up shows a "Baseline expired" notice in Changes, not a raw git error or an empty list. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const saved=new Map<string,string>();
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value),removeItem:(key:string)=>saved.delete(key)}});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:320,height:30,left:0,top:0,right:320,bottom:30});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};

const {REVIEW_BASELINE_EXPIRED}=await import('../src/shared/domains/review-protocol.ts');
const calls:{command:string;input:any}[]=[];
window.muster={subscribe(){return()=>{};},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return {version:1,chats:[{id:'chat-1',title:'Chat',folderId:'folder',status:'completed',updatedAt:new Date().toISOString(),pinned:false,archived:false,draft:'',model:'m',mode:'agent',providerId:'p'}],folders:[{id:'folder',name:'Folder',path:'/fixture'}],projects:[],activeChatId:'chat-1'};
  if(command==='review.baselines')return [{runId:'run-old',chatId:'chat-1',folderId:'folder',treeSha:'a'.repeat(40),at:'2026-12-01T00:00:00.000Z'},{runId:'run-new',chatId:'chat-1',folderId:'folder',treeSha:'b'.repeat(40),at:'2026-12-31T00:00:00.000Z'}];
  // What the runtime throws for a lost snapshot, wrapped the way IPC delivers it.
  if(command==='review.changes'&&typeof input.baseline==='object')throw new Error(`Error invoking remote method 'muster:invoke': Error: ${REVIEW_BASELINE_EXPIRED}`);
  if(command==='review.changes')return {baseline:input.baseline,label:'Last commit',files:[],truncated:false};
  if(command==='git.changes')return {files:[]};
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
const {setReviewBaseline,reviewBaselineFor}=await import('../src/renderer/reviewState');
const {ChangesView}=await import('../src/renderer/components/ChangesView');
const repo={status:undefined,error:'',loading:false,busy:false,notRepo:false,refresh:async()=>{},stage:async()=>{},unstage:async()=>{},stageAll:async()=>{},commit:async()=>true} as any;

await store.boot();
setReviewBaseline('folder',{runId:'run-old'});
const root=createRoot(document.getElementById('root')!);
root.render(<ChangesView folderId="folder" repo={repo}/>);
const until=async(ok:()=>boolean,what:string)=>{for(let i=0;i<100&&!ok();i++)await delay(20);assert.ok(ok(),`timed out waiting for ${what}`);};
await until(()=>/Baseline expired|could not be read/.test(document.querySelector('.git-change-lists')?.textContent??''),'the turn review to settle');

// Spec: MUS-SPEC-08-1224E (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1224e)
await check('a turn whose snapshot Git cleaned up shows Baseline expired with a way on, not a git error', async()=>{
  const list=document.querySelector('.git-change-lists')!;
  assert.match(list.textContent??'',/Baseline expired/);
  assert.match(list.textContent??'',/Git cleaned up the snapshot taken before this agent turn/);
  assert.doesNotMatch(document.body.textContent??'',/Changes could not be read|git diff failed|bad object|Nothing has changed since that agent turn/,'no raw git error and no empty "nothing changed"');
  assert.equal(list.querySelector('[role="alert"]'),null,'a notice, not an error alert with a Retry that cannot work');
  const button=[...list.querySelectorAll('button')].find(item=>item.textContent==='Compare against the last commit');
  assert.ok(button,'offers the last commit instead');
  (button as any).click();
  await until(()=>!/Baseline expired/.test(document.body.textContent??''),'the last-commit list');
  assert.equal(reviewBaselineFor('folder'),'head');
  assert.doesNotMatch(document.body.textContent??'',/Baseline expired/,'the notice goes once another baseline is chosen');
});
root.unmount();
process.exit(0);
