/** Bundled and run by scripts/test-renderer.mjs. A 512 KB file: Find says when it stopped counting; a file past 1 MB says its syntax colours are off. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const saved=new Map<string,string>();
const storage={getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>{saved.set(key,value);},removeItem:(key:string)=>{saved.delete(key);}};
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:(fn:()=>void)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:storage,sessionStorage:storage});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:224,height:30,left:0,top:0,right:224,bottom:30});
window.HTMLElement.prototype.scrollIntoView=function(){};
window.HTMLElement.prototype.focus=function(){};
const at=new Date().toISOString();
const row=(n:number)=>`export const value${n} = compute(${n}, "item ${n}"); // line ${n}`;
const makeFile=(bytes:number)=>{const out:string[]=[];let size=0;for(let n=0;size<bytes;n++){const line=row(n)+(n%1000===3?' NEEDLE':'');out.push(line);size+=line.length+1;}return out.join('\n')+'\n';};
let FILE=makeFile(512*1024);
window.muster={subscribe(){return()=>{};},async invoke(command:string,_input:unknown){
  if(command==='app.snapshot')return JSON.parse(JSON.stringify({version:1,chats:[{id:'c1',title:'Chat',folderId:'folder',status:'completed',updatedAt:at,pinned:false,archived:false,draft:'',model:'fixture',mode:'agent',providerId:'hybrow'}],folders:[{id:'folder',name:'Folder',path:'/fixture'}],projects:[],activeChatId:'c1'}));
  if(command==='files.read')return {text:FILE,truncated:false,revision:'r1'};
  if(command==='chat.timeline')return {items:[],revision:0};
  if(command==='artifacts.sideChat.list')return {sideChats:[]};
  if(command==='providers.list')return [];
  return undefined;
}};
// Dynamic imports: the app modules must load after the linkedom globals above exist.
const React=await import('react');
const {createRoot}=await import('react-dom/client');
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:false});
const store=await import('../src/renderer/store');
const {FileTab}=await import('../src/renderer/components/FileTab');
const errors:unknown[]=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
await store.boot();
await store.openFile('folder','big.ts');
const tab=store.getState().tabs.find(item=>item.kind==='file')!;
root.render(<FileTab tab={tab}/>);await delay(80);


const bar=()=>document.querySelector('.file-find-bar');
const count=()=>document.querySelector('.file-find-count')?.textContent??null;
const input=()=>document.querySelector('.file-find-bar input')! as HTMLInputElement&Record<string,{onChange:(event:unknown)=>void}>;
const type=async(value:string)=>{const element=input();Object.defineProperty(element,'value',{configurable:true,get:()=>value,set:()=>{}});const props=element[Object.keys(element).find(name=>name.startsWith('__reactProps'))!];props.onChange({target:element,currentTarget:element});await delay(80);};
const open=async()=>{const event=new window.Event('keydown',{bubbles:true,cancelable:true});Object.assign(event,{key:'f',metaKey:true,ctrlKey:false});window.dispatchEvent(event);await delay(80);};
const notice=()=>document.querySelector('.file-plain-notice')?.textContent??null;

// Spec: MUS-SPEC-07-1278C (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1278c)
await check('a 512 KB file: Find counts every match, and a word on every line reads "5000+" instead of a count that looks complete',async()=>{
  assert.ok(document.querySelector('.code-scroll'),'the 512 KB file is showing as source');
  assert.equal(notice(),null,'a 512 KB file is still coloured: no notice');
  await open();assert.ok(bar(),'Cmd+F opens Find');
  await type('needle');
  const planted=(FILE.match(/NEEDLE/g)??[]).length;
  assert.ok(planted>=8,'the file has several planted matches');
  assert.equal(count(),`1/${planted}`,'every match counted, case ignored, no plus: the count is complete');
  await type('compute');
  assert.equal(count(),'1/5000+','more matches than Find marks: the count says "at least"');
});

// Spec: MUS-SPEC-07-1278D (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1278d)
await check('a file past 1 MB says its syntax colours are off, a smaller one and a plain-text file say nothing, and Find still counts the whole file',async()=>{
  FILE=makeFile(1024*1024+2048);
  await store.openFile('folder','huge.ts');
  const huge=store.getState().tabs.find(item=>item.path==='huge.ts')!;
  root.render(<FileTab tab={huge}/>);await delay(150);
  assert.match(notice()??'',/larger than 1 MB/,'the notice says why there is no colour');
  assert.match(notice()??'',/Find and selection still work/);
  await open();await type('needle');
  assert.equal(count(),`1/${(FILE.match(/NEEDLE/g)??[]).length}`,'Find counts matches past the highlight limit too');
  await store.openFile('folder','huge.txt');
  const plain=store.getState().tabs.find(item=>item.path==='huge.txt')!;
  root.render(<FileTab tab={plain}/>);await delay(150);
  assert.equal(notice(),null,'a plain-text file never had colours to lose: no notice');
});
assert.deepEqual(errors,[]);
root.unmount();
console.log('file-big-512-dom: ok');
process.exit(0);
