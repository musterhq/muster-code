// DOM checks for removing a hosted worker's file: only people who may edit the project see Remove, it asks first, and the row then shows Removed.
// Never pass DOM nodes to assert.equal (util.inspect walks the linkedom graph); compare strings, counts and booleans.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {check} from './dom-check.ts';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
window.document.oninput=null;
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,localStorage:{getItem(){return null},setItem(){}},requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}},
  getComputedStyle:()=>({getPropertyValue:()=>'',display:'block',transitionDuration:'0s',transitionDelay:'0s',animationName:'none'}),URL:Object.assign(URL,{createObjectURL:()=>'blob:x',revokeObjectURL(){}})});
(window.HTMLElement.prototype as any).attachEvent=function(){};(window.HTMLElement.prototype as any).detachEvent=function(){};
(window.HTMLElement.prototype as any).getBoundingClientRect=function(){return {x:0,y:0,top:0,left:0,right:1000,bottom:800,width:1000,height:800};};
for(const [key,value] of [['offsetHeight',800],['offsetWidth',1000],['scrollHeight',1600],['clientHeight',800],['scrollWidth',1000],['clientWidth',1000]] as const)Object.defineProperty(window.HTMLElement.prototype,key,{configurable:true,get(){return value;}});
Object.defineProperty(window.document,'visibilityState',{get(){return 'visible';}});
(window as any).open=()=>null;


const now=new Date().toISOString();
const calls:{command:string;input:any}[]=[];
const last=(command:string)=>calls.filter(c=>c.command===command).at(-1);
const count=(command:string)=>calls.filter(c=>c.command===command).length;
const SHA1='a'.repeat(64),SHA2='b'.repeat(64),SHA3='c'.repeat(64),SHA4='d'.repeat(64);
const F1='11111111-1111-4111-8111-111111111111',F2='22222222-2222-4222-8222-222222222222',F3='33333333-3333-4333-8333-333333333333',F4='44444444-4444-4444-8444-444444444444';
const files=[
  {id:F1,name:'outputs/report.csv',size:2048,sha256:SHA1,contentType:'text/csv',state:'stored',at:now},
  {id:F2,name:'summary.pdf',size:3.5*1048576,sha256:SHA2,contentType:'application/pdf',state:'stored',at:now},
  {id:F3,name:'dump.zip',size:42*1048576,sha256:SHA3,contentType:'application/zip',state:'too-large',at:now},
  {id:F4,name:'old.txt',size:10,sha256:SHA4,contentType:'text/plain',state:'removed',at:now},
];
const rows:any[]=[{id:'task:t-1',title:'Invoice batch',detail:'MUS-1 · done',status:'done',at:now,source:'paperclip',projectId:'p-srv',taskId:'i-1',files}];
const behaviour:{canEdit:boolean;remove:(input:any)=>Promise<any>;fetch:(input:any)=>Promise<any>;save:(input:any)=>Promise<any>}={
  canEdit:true,
  remove:async input=>{const f=files.find(x=>x.id===input.id)!;f.state='removed' as any;return {id:f.id,name:f.name,state:'removed'};},
  fetch:async input=>({kind:'cached',id:input.id,name:'report.csv',path:'/data/server-outputs/a/b/report.csv',mime:'text/csv',size:2048}),
  save:async()=>({saved:true,fileName:'report.csv'}),
};
window.muster={subscribe(){return()=>{}},async invoke(command:string,input:any){calls.push({command,input});
 switch(command){
  case 'paperclip.list':return {kind:'artifacts',rows,note:''};
  case 'project.members.list':return {viewerGrant:{userId:'u1',canDecide:behaviour.canEdit},members:[],access:{}};
  case 'paperclip.file.remove':return behaviour.remove(input);
  case 'paperclip.file.fetch':return behaviour.fetch(input);
  case 'paperclip.file.save':return behaviour.save(input);
  case 'paperclip.output.preview':return {kind:'text',name:'report.csv',mime:'text/csv',size:2048,text:'sku,qty\nA1,3\n'};
  case 'work.outputs.state':return {states:{},seenAt:null,pullRequests:[]};
  case 'app.snapshot':return {folders:[],chats:[],projects:[],version:1};
  default:return {};
 }
}} as any;
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
await store.boot();
const {OutputsPanel}=await import('../src/renderer/components/WorkOutputs');
const errors:unknown[]=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:e=>errors.push(e),onRecoverableError:e=>errors.push(e)});
const text=()=>document.body.textContent??'';
let inflight=0;const realInvoke=window.muster.invoke.bind(window.muster);window.muster.invoke=async(command:string,input:any)=>{inflight++;try{return await realInvoke(command,input);}finally{inflight--;}};
const quiet=async()=>{let before='',still=0;for(let i=0;i<75&&still<3;i++){await delay(40);const now=document.body.textContent??'';still=inflight===0&&now===before?still+1:0;before=now;}};
const click=async(el:Element|null|undefined,ms=40)=>{assert.ok(el,'element to click');(el as any).dispatchEvent(new window.Event('click',{bubbles:true,cancelable:true}));await delay(ms);await quiet();};
const byLabel=(label:RegExp)=>[...document.querySelectorAll('button')].find(b=>label.test(b.getAttribute('aria-label')??'')||label.test(b.textContent??''));
const show=async(node:React.ReactNode,ms=60)=>{root.render(<>{node}</>);await delay(ms);await quiet();};
const nav={onOpenTask(){},onOpenAgent(){},onOpenChat(){}};
const snap:any={paperclip:null,tasks:[{id:'i-1',key:'MUS-1',title:'Invoice batch',status:'done'}],agents:[],projects:[],goals:[],runs:[],inbox:[],counts:{liveRuns:0,inbox:0,failedRuns:0,openTasks:0},fetchedAt:'1'};
const items=()=>[...document.querySelectorAll('.work-file')];

const removeButtons=()=>[...document.querySelectorAll('.work-file button')].filter(b=>/^Remove /.test(b.getAttribute('aria-label')??''));

// Spec: MUS-SPEC-13-1276F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276f)
await check('Remove a hosted file: editors see it, it asks first, the bytes go and the row shows Removed with no Open or Save',async()=>{
await show(<OutputsPanel snapshot={snap} projectId="p-srv" local={false} nav={nav}/>,200);
assert.equal(count('project.members.list'),1,'the view asks which project it is');
assert.equal(items().length,4);
assert.equal(removeButtons().length,2,'Remove is offered on the two stored files only, never on too-large or removed ones');
assert.equal(items()[2]!.querySelector('button'),null);assert.equal(items()[3]!.querySelector('button'),null);

// It asks first: nothing is sent until the person confirms, and the words say what happens.
await click(byLabel(/^Remove outputs\/report\.csv$/));
assert.equal(count('paperclip.file.remove'),0,'the first click only asks');
const asked=items()[0]!.textContent!;
assert.match(asked,/Its contents are deleted from the server/);assert.match(asked,/The record stays, shown as Removed/);
await click(byLabel(/^Keep outputs\/report\.csv$/));
assert.equal(count('paperclip.file.remove'),0,'Keep sends nothing');assert.equal(removeButtons().length,2);

// Confirm: the server is asked to remove that file, and the row becomes Removed with no actions.
await click(byLabel(/^Remove outputs\/report\.csv$/));
await click(byLabel(/^Confirm removing outputs\/report\.csv$/),80);
assert.deepEqual(last('paperclip.file.remove')!.input,{id:F1});assert.equal(count('paperclip.file.remove'),1);
const first=items()[0]!;
assert.match(first.textContent!,/Removed/);assert.equal(first.getAttribute('data-state'),'removed');
assert.equal(first.querySelectorAll('button').length,0,'no Open, Save or Remove on a removed file');
assert.equal(items().filter(li=>li.querySelector('button')).length,1,'the other stored file keeps its actions');
assert.deepEqual(errors,[],'no React errors');
});

// Spec: MUS-SPEC-13-1276G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276g)
await check('Remove a hosted file: people who may not edit the project never see Remove, and a refusal is said in words',async()=>{
// A viewer: Open and Save stay, Remove is not there.
behaviour.canEdit=false;files[0]!.state='stored' as any;files[1]!.state='stored' as any;
await show(<OutputsPanel snapshot={{...snap,fetchedAt:'2'}} key="p-other" projectId="p-srv" local={false} nav={nav}/>,200);
assert.equal(items().length,4);assert.equal(removeButtons().length,0,'a viewer sees no Remove');
assert.equal(items().filter(li=>li.querySelector('button')).length,2,'Open and Save are still there');
assert.equal(/Remove/.test([...document.querySelectorAll('.work-file button')].map(b=>b.getAttribute('aria-label')).join('|')),false);

// An editor whose request the server refuses (access changed since the list was read) sees the reason on that file, and the file stays.
behaviour.canEdit=true;
behaviour.remove=async()=>{throw new Error("paperclip.file.remove: Error invoking remote method 'muster:invoke': Error: This file is not on the server, or you may not change its project.");};
await show(<OutputsPanel snapshot={{...snap,fetchedAt:'3'}} key="p-third" projectId="p-srv" local={false} nav={nav}/>,200);
assert.equal(removeButtons().length,2);
await click(byLabel(/^Remove summary\.pdf$/));await click(byLabel(/^Confirm removing summary\.pdf$/),80);
const alert=document.querySelector('.work-file .work-output-error[role=alert]');
assert.ok(alert);assert.equal(alert!.textContent,'This file is not on the server, or you may not change its project.');
assert.equal(items()[1]!.getAttribute('data-state'),'stored','a refused removal changes nothing');

// A project on this Mac (local) never asks the server about files.
const before=count('project.members.list');
await show(<OutputsPanel snapshot={{...snap,fetchedAt:'4'}} key="p-local" projectId="p-local" local={true} nav={nav}/>,200);
assert.equal(count('project.members.list'),before,'a local project has no hosted files to remove');
assert.deepEqual(errors,[],'no React errors');
root.unmount();
});
console.log('hosted-files-remove: ok');
process.exit(0);
