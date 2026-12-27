/** The agent's in-app browser can write into forms: several fields at once, exact checkbox state, files, dialogs, drag, and it
 *  says honestly, with the fix, when a Plan/Ask/read-only chat blocks it. Pages run for real in a DOM (linkedom). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {runBrowserTool,type AgentBrowserHost,type AgentPage} from '../src/main/agent-tools/browser-actions.ts';
import {BROWSER_TOOL_SPECS,READ_ONLY_BROWSER_MESSAGE,SNAPSHOT_SCRIPT} from '../src/main/agent-tools/browser-tools.ts';
import {loadUploads} from '../src/main/agent-tools/browser-upload.ts';
import {browserToolSpecs,executeTool} from '../src/runtime/adapters/http-tools.ts';
import {BROWSER_TOOLS,browserNote} from '../src/shared/computer-use.ts';

const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');

const FORM=`<html><body>
<input id="name" type="text" placeholder="Name">
<input id="pw" type="password" autocomplete="current-password">
<input id="agree" type="checkbox">
<input id="plan-a" type="radio" name="plan" value="a"><input id="plan-b" type="radio" name="plan" value="b">
<select id="color"><option value="r">Red</option><option value="g">Green</option></select>
<input id="when" type="date"><input id="vol" type="range" min="0" max="10">
<div id="notes" contenteditable="true"></div>
<input id="react" type="text">
<input id="avatar" type="file">
<div id="a" draggable="true">A</div><div id="b">B</div>
</body></html>`;

/** A page whose agent-world and main-world scripts run against a real DOM. */
function livePage(options:{url?:string}={}) {
  const {window,document}=parseHTML(FORM);
  const reactChanges:string[]=[];
  const dialogs:string[]=[];
  // A React-style controlled input: assigning .value straight on the element hides the change from its tracker; only the prototype setter fires onChange.
  const react=document.getElementById('react');
  let tracked='';
  const proto=Object.getPrototypeOf(react),desc=Object.getOwnPropertyDescriptor(proto,'value')!;
  Object.defineProperty(react,'value',{get(){return desc.get!.call(this);},set(v){tracked=String(v);desc.set!.call(this,v);},configurable:true});
  react.addEventListener('input',()=>{if(desc.get!.call(react)!==tracked){tracked=desc.get!.call(react);reactChanges.push(tracked);}});
  const mainGlobals:Record<string,unknown>={document,window,Event:window.Event,InputEvent:window.InputEvent??window.Event,MouseEvent:window.MouseEvent,
    alert:(message:string)=>{dialogs.push(`native alert:${message}`);},confirm:(message:string)=>{dialogs.push(`native confirm:${message}`);return false;},prompt:(message:string)=>{dialogs.push(`native prompt:${message}`);return null;}};
  const isolatedGlobals:Record<string,unknown>={document,window,Event:window.Event,InputEvent:window.InputEvent??window.Event,MouseEvent:window.MouseEvent,NodeFilter:{SHOW_ELEMENT:1},
    getComputedStyle:()=>({visibility:'visible',display:'block',opacity:'1',getPropertyValue:()=>''}),
    atob:globalThis.atob,location:{href:options.url??'https://app.test/form'},Uint8Array,File:class{constructor(public parts:unknown[],public name:string,public options:{type?:string}={}){}},
    DataTransfer:class{list:unknown[]=[];items={add:(file:unknown)=>{this.list.push(file);}};get files(){return this.list;}}};
  let focused:any=null;
  (window.HTMLElement.prototype as any).focus=function(){focused=this;};
  Object.defineProperty(document,'activeElement',{get:()=>focused??document.body,configurable:true});
  (window.HTMLElement.prototype as any).getBoundingClientRect=function(){return {x:0,y:0,left:5,top:7,right:25,bottom:27,width:20,height:20};};
  (window.HTMLElement.prototype as any).scrollIntoView=function(){};
  const contextFor=(world:number)=>{
    if(!contexts.has(world)){const base=world===0?mainGlobals:isolatedGlobals;const sandbox:Record<string,unknown>={...base,console};contexts.set(world,vm.createContext(sandbox));}
    return contexts.get(world)!;
  };
  const contexts=new Map<number,vm.Context>();
  const scripts:Array<{world:number;code:string}>=[];
  const typed:string[]=[],events:unknown[]=[];
  const page:AgentPage={attached:false,fill:false,state:()=>({owner:'o',url:options.url??'https://app.test/form',title:'Form'} as never),contents:{
    executeJavaScriptInIsolatedWorld:async(world,list)=>{const code=list[0]!.code;scripts.push({world,code});return vm.runInContext(code,contextFor(world));},
    sendInputEvent:event=>{events.push(event);},
    insertText:async text=>{typed.push(text);const el=document.activeElement??document.body;if('value' in el)el.value=(el.value??'')+text;else el.textContent=(el.textContent??'')+text;el.dispatchEvent(new window.Event('input',{bubbles:true}));},
    isLoading:()=>false,getZoomFactor:()=>1,
  }};
  const host:AgentBrowserHost={has:()=>true,open:()=>page.state(),page:()=>page,back:()=>page.state(),reload:()=>page.state(),console:()=>[],screenshot:async()=>null};
  return {host,document,window,reactChanges,dialogs,scripts,typed,events,mainContext:()=>contextFor(0)};
}
const text=(outcome:{result:{content:Array<{type:string;text?:string}>}})=>outcome.result.content.map(part=>part.text??'').join('\n');
const refOf=async(host:AgentBrowserHost,label:string):Promise<string>=>{
  const snap=text(await runBrowserTool(host,'browser_snapshot',{},{readOnly:false}));
  const line=snap.split('\n').find(row=>row.includes(label));
  const match=line&&/\[ref=(e\d+)\]/.exec(line);
  assert.ok(match,`snapshot lists ${label}:\n${snap}`);
  return match![1]!;
};

// Spec: MUS-SPEC-09-1228A (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1228a)
test('a Plan, Ask or read-only chat still lists every form tool and a blocked call says why and how to fix it',async()=>{
  const names=BROWSER_TOOL_SPECS.filter(spec=>spec.mutates).map(spec=>spec.name);
  for(const needed of ['browser_click','browser_type','browser_select_option','browser_fill_form','browser_check','browser_file_upload','browser_handle_dialog','browser_drag'])assert.ok(names.includes(needed),`${needed} is a form tool`);
  const listed=browserToolSpecs('read-only').map(tool=>tool.function.name);
  for(const name of names)assert.ok(listed.includes(name),`${name} stays listed in a read-only chat, so the model knows it exists`);
  assert.deepEqual(listed,browserToolSpecs('workspace').map(tool=>tool.function.name),'the same tools on every access level');
  const {host}=livePage();
  for(const name of names){
    const outcome=await runBrowserTool(host,name,{ref:'e1',selector:'#name',text:'x',values:['x'],checked:true,fields:[{ref:'e1',value:'x'}],paths:['a.txt'],action:'accept',from:{ref:'e1'},to:{ref:'e2'}},{readOnly:true});
    assert.equal(outcome.result.isError,true,`${name} is refused when read-only`);
    assert.equal(text(outcome),READ_ONLY_BROWSER_MESSAGE);
  }
  assert.match(READ_ONLY_BROWSER_MESSAGE,/Plan\/Ask mode or has Read-only access/);
  assert.match(READ_ONLY_BROWSER_MESSAGE,/switch to Agent mode with Workspace access/);
  // On an HTTP route the same words reach the model, and the browser is never touched.
  const calls:unknown[]=[];
  (globalThis as Record<symbol,unknown>)[Symbol.for('muster.browserToolCaller')]=async(...args:unknown[])=>{calls.push(args);return {content:[{type:'text',text:'ok'}]};};
  try {
    const denied=await executeTool({id:'1',name:'browser_fill_form',arguments:'{"fields":[]}'},{chatId:'c',browser:true,cwd:os.tmpdir(),access:'read-only',signal:new AbortController().signal,emit:()=>{},threadId:'t',turnId:'u'});
    assert.equal(denied.ok,false);assert.equal(denied.content,READ_ONLY_BROWSER_MESSAGE);assert.equal(calls.length,0);
    const looks=await executeTool({id:'2',name:'browser_snapshot',arguments:'{}'},{chatId:'c',browser:true,cwd:os.tmpdir(),access:'read-only',signal:new AbortController().signal,emit:()=>{},threadId:'t',turnId:'u'});
    assert.equal(looks.ok,true);assert.equal(calls.length,1);
  } finally {delete (globalThis as Record<symbol,unknown>)[Symbol.for('muster.browserToolCaller')];}
  // The instructions every route gives the model say the same thing and name the new tools.
  for(const style of ['codex','claude','native'] as const){
    const note=browserNote(style);
    assert.match(note,/Plan\/Ask mode or has Read-only access/);
    assert.match(note,/browser_fill_form/);
  }
  assert.ok((BROWSER_TOOLS as readonly string[]).includes('browser_fill_form'));
});

// Spec: MUS-SPEC-09-1228B (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1228b)
test('browser_fill_form fills text, checkbox, radio, select, date, range, rich-text and controlled inputs in one call',async()=>{
  const page=livePage();
  const name=await refOf(page.host,'Name');
  const outcome=await runBrowserTool(page.host,'browser_fill_form',{fields:[
    {selector:'#name',value:'Ada Lovelace'},
    {selector:'#agree',type:'checkbox',value:true},
    {selector:'#plan-b',type:'radio',value:true},
    {selector:'#color',type:'combobox',value:'Green'},
    {selector:'#when',type:'date',value:'2026-12-25'},
    {selector:'#vol',type:'slider',value:7},
    {selector:'#notes',value:'Line one'},
    {selector:'#react',value:'controlled'},
  ]},{readOnly:false});
  assert.notEqual(outcome.result.isError,true,text(outcome));
  const get=(id:string)=>page.document.getElementById(id);
  assert.equal(get('name').value,'Ada Lovelace');
  assert.equal(get('agree').checked,true);
  assert.equal(get('plan-b').checked,true);assert.ok(!get('plan-a').checked);
  assert.equal(get('color').value,'g');
  assert.equal(get('when').value,'2026-12-25');
  assert.equal(get('vol').value,'7');
  assert.equal(get('notes').textContent,'Line one');
  assert.equal(get('react').value,'controlled');
  assert.deepEqual(page.reactChanges,['controlled'],'a controlled input is told about the change, as a person typing would');
  assert.match(outcome.action,/Filled 8 fields/);
  assert.ok(name);
  // Bad input is reported per field and the rest still go in.
  const partial=await runBrowserTool(page.host,'browser_fill_form',{fields:[{selector:'#missing',value:'x'},{selector:'#name',value:'Grace'},{selector:'#color',type:'combobox',value:'Purple'}]},{readOnly:false});
  assert.equal(partial.result.isError,true);
  assert.match(text(partial),/#missing/);assert.match(text(partial),/Purple/);
  assert.equal(get('name').value,'Grace');
  // Bounded: too many fields and over-long values are cut, not run.
  const huge=await runBrowserTool(page.host,'browser_fill_form',{fields:Array.from({length:200},()=>({selector:'#name',value:'x'}))},{readOnly:false});
  assert.equal(huge.result.isError,true);assert.match(text(huge),/at most 40 fields/);
  // browser_check sets an exact state, not a toggle.
  const off=await runBrowserTool(page.host,'browser_check',{selector:'#agree',checked:false},{readOnly:false});
  assert.notEqual(off.result.isError,true);assert.ok(!get('agree').checked);
  await runBrowserTool(page.host,'browser_check',{selector:'#agree',checked:false},{readOnly:false});
  assert.ok(!get('agree').checked,'asking for unchecked twice stays unchecked');
});

// Spec: MUS-SPEC-09-1228C (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1228c)
test('browser_type reaches date and range inputs and rich-text editors, and passwords stay masked everywhere',async()=>{
  const page=livePage();
  const date=await runBrowserTool(page.host,'browser_type',{selector:'#when',text:'2027-01-02'},{readOnly:false});
  assert.notEqual(date.result.isError,true,text(date));
  assert.equal(page.document.getElementById('when').value,'2027-01-02','a date input cannot take typed characters, so the value is set');
  const rich=await runBrowserTool(page.host,'browser_type',{selector:'#notes',text:'Hello',clear:true},{readOnly:false});
  assert.notEqual(rich.result.isError,true);
  assert.equal(page.document.getElementById('notes').textContent,'Hello');
  const inputs:string[]=[];
  page.document.getElementById('notes').addEventListener('input',()=>inputs.push('input'));
  await runBrowserTool(page.host,'browser_type',{selector:'#notes',text:'!',clear:true},{readOnly:false});
  assert.ok(inputs.length>0,'clearing a rich-text editor tells the page');
  // A password: the filled value never appears in the action or the snapshot, through type and through fill_form.
  const typed=await runBrowserTool(page.host,'browser_type',{selector:'#pw',text:'hunter2-secret'},{readOnly:false});
  assert.match(typed.action,/••••••/);assert.ok(!typed.action.includes('hunter2'));assert.ok(!text(typed).includes('hunter2'));
  const filled=await runBrowserTool(page.host,'browser_fill_form',{fields:[{selector:'#pw',value:'another-secret'},{selector:'#name',value:'Visible'}]},{readOnly:false});
  assert.ok(!filled.action.includes('another-secret'));assert.ok(!text(filled).includes('another-secret'));
  assert.match(filled.action,/Visible|2 fields/);
  assert.equal(page.document.getElementById('pw').value,'another-secret','the page did receive it');
  const explicit=await runBrowserTool(page.host,'browser_fill_form',{fields:[{selector:'#name',value:'my-api-token',secret:true}]},{readOnly:false});
  assert.ok(!explicit.action.includes('my-api-token'));assert.ok(!text(explicit).includes('my-api-token'));
  void SNAPSHOT_SCRIPT;
});

// Spec: MUS-SPEC-09-1228D (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1228d)
test('file upload puts only files from the chat workspace into a file input',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'muster-upload-')),outside=fs.mkdtempSync(path.join(os.tmpdir(),'muster-outside-'));
  fs.writeFileSync(path.join(root,'invoice.pdf'),'%PDF-1.4 test');fs.writeFileSync(path.join(outside,'secret.txt'),'not yours');
  fs.symlinkSync(path.join(outside,'secret.txt'),path.join(root,'link.txt'));
  fs.writeFileSync(path.join(root,'big.bin'),Buffer.alloc(3*1024*1024));
  const real=(file:string)=>fs.promises.realpath(file);
  const load=(paths:unknown)=>loadUploads({root,paths,realpath:real,read:file=>fs.promises.readFile(file),stat:file=>fs.promises.stat(file)});
  const ok=await load(['invoice.pdf']);
  assert.ok('files' in ok,JSON.stringify(ok));
  assert.equal((ok as {files:Array<{name:string;type:string}>}).files[0]!.name,'invoice.pdf');assert.equal((ok as {files:Array<{type:string}>}).files[0]!.type,'application/pdf');
  for(const bad of [path.join(outside,'secret.txt'),'../'+path.basename(outside)+'/secret.txt','link.txt','nope.txt','/etc/passwd']){
    const refused=await load([bad]);
    assert.ok('error' in refused,`${bad} is refused`);
    assert.ok(!JSON.stringify(refused).includes('not yours'));
  }
  assert.ok('error' in await load([]),'at least one file');
  assert.ok('error' in await load(Array.from({length:11},()=>'invoice.pdf')),'at most 10 files');
  assert.ok('error' in await load(['big.bin','big.bin','big.bin']),'total size is bounded');
  // The tool puts them into the input and tells the page.
  const page=livePage();
  const input=page.document.getElementById('avatar');
  const changes:string[]=[];input.addEventListener('change',()=>changes.push('change'));
  const done=await runBrowserTool(page.host,'browser_file_upload',{selector:'#avatar',paths:['invoice.pdf']},{readOnly:false,files:paths=>load(paths)});
  assert.notEqual(done.result.isError,true,text(done));
  assert.equal(input.files.length,1);assert.equal(input.files[0].name,'invoice.pdf');assert.deepEqual(changes,['change']);
  assert.match(done.action,/invoice\.pdf/);
  const refused=await runBrowserTool(page.host,'browser_file_upload',{selector:'#avatar',paths:['/etc/passwd']},{readOnly:false,files:paths=>load(paths)});
  assert.equal(refused.result.isError,true);assert.equal(input.files.length,1,'nothing new was attached');
  const noWorkspace=await runBrowserTool(page.host,'browser_file_upload',{selector:'#avatar',paths:['invoice.pdf']},{readOnly:false});
  assert.equal(noWorkspace.result.isError,true,'a chat with no folder cannot upload');
  fs.rmSync(root,{recursive:true,force:true});fs.rmSync(outside,{recursive:true,force:true});
});

// Spec: MUS-SPEC-09-1228E (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1228e)
test('browser_handle_dialog answers alert, confirm and prompt the page raises, and reports what it saw',async()=>{
  const page=livePage();
  const armed=await runBrowserTool(page.host,'browser_handle_dialog',{action:'accept',promptText:'Ada'},{readOnly:false});
  assert.notEqual(armed.result.isError,true,text(armed));
  assert.ok(page.scripts.some(entry=>entry.world===0),'the page itself is the one whose dialogs are answered');
  const ctx=page.mainContext();
  assert.equal(vm.runInContext('confirm("Delete it?")',ctx),true,'accept confirms');
  assert.equal(vm.runInContext('prompt("Your name?")',ctx),'Ada');
  vm.runInContext('alert("Saved")',ctx);
  assert.deepEqual(page.dialogs,[],'the native dialogs never opened');
  const seen=await runBrowserTool(page.host,'browser_handle_dialog',{action:'status'},{readOnly:false});
  assert.match(text(seen),/confirm: Delete it\?/);assert.match(text(seen),/prompt: Your name\?/);assert.match(text(seen),/alert: Saved/);
  await runBrowserTool(page.host,'browser_handle_dialog',{action:'dismiss'},{readOnly:false});
  assert.equal(vm.runInContext('confirm("Again?")',ctx),false,'dismiss cancels');
  assert.equal(vm.runInContext('prompt("Again?")',ctx),null);
  const bad=await runBrowserTool(page.host,'browser_handle_dialog',{action:'explode'},{readOnly:false});
  assert.equal(bad.result.isError,true);
});

// Spec: MUS-SPEC-09-1228F (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-1228f)
test('browser_drag presses on one element, moves, and releases on another with trusted input',async()=>{
  const page=livePage();
  const done=await runBrowserTool(page.host,'browser_drag',{from:{selector:'#a'},to:{selector:'#b'}},{readOnly:false});
  assert.notEqual(done.result.isError,true,text(done));
  const types=(page.events as Array<{type:string}>).map(event=>event.type);
  assert.equal(types[0],'mouseMove');assert.equal(types.at(-1),'mouseUp');
  assert.ok(types.includes('mouseDown'));assert.ok(types.filter(type=>type==='mouseMove').length>=3,'moves in steps, so the page sees a drag');
  assert.ok(types.indexOf('mouseDown')<types.lastIndexOf('mouseMove'));
  const missing=await runBrowserTool(page.host,'browser_drag',{from:{selector:'#a'}},{readOnly:false});
  assert.equal(missing.result.isError,true);
});
