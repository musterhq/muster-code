/** Muster Server web UI: the first-run checklist ticks itself from server state, differs by role, can be skipped and replayed,
 *  and a control that is off for a role says why in words (RoleReason). Driven through the real components on a fake server. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const storage=new Map<string,string>();
const localStorage={getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>{storage.set(k,v);},removeItem:(k:string)=>{storage.delete(k);}};
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,localStorage,
  requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout,
  ResizeObserver:class {observe(){} unobserve(){} disconnect(){}},
  getComputedStyle:()=>({getPropertyValue:()=>'',display:'block',transitionDuration:'0s',transitionDelay:'0s',animationName:'none'})});
Object.assign(window,{localStorage,setTimeout,clearTimeout});
(window.HTMLElement.prototype as any).scrollIntoView=function(){};

// A fake Muster Server: who is signed in, what the server says about them, and the workspace snapshot.
type Who={id:string;role:'owner'|'admin'|'member'|'viewer'};
let who:Who={id:'u-maya',role:'member'};
let mine:any[]=[{id:'p1',role:'editor',members:[{userId:'u-maya'},{userId:'u-leo'}]}];
let inbox:any[]=[{id:'i1',kind:'review',taskId:'t1',title:'Invoice 50/46'}];
let users:any[]=[{id:'u-maya'},{id:'u-leo'},{id:'u-ana'}];
let workers:any[]=[];
let tasks:any[]=[];
const TASKS=[{id:'t1',key:'RAG-1',title:'Invoice 50/46',status:'in_review',source:'paperclip',hosted:true,projectId:'p1'}];
const calls:string[]=[];
const serverInvoke=async(command:string)=>{
  calls.push(command);
  if(command==='server.projects.mine')return mine;
  if(command==='server.users.list')return users;
  if(command==='server.invites.list')return [];
  if(command==='server.workers.list')return workers;
  throw new Error(`unexpected ${command}`);
};
(window as any).muster={host:'web',subscribe(){return()=>{};},async invoke(command:string){
  if(command==='paperclip.snapshot')return {projects:[{id:'p1',name:'Payroll',status:'in_progress',description:'',source:'paperclip'}],tasks,goals:[],agents:[],runs:[],inbox};
  return undefined;
}};
(window as any).musterServer={ready:Promise.resolve(),info:()=>({user:{id:who.id,username:who.id,displayName:who.id,role:who.role,status:'active'},server:{version:'test',name:'Test'}}),invoke:serverInvoke,async signOut(){}};

const {createRoot}=await import('react-dom/client');
const act=async(fn:()=>unknown)=>{await fn();};
const {WelcomeChecklist,WelcomeTracker}=await import('../src/renderer/components/WelcomeChecklist');
const {RoleReason,gatedProps}=await import('../src/renderer/components/RoleReason');
const {markSeen,replayWelcome,resetWelcome}=await import('../src/renderer/welcome');
const {resetServerRole,useGate}=await import('../src/renderer/serverRole');
const {refreshWorkspace}=await import('../src/renderer/hubStore');
const {roleGate}=await import('../src/renderer/roleReasons');
const root=createRoot(document.getElementById('root')!);
const FALLBACK=<p id="fallback">Start a chat below.</p>;
const text=(sel:string)=>document.querySelector(sel)?.textContent?.trim()??null;
const titles=()=>[...document.querySelectorAll('.welcome-step .welcome-title')].map(e=>e.textContent!.replace(/, done$/,'').trim());
const doneTitles=()=>[...document.querySelectorAll('.welcome-step[data-done] .welcome-title')].map(e=>e.textContent!.replace(/, done$/,'').trim());
const buttons=()=>[...document.querySelectorAll('.welcome-step button')].map(e=>e.textContent!.trim());
async function signIn(next:Who,{projects=mine,inboxItems=inbox,withTickets=true}:{projects?:any[];inboxItems?:any[];withTickets?:boolean}={}){
  root.render(<div/>);await act(async()=>{await delay(30);});
  who=next;mine=projects;inbox=inboxItems;tasks=withTickets?TASKS:[];
  resetServerRole();resetWelcome();storage.clear();
  await refreshWorkspace(true);
  await act(async()=>{root.render(<><WelcomeTracker/><WelcomeChecklist fallback={FALLBACK}/></>);await delay(120);});
}
const click=async(el:Element|null)=>{assert.ok(el,'control exists');await act(async()=>{(el as HTMLElement).click();await delay(30);});};

import {check} from './dom-check.ts';
// Spec: MUS-SPEC-13-1296D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1296d)
await check('a reviewer sees the reviewer list, ticked from what they have opened, and Skip hides it until it is replayed with progress kept',async()=>{
  await signIn({id:'u-maya',role:'member'});
  assert.equal(text('#welcome-title'),'Getting started as a reviewer');
  assert.deepEqual(titles(),['Open your Inbox','Open a ticket waiting for you','Accept it or send it back']);
  assert.equal(text('.welcome-count'),'0 of 3 done');
  assert.deepEqual(buttons(),['Open Inbox','Open a ticket'],'the last step is the reviewer\'s decision, which no button on this card can make');
  assert.equal(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow'),'0');

  await act(async()=>{markSeen('inbox');await delay(20);});
  assert.deepEqual(doneTitles(),['Open your Inbox'],'opening the Inbox ticks it without touching the card');
  assert.equal(text('.welcome-count'),'1 of 3 done');
  assert.ok(document.querySelector('.welcome-step[data-next]')!.textContent!.includes('Open a ticket waiting for you'),'the next step is marked');

  await click(document.querySelector('.welcome-skip'));
  assert.ok(!document.getElementById('welcome-checklist'),'Skip hides the checklist');
  assert.ok(document.getElementById('fallback'),'the home page shows its ordinary hint instead');
  assert.match(storage.get('muster.welcome.v1.u-maya')??'',/"dismissed":true/,'skipped for good, per person');

  await act(async()=>{replayWelcome();await delay(20);});
  assert.ok(document.getElementById('welcome-checklist'),'Help › Welcome guide brings it back');
  assert.deepEqual(doneTitles(),['Open your Inbox'],'with what was already done still ticked');
});

// Spec: MUS-SPEC-13-1296E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1296e)
await check('the checklist stays the reviewer\'s after the last ticket is decided, and a project lead and a viewer each get their own',async()=>{
  await signIn({id:'u-maya',role:'member'});
  assert.equal(text('#welcome-title'),'Getting started as a reviewer');
  inbox=[];await act(async()=>{await refreshWorkspace(true);await delay(40);});
  assert.equal(text('#welcome-title'),'Getting started as a reviewer','the list does not re-sort under someone who just decided the last ticket');

  await signIn({id:'u-leo',role:'member'},{projects:[{id:'p1',role:'owner',members:[{userId:'u-leo'}]}],inboxItems:[]});
  assert.equal(text('#welcome-title'),'Getting started as a project lead');
  assert.deepEqual(titles(),['Open your project','Add a ticket','Add a teammate','Read a ticket’s result']);
  assert.deepEqual(doneTitles(),['Add a ticket'],'a ticket on the project is done, read from the workspace, not from a click');

  await signIn({id:'u-vic',role:'viewer'},{projects:[],inboxItems:[],withTickets:false});
  assert.equal(text('#welcome-title'),'Getting started as a viewer');
  assert.deepEqual(buttons(),[],'a viewer with no project has nothing to press');
  assert.match(text('.welcome-note')!,/view-only access/);
  assert.match(text('.welcome-step .welcome-hint')!,/Ask an admin to add you/,'the hint says who can help');
});

// Spec: MUS-SPEC-13-1296F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1296f)
await check('an admin\'s checklist reads people, workers and invites from the server, and a member never asks for admin-only lists',async()=>{
  calls.length=0;
  await signIn({id:'u-ana',role:'admin'},{projects:[{id:'p1',role:'owner',members:[]}],inboxItems:[]});
  assert.equal(text('#welcome-title'),'Getting started as an admin');
  assert.deepEqual(titles(),['Invite your team','Start a project','Add a worker','Connect a model']);
  assert.ok(doneTitles().includes('Invite your team'),'two other people on the server counts as invited');
  assert.ok(doneTitles().includes('Start a project'));
  assert.ok(!doneTitles().includes('Add a worker'),'no worker yet');
  assert.ok(buttons().includes('Add a worker'));
  assert.ok(calls.includes('server.workers.list')&&calls.includes('server.users.list'));

  calls.length=0;
  await signIn({id:'u-maya',role:'member'});
  assert.ok(!calls.includes('server.workers.list')&&!calls.includes('server.users.list'),'admin-only reads are not even asked of a member');
});

// Spec: MUS-SPEC-13-1295D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1295d)
await check('a control that is off keeps its place, stays focusable, and a note beside it says why and who can help',async()=>{
  const gate=roleGate('invite-people',{orgRole:'member',projectRole:null});
  root.render(<div><button id="invite" {...gatedProps(gate,'why-invite')}>Invite people</button><RoleReason gate={gate} id="why-invite"/><button id="ok" {...gatedProps(roleGate('invite-people',{orgRole:'admin',projectRole:null}))}>Invite people</button><RoleReason gate={roleGate('invite-people',{orgRole:'admin',projectRole:null})}/></div>);
  await act(async()=>{await delay(20);});
  const off=document.getElementById('invite')!;
  assert.equal(off.getAttribute('aria-disabled'),'true');
  assert.equal(off.hasAttribute('disabled'),false,'not removed from the tab order, so the reason can be read');
  assert.equal(off.getAttribute('aria-describedby'),'why-invite');
  assert.equal(document.getElementById('why-invite')!.textContent,'Only admins can invite people. Ask an admin.');
  assert.equal(off.getAttribute('title'),'Only admins can invite people. Ask an admin.');
  const on=document.getElementById('ok')!;
  assert.ok(!on.hasAttribute('aria-disabled')&&!on.hasAttribute('title')&&!on.hasAttribute('data-gated'),'an allowed control is untouched');
  assert.equal(document.querySelectorAll('[data-testid="role-reason"]').length,1,'nothing is shown for an allowed control');
});

// Spec: MUS-SPEC-13-1295E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1295e)
await check('a project the page has not been told about yet is never shown as view-only: the role is read once more, then followed',async()=>{
  const Probe=({id}:{id:string})=>{const gate=useGate('edit-project',id);return <p id={`gate-${id}`}>{gate.allowed?'on':gate.reason}</p>;};
  const reads=()=>calls.filter(c=>c==='server.projects.mine').length;
  await signIn({id:'u-maya',role:'member'});
  // The person has just created "p-new" (they own it); the roles were read before it existed.
  mine=[...mine,{id:'p-new',role:'owner',members:[]}];calls.length=0;
  const seen:string[]=[];
  const Watch=()=>{const gate=useGate('edit-project','p-new');seen.push(gate.allowed?'on':gate.reason!);return null;};
  await act(async()=>{root.render(<><Watch/><Probe id="p-new"/></>);await delay(60);});
  assert.deepEqual([...new Set(seen)],['on'],'never locked out of a project they just made, not even for one frame');
  assert.equal(reads(),1,'the roles are read again, once');
  // A project the server never names stays on (the server still refuses) and is not asked for again on every draw.
  calls.length=0;await act(async()=>{root.render(<Probe id="p-gone"/>);await delay(60);root.render(<><Probe id="p-gone"/><i/></>);await delay(60);});
  assert.equal(text('#gate-p-gone'),'on');assert.equal(reads(),1);
  // One that turns out to be view-only says so.
  mine=[...mine,{id:'p-view',role:'viewer',members:[]}];await act(async()=>{root.render(<Probe id="p-view"/>);await delay(60);});
  assert.match(text('#gate-p-view')!,/view-only access/);
});
root.unmount();
process.exit(0);
