// #1367 (DOM): an edit card keeps its own diff after the files change or are reset. A card with the edit's stored before and
// after texts draws from them, not from the file on disk; the latest turn's review, once nothing of the turn is left on disk
// (`git checkout -- .`), gives way to the edit's own diff instead of showing today's file with no change.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,localStorage:{getItem:()=>null,setItem(){},removeItem(){}}});
const before='def parse_price(text):\n    return float(text.replace("$",""))\n\n\ndef apply_discount(price, percent):\n    return price - price*percent/100\n';
const after='def parse_price(text: str) -> float:\n    return float(text.replace("$",""))\n\n\ndef apply_discount(price: float, percent: float) -> float:\n    return price - price*percent/100\n';
const diff='@@ -1,2 +1,2 @@\n-def parse_price(text):\n+def parse_price(text: str) -> float:\n     return float(text.replace("$",""))\n@@ -4,3 +4,3 @@\n \n-def apply_discount(price, percent):\n+def apply_discount(price: float, percent: float) -> float:\n     return price - price*percent/100';
// The files were reset after the edit: disk holds `before` again, and the review host finds nothing changed since the turn.
const calls:string[]=[];
window.muster={subscribe:()=>()=>{},invoke:async(command:string,input:any)=>{
  calls.push(command);
  if(command==='files.chatEdit'||command==='files.read')return {path:input.path,text:before,truncated:false};
  if(command==='review.baselines')return [{runId:'run-1',chatId:'chat',folderId:'folder',treeSha:'tree-1',at:''}];
  if(command==='review.marks')return [];
  if(command==='review.fileDiff')return {path:'pricing.py',status:'unchanged',before,after:before,truncated:false,size:{before:before.length,after:before.length},beforeHash:'h',afterHash:'h',revision:'r',label:'Since the turn'};
  if(command==='review.changes')return {baseline:{runId:'run-1'},label:'',files:[],truncated:false};
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client'),{flushSync}=await import('react-dom');
const {FileChangeView,useFileReview}=await import('../src/renderer/components/FileDiffEditor');
const root=createRoot(document.getElementById('root')!);
const code=()=>Array.from(document.querySelectorAll('.fde-code')).map(el=>(el.textContent??'').trimEnd());
const waitFor=async(test:()=>boolean)=>{for(let i=0;i<200&&!test();i++)await delay(5);};
const patches=[{diff,adds:2,dels:2,before,after}];

// Spec: MUS-SPEC-08-1367C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1367c)
// Protected: complete inline diff
await check('an old edit card draws its stored before and after, not the file as it is today',async()=>{
  calls.length=0;
  flushSync(()=>root.render(<FileChangeView key="history" path="pricing.py" kind="update" target={{folderId:'folder',path:'pricing.py'}} edit={{chatId:'chat',itemId:'edit'}} patches={patches}/>));
  await waitFor(()=>document.querySelectorAll('.is-del').length>0||!!document.querySelector('.fde-note'));
  assert.equal(document.querySelectorAll('.fde-note').length,0,`no "could not be verified" fallback: ${document.querySelector('.fde-note')?.textContent??''}`);
  assert.equal(document.querySelectorAll('.is-del').length,2,'both removed lines');
  assert.equal(document.querySelectorAll('.is-add').length,2,'both added lines');
  assert.deepEqual(code(),['def parse_price(text):','def parse_price(text: str) -> float:','    return float(text.replace("$",""))','','','def apply_discount(price, percent):','def apply_discount(price: float, percent: float) -> float:','    return price - price*percent/100'],'the whole file as the edit left it, with the edit woven in');
  assert.equal(calls.filter(command=>command==='files.read'||command==='files.chatEdit').length,0,'today’s file is not read');
});

function LatestCard(){
  const reviewed=useFileReview({chatId:'chat',folderId:'folder',path:'pricing.py',enabled:true,running:false});
  return <FileChangeView path="pricing.py" kind="update" target={{folderId:'folder',path:'pricing.py'}} edit={{chatId:'chat',itemId:'edit'}} patches={patches} reviewed={reviewed}/>;
}
// Spec: MUS-SPEC-08-1367D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1367d)
// Protected: complete inline diff
await check('after the files are reset, the latest turn card shows the edit it made, not today’s file with no change',async()=>{
  calls.length=0;
  flushSync(()=>root.render(<LatestCard key="latest"/>));
  await waitFor(()=>calls.includes('review.fileDiff'));
  await waitFor(()=>document.querySelectorAll('.is-del').length>0);
  assert.equal(document.querySelectorAll('.is-del').length,2,`the edit's removed lines: ${code().join(' | ')}`);
  assert.equal(document.querySelectorAll('.is-add').length,2);
  assert.equal(document.querySelectorAll('.fde-head.is-actions').length,0,'no Keep all / Undo all for a change that is no longer on disk');
});
root.unmount();
process.exit(0);
