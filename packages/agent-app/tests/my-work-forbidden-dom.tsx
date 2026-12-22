/** A hosted member's role may not run orgs.* (the server answers 403 'forbidden'). My work says it is not part of that role instead of an error,
 *  offers no Retry, the sidebar stays out, and the runtime events do not make the renderer ask again. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {check} from './dom-check.ts';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
window.document.oninput=null;
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,
  localStorage:{getItem(){return null;},setItem(){}},requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout,
  ResizeObserver:class {observe(){} unobserve(){} disconnect(){}},
  getComputedStyle:()=>({getPropertyValue:()=>'',display:'block',transitionDuration:'0s',transitionDelay:'0s',animationName:'none'})});
Object.defineProperty(window.document,'visibilityState',{get(){return 'visible';}});
let reads=0;
const listeners=new Set<(event:any)=>void>();
(window as any).muster={subscribe(listener:(event:any)=>void){listeners.add(listener);return()=>{listeners.delete(listener);};},async invoke(command:string){
  if(command==='orgs.work'){reads++;throw Object.assign(new Error('Your role (member) cannot run orgs.work; it needs admin or higher.'),{code:'forbidden'});}
  return undefined;}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const {MyWorkPage}=await import('../src/renderer/components/MyWorkPage');
const {OrgSidebar}=await import('../src/renderer/components/OrgSidebar');
const until=async(cond:()=>boolean)=>{for(let i=0;i<100&&!cond();i++)await delay(10);assert.ok(cond(),'condition');};
const root=createRoot(document.getElementById('root')!);
// Spec: MUS-SPEC-12-1244A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1244a)
await check('a member refused by the role check sees My work as not part of their role, with no error, no Retry and no repeat reads', async () => {
  root.render(<><OrgSidebar/><MyWorkPage/></>);
  await until(()=>/Not part of your role/.test(document.body.textContent??''));
  const text=document.body.textContent??'';
  assert.doesNotMatch(text,/could not be read|cannot run orgs\.work|HTTP 403/i,'no error is shown');
  assert.equal([...document.querySelectorAll('button')].some(b=>/retry/i.test(b.textContent??'')),false,'nothing to retry');
  assert.equal(document.querySelector('.org-nav'),null,'the organisations block stays out of the sidebar');
  for(const type of ['projectsWorkspaceChanged','checkoutChanged'])for(const listener of listeners)listener({type});
  await delay(700);
  assert.equal(reads,1,'the refusal is read once, not on every workspace event');
});
console.log('my-work-forbidden-dom ok');
process.exit(0);
