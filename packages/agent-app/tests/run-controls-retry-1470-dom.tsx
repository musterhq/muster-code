/** Project-wide Cancel retried after a lost reply: the same requestId goes again and a replayed answer reports what was done. Stubbed bridge. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {check} from './dom-check.ts';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,
  localStorage:{getItem(){return null;},setItem(){}},requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout});
const sent:any[]=[];let drop=true;
(window as any).muster={subscribe(){return()=>{};},async invoke(command:string,input:any){
  sent.push({command,input});
  if(drop){drop=false;throw new Error('The connection to the server was lost.');}
  const replay=sent.filter(s=>s.input.requestId===input.requestId).length>1;
  return {state:'running',changed:!replay,cancelled:2,inFlight:0,restarted:0};
}};
const {createRoot}=await import('react-dom/client');
const {RunControls}=await import('../src/renderer/components/ProjectHostedWork');
const t=(id:string,state:string)=>({id,state,title:id});
const work:any={tasks:{items:[t('a','todo'),t('b','todo')]},capacity:{you:{canControl:true},runPaused:false}};
const root=createRoot(document.getElementById('root')!);
root.render(<RunControls work={work} projectId="p1" onChanged={()=>{}}/>);await delay(50);
const button=(re:RegExp)=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(b=>re.test(b.textContent!.trim()));
const click=async(re:RegExp)=>{const b=button(re);assert.ok(b,`button ${re}`);b!.click();await delay(50);};
const cancel=async()=>{await click(/^Cancel open tickets…$/);await click(/^Cancel 2 open tickets$/);};
// Spec: MUS-SPEC-13-1470A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1470a)
await check('If the connection drops during a project-wide Cancel or Restart, pressing it again resends the same request, and a replayed answer reports what was done instead of saying nothing was open',async()=>{
  await cancel();
  assert.match(document.querySelector('[role="alert"]')!.textContent!,/connection/);
  await cancel();
  assert.equal(sent.length,2);
  assert.equal(sent[1].input.requestId,sent[0].input.requestId,'the retry resends the same request');
  assert.equal(document.querySelector('[role="status"]')!.textContent,'Cancelled 2 open tickets.');
  await cancel();
  assert.notEqual(sent[2].input.requestId,sent[0].input.requestId,'after a success the next press is a new request');
});
root.unmount();
