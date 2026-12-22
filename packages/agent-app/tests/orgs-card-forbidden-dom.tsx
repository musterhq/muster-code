/** Settings › Organisations for a hosted member whose role may not run orgs.* (the server answers 403 'forbidden'):
 *  a calm "not part of your role" note, never the raw refusal and never an alert. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {check} from './dom-check.ts';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,
  localStorage:{getItem(){return null;},setItem(){}},requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout,
  ResizeObserver:class {observe(){} unobserve(){} disconnect(){}},
  getComputedStyle:()=>({getPropertyValue:()=>'',display:'block',transitionDuration:'0s',transitionDelay:'0s',animationName:'none'})});
let mode:'forbidden'|'broken'='forbidden';
(window as any).muster={subscribe(){return()=>{};},async invoke(command:string){
  if(command==='orgs.list'){
    if(mode==='forbidden')throw Object.assign(new Error('Your role (member) cannot run orgs.list; it needs admin or higher.'),{code:'forbidden'});
    throw new Error('Server unreachable');
  }
  return undefined;}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const {OrgsCard}=await import('../src/renderer/components/OrgsCard');
const until=async(cond:()=>boolean)=>{for(let i=0;i<100&&!cond();i++)await delay(10);assert.ok(cond(),'condition');};
// Spec: MUS-SPEC-12-1245A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1245a)
await check('a member refused by the role check sees the Organisations card as not part of their role, not the raw refusal', async () => {
  const root=createRoot(document.getElementById('root')!);
  root.render(<OrgsCard/>);
  await until(()=>/Not part of your role/.test(document.body.textContent??''));
  assert.doesNotMatch(document.body.textContent??'',/cannot run orgs\.list|needs admin|HTTP 403/i,'no raw refusal');
  assert.equal(document.querySelector('[role="alert"]'),null,'it is a note, not an alert');
  root.unmount();
});
await check('a real failure of the same read still shows its error', async () => {
  mode='broken';
  document.getElementById('root')!.innerHTML='';
  const root=createRoot(document.getElementById('root')!);
  root.render(<OrgsCard/>);
  await until(()=>!!document.querySelector('[role="alert"]'));
  assert.match(document.querySelector('[role="alert"]')!.textContent??'',/unreachable/i);
  root.unmount();
});
console.log('orgs-card-forbidden-dom ok');
process.exit(0);
