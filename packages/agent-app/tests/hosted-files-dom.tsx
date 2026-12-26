// DOM checks for hosted worker files: a ticket's Outputs row lists each file a hosted worker attached (name, size, short SHA-256) with Open and
// Save, a "too large, not kept" and a "removed" state with no actions, and an honest sentence when the server refuses or the checksum fails.
// Never pass DOM nodes to assert.equal (util.inspect walks the linkedom graph); compare strings, counts and booleans.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {check} from './dom-check.ts';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url);
const {PDFDocument}=require('pdf-lib');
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
const behaviour:{preview:(input:any)=>Promise<any>;fetch:(input:any)=>Promise<any>;save:(input:any)=>Promise<any>}={
  fetch:async input=>({kind:'cached',id:input.id,name:'report.csv',path:'/data/server-outputs/a/b/report.csv',mime:'text/csv',size:2048}),
  preview:async()=>({kind:'text',name:'report.csv',mime:'text/csv',size:2048,text:'sku,qty\nA1,3\n'}),
  save:async()=>({saved:true,fileName:'report.csv'}),
};
window.muster={subscribe(){return()=>{}},async invoke(command:string,input:any){calls.push({command,input});
 switch(command){
  case 'paperclip.list':return {kind:'artifacts',rows,note:''};
  case 'paperclip.file.fetch':return behaviour.fetch(input);
  case 'paperclip.file.save':return behaviour.save(input);
  case 'paperclip.output.preview':return behaviour.preview(input);
  case 'work.outputs.state':return {states:{},seenAt:null,pullRequests:[]};
  case 'app.snapshot':return {folders:[],chats:[],projects:[],version:1};
  case 'files.openWith.apps':return {apps:[]};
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

// Spec: MUS-SPEC-13-1275H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275h)
await check('Hosted files: a ticket lists each worker file with size and checksum, opens and saves checked copies, and shows too-large and removed files without actions', async () => {
await show(<OutputsPanel snapshot={snap} projectId="p-srv" local={false} nav={nav}/>,200);
assert.equal(items().length,4,'all four files are listed');
const first=items()[0]!.textContent!;
assert.match(first,/outputs\/report\.csv/);assert.match(first,/2 KB/);assert.match(first,/sha aaaaaaaaaaaa/);
assert.match(items()[1]!.textContent!,/3\.5 MB/);
assert.equal(document.querySelector('.work-file-meta [title]')!.getAttribute('title'),SHA1,'the full checksum is in the tooltip');

// Too large and removed: a state, and no way to open or save what is not there.
const [,,big,gone]=items();
assert.match(big!.textContent!,/Too large, not kept/);assert.match(gone!.textContent!,/Removed/);
assert.equal(big!.querySelectorAll('button').length,0,'a file that was not kept has no actions');assert.equal(gone!.querySelectorAll('button').length,0,'a removed file has no actions');
assert.equal(items().filter(li=>li.querySelector('button')).length,2,'only stored files have Open and Save');

// Open downloads with the checksum the list showed and shows the file in the read-only viewer.
await click(byLabel(/^Open outputs\/report\.csv$/),60);
assert.deepEqual(last('paperclip.file.fetch')!.input,{id:F1,sha256:SHA1});
assert.deepEqual([...document.querySelectorAll('.workbook-grid [data-cell]')].map(el=>el.textContent!.trim()).filter(Boolean),['sku','qty','A1','3'],'a table of values opens as a grid');assert.match(text(),/Read-only copy from the server/);
// Download… in the viewer saves the same checked file, not an output id.
await click(byLabel(/^Download outputs\/report\.csv$/));
assert.deepEqual(last('paperclip.file.save')!.input,{id:F1,sha256:SHA1});assert.match(text(),/Saved report\.csv\./);
await click(document.querySelector('[aria-label="Close"]'),80);

// Save puts it in Downloads (main reveals it).
await click(byLabel(/^Save summary\.pdf to Downloads$/));
assert.deepEqual(last('paperclip.file.save')!.input,{id:F2,sha256:SHA2});

// A refusal or a checksum mismatch is said in words on that file, and nothing opens.
behaviour.fetch=async()=>{throw new Error("paperclip.file.fetch: Error invoking remote method 'muster:invoke': Error: The file did not arrive intact (checksum mismatch). Nothing was saved.");};
const opened=count('paperclip.output.preview');
await click(byLabel(/^Open summary\.pdf$/));
const alert=document.querySelector('.work-file .work-output-error[role=alert]');
assert.ok(alert);assert.equal(alert!.textContent,'The file did not arrive intact (checksum mismatch). Nothing was saved.');
assert.equal(count('paperclip.output.preview'),opened,'a failed download opens nothing');
behaviour.save=async()=>{throw new Error('paperclip.file.save: Error: This file was removed, or was too large to be kept.');};
await click(byLabel(/^Save summary\.pdf to Downloads$/));
assert.ok(/This file was removed, or was too large to be kept\./.test(text()));

// A ticket with no files shows no list.
rows[0].files=[];
await show(<OutputsPanel snapshot={{...snap,fetchedAt:'2'}} projectId="p-srv" local={false} nav={nav}/>,200);
assert.equal(items().length,0);
assert.deepEqual(errors,[],'no React errors');
});

// Spec: MUS-SPEC-13-1311V (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311v)
await check('A patch an agent handed in opens as one diff per file with every changed line, and anything else opens as plain text', async () => {
const open=async(name:string,body:string,truncated=false)=>{
  rows[0].files=[{id:F1,name,size:body.length,sha256:SHA1,contentType:'text/plain',state:'stored',at:now}];
  behaviour.fetch=async input=>({kind:'cached',id:input.id,name,path:`/data/server-outputs/a/b/${name}`,mime:'text/plain',size:body.length});
  behaviour.preview=async()=>({kind:'text',name,mime:'text/plain',size:body.length,text:body,truncated});
  await show(<OutputsPanel snapshot={{...snap,fetchedAt:name}} projectId="p-srv" local={false} nav={nav}/>,200);
  await click([...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===`Open ${name}`),80);
};
const close=()=>click(document.querySelector('[aria-label="Close"]'),80);
const all=(selector:string,scope:Element=document.body)=>[...scope.querySelectorAll(selector)].map(el=>el.textContent);
const patch='diff --git a/src/total.ts b/src/total.ts\n--- a/src/total.ts\n+++ b/src/total.ts\n@@ -1,3 +1,3 @@\n export const total = (a, b) => {\n--- a counter\n+  return a + b;\n };\ndiff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n';
await open('fix.patch',patch);
assert.deepEqual(all('.patch-view-path'),['src/total.ts','run.sh']);
assert.deepEqual(all('.is-del .fde-code'),['-- a counter']);assert.deepEqual(all('.is-add .fde-code'),['  return a + b;']);
assert.deepEqual(all('.is-context .fde-code'),['export const total = (a, b) => {','};']);
assert.match(text(),/2 files changed/);assert.match(text(),/Mode 100644 → 100755/);assert.match(text(),/No text changes in this file\./);
assert.equal(document.querySelectorAll('.artifact-viewer-body').length,0,'the raw text is not shown a second time');
assert.equal(document.querySelectorAll('.fde-hunk-actions').length,0,'nothing to keep or undo in a copy from the server');
await close();
// A patch whose counts do not add up could hide a line in a diff, so it is shown as it is.
await open('broken.patch',patch.replace('@@ -1,3 +1,3 @@','@@ -1,9 +1,9 @@'));
assert.equal(document.querySelectorAll('.patch-view').length,0);assert.match(document.querySelector('.artifact-viewer-body')!.textContent!,/-1,9 \+1,9/);
await close();
await open('notes.txt',patch);
assert.equal(document.querySelectorAll('.patch-view').length,0,'only a patch file is read as a patch');assert.equal(document.querySelectorAll('.artifact-viewer-body').length,1);
await close();
// Many files: the first twenty are drawn, the rest on request.
await open('big.diff',Array.from({length:23},(_,i)=>`--- a/f${i}.txt\n+++ b/f${i}.txt\n@@ -1 +1 @@\n-a\n+b\n`).join(''));
assert.equal(all('.patch-view-path').length,20);
await click([...document.querySelectorAll('button')].find(b=>/^Show 3 more files$/.test(b.textContent??'')),80);
assert.equal(all('.patch-view-path').length,23);
assert.deepEqual(errors,[],'no React errors');
});

// Spec: MUS-SPEC-13-1311Z (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311z)
await check('A spreadsheet or PDF an agent handed in opens in the same reader as a workspace file, and one that cannot be read says why', async () => {
const open=async(name:string,preview:any)=>{
  rows[0].files=[{id:F2,name,size:900,sha256:SHA2,contentType:'application/octet-stream',state:'stored',at:now}];
  behaviour.fetch=async input=>({kind:'cached',id:input.id,name,path:`/data/server-outputs/a/b/${name}`,mime:'application/octet-stream',size:900});
  behaviour.preview=async()=>({name,mime:'application/octet-stream',size:900,...preview});
  await show(<OutputsPanel snapshot={{...snap,fetchedAt:name}} projectId="p-srv" local={false} nav={nav}/>,200);
  await click([...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===`Open ${name}`),80);
};
const close=()=>click(document.querySelector('[aria-label="Close"]'),80);
await open('invoice.xlsx',{kind:'workbook',workbook:{revision:'r1',limited:false,sheets:[{name:'INV-900',rows:[['Received','46'],['Total','4600']],types:[['text','number'],['text','number']],formulas:{B2:'B1*100'},limited:false}]}});
assert.deepEqual([...document.querySelectorAll('.workbook-grid [data-cell]')].map(el=>el.textContent!.trim()).filter(Boolean),['Received','46','Total','4600']);
assert.equal(document.querySelector('.workbook-sheets [role=tab]')!.textContent,'INV-900');assert.match(text(),/formulas are shown, never executed/);
await close();
await open('invoice.pdf',{kind:'document',document:{base64:'',revision:'r2',sourceFormat:'pdf',converted:false,size:0}});
assert.equal(document.querySelectorAll('.pdf-file [aria-label="Document pages"]').length,1);assert.doesNotMatch(text(),/cannot preview/);
await close();
// "Fit width" uses the whole width inside the reader's own padding, so an invoice is readable on a phone.
(Uint8Array.prototype as any).toHex??=function(this:Uint8Array){return Buffer.from(this).toString('hex');}; // browsers have it, this Node does not
const place=(window as any).location;(window as any).location={href:pathToFileURL(require.resolve('pdfjs-dist/build/pdf.worker.mjs')).href};
const doc=await PDFDocument.create();doc.addPage([595,842]);const before=(globalThis as any).ResizeObserver;
(globalThis as any).ResizeObserver=class{constructor(private readonly report:(entries:any[])=>void){}observe(target:any){if(target.classList.contains('pdf-scroll'))this.report([{target,contentRect:{width:284,height:600}}]);}unobserve(){}disconnect(){}};
await open('page.pdf',{kind:'document',document:{base64:Buffer.from(await doc.save()).toString('base64'),revision:'r3',sourceFormat:'pdf',converted:false,size:1}});
for(let i=0;i<40&&!document.querySelector('.pdf-page');i++)await delay(50);
assert.ok(document.querySelector('.pdf-page'),text().slice(-300));
assert.equal(Math.round(parseFloat((document.querySelector('.pdf-page') as any).style.width)),284);
await close();(globalThis as any).ResizeObserver=before;(window as any).location=place;
await open('huge.xlsx',{kind:'binary',reason:'This workbook is too large or too unusual to preview. Download it to open it.'});
assert.match(text(),/too large or too unusual to preview/);assert.doesNotMatch(text(),/cannot preview this type/);
await close();
await open('scan.zip',{kind:'binary'});
assert.match(text(),/Muster cannot preview this type of file here\./);
await close();
// Text that is not a table stays text.
await open('odd.csv',{kind:'text',text:'a,"b\nunclosed',truncated:false});
assert.equal(document.querySelectorAll('.workbook-grid').length,0);assert.match(document.querySelector('.artifact-viewer-body')!.textContent!,/unclosed/);
assert.deepEqual(errors,[],'no React errors');
root.unmount();
});
