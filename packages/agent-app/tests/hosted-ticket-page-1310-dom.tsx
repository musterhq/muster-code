/** The page of a hosted ticket in the web app: what was handed in, its files and cost, and the review a person makes there. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,
  localStorage:{getItem(){return null;},setItem(){}},requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout,
  ResizeObserver:class {observe(){} unobserve(){} disconnect(){}},
  getComputedStyle:()=>({getPropertyValue:()=>'',display:'block',transitionDuration:'0s',transitionDelay:'0s',animationName:'none'})});
(window.HTMLElement.prototype as any).getBoundingClientRect=function(){return {x:0,y:0,top:0,left:0,right:1000,bottom:4000,width:1000,height:4000};};
for(const [k,v] of [['offsetHeight',4000],['offsetWidth',1000],['clientHeight',4000],['clientWidth',1000]] as const)Object.defineProperty(window.HTMLElement.prototype,k,{configurable:true,get(){return v;}});
(window.HTMLElement.prototype as any).scrollTo=function(){};

const at=(m:number)=>new Date(Date.UTC(2026,11,26,9,m)).toISOString();
const base={id:'t1',key:'QC-1',title:'Read the receiving note',status:'in_review',priority:'medium',source:'local',hosted:true,projectId:'p1',parentId:null,goalId:null,assigneeId:'worker:w1',assigneeLabel:'receiving-1',createdAt:at(0),updatedAt:at(5),startedAt:at(1),completedAt:null,live:false,blockedByIds:[],origin:'You'};
const receipt=(runId:string,agent='receiving-1',outcome='completed')=>({id:`r:${runId}`,seq:null,source:'local',chatId:null,runId,taskId:'t1',projectId:'p1',trigger:'worker',agent,provider:null,model:'demo-model',tokens:{input:1200,cached:0,output:80,reasoning:0},costUsd:0.02,tools:[],files:null,tests:0,approvals:0,outcome,startedAt:at(1),endedAt:at(4),durationMs:1000,prevHash:'a'.repeat(64),hash:'b'.repeat(64)});
const file={id:'f1',name:'receiving.pdf',size:2048,sha256:'c'.repeat(64),contentType:'application/pdf',state:'stored',at:at(4)};
const turn=(over:object={})=>({id:'handin:3',author:{kind:'agent',id:'worker:w1',label:'receiving-1'},body:'',createdAt:at(4),runId:'lease-1',findings:[{source:'receiving note RN-7',key:'chairs received',value:'46'}],files:[file],...over});
const stage=(over:object={})=>({kind:'stage',id:'stage:t1:3',at:at(5),stage:{taskId:'t1',stage:0,stages:1,round:0,status:'awaiting',kind:'review',approver:{kind:'user'},approverName:'You',reviewChatId:null,history:[],updatedAt:at(5),feedback:null,reviewedRevision:3,...over}});
const detail=(over:any={})=>({task:{...base,...over.task},description:'',comments:over.comments??[turn()],runs:over.runs??[],addressee:null,composerNote:'Not sent from here.',subtasks:[],blocking:[],receipts:over.receipts??[receipt('lease-1')],cards:over.cards??[stage()],mentionable:[]});

let current:any,canDecide=true,fail:string|null=null;const sent:{command:string;input:any}[]=[];
(window as any).muster={host:'web',subscribe(){return()=>{};},async invoke(command:string,input:any){
  if(command==='paperclip.task')return current;
  if(command==='project.members.list')return {members:[],viewerGrant:{canDecide}};
  if(command==='project.tasks.decide'||command==='link.open'||command.startsWith('paperclip.file')){sent.push({command,input});if(fail)throw new Error(fail);return {saved:true,fileName:'receiving.pdf'};}
  return undefined;
}};
const {createRoot}=await import('react-dom/client');
const {TaskView}=await import('../src/renderer/components/HubTask');
let root=createRoot(document.getElementById('root')!);
const snapshot={projects:[{id:'p1',name:'Quarterly close',status:'in_progress',description:'',source:'local'}],tasks:[base],goals:[],agents:[{id:'worker:w1',name:'receiving-1',source:'local',status:'idle'}],runs:[],inbox:[]};
const show=async(next:any)=>{root.unmount();root=createRoot(document.getElementById('root')!);current=next;sent.length=0;fail=null;root.render(<TaskView taskId="t1" snapshot={snapshot as any} onOpenTask={()=>{}} onOpenAgent={()=>{}}/>);await delay(250);};
const card=()=>document.querySelector('.gov-card') as HTMLElement;
const button=(name:string,from:ParentNode=document)=>[...from.querySelectorAll('button')].find(b=>b.textContent!.trim()===name) as HTMLButtonElement|undefined;
const press=async(b:HTMLButtonElement|undefined)=>{assert.ok(b,'the button is there');assert.ok(!b!.disabled,'the button is on');b!.dispatchEvent(new window.Event('click',{bubbles:true}));await delay(60);};
const type=async(text:string)=>{const f=card().querySelector('textarea') as any;f.value=text;const props=f[Object.keys(f).find(k=>k.startsWith('__reactProps'))!];props.onChange({target:f,currentTarget:f});await delay(40);};

// Spec: MUS-SPEC-13-1310V (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310v)
await check('A hosted ticket shows the values, files and cost of what was handed in, calls it attempts, and approves the revision on screen',async()=>{
  await show(detail());
  const table=document.querySelector('.ws-findings table')!;
  assert.deepEqual([...table.querySelectorAll('td')].map(c=>c.textContent),['receiving note RN-7','chairs received','46'],'what was found is a table, not a line of syntax');
  const message=document.querySelector('.ws-message')!;
  assert.ok(message.querySelector('.work-file')?.textContent!.includes('receiving.pdf'),'the file is under the turn that handed it in');
  assert.ok(message.querySelector('.ws-receipt'),'so is what it cost');
  const text=document.body.textContent!;
  assert.doesNotMatch(text,/ran a turn|\bRuns?\b|No runs|Finding:|#null/,'no word for something this server does not have');
  assert.deepEqual([...document.querySelectorAll('[role="tab"]')].map(t=>t.textContent),['Properties','Activity'],'no Runs tab');
  assert.match(document.querySelector('.task-evidence')!.textContent!,/1 attempt.*receiving-1.*Handed in/,'the evidence box counts attempts');
  assert.ok(![...document.querySelectorAll('.ws-message button')].some(b=>/helpful|vote/i.test(b.getAttribute('aria-label')??'')),'a worker’s turn has no votes');
  assert.equal(card().getAttribute('aria-label'),'Review','one review needs no count');
  await press(button('Approve',card()));
  assert.deepEqual(sent,[{command:'project.tasks.decide',input:{projectId:'p1',id:'t1',decision:'approve',revision:3}}]);
  await show(detail());assert.equal(button('Request changes',card())!.disabled,true,'sending back needs a reason');
  await type('Count the chairs again');await press(button('Request changes',card()));
  assert.deepEqual(sent[0]!.input,{projectId:'p1',id:'t1',decision:'request_changes',note:'Count the chairs again',revision:3});
  // A file opens and saves from here; removing it is for people who may edit.
  await press(document.querySelector('[aria-label="Save receiving.pdf to Downloads"]') as any);
  assert.deepEqual(sent.at(-1),{command:'paperclip.file.save',input:{id:'f1',sha256:file.sha256}});
  assert.ok(document.querySelector('[aria-label="Remove receiving.pdf"]'));
  canDecide=false;await show(detail());assert.ok(!document.querySelector('[aria-label="Remove receiving.pdf"]'));canDecide=true;
});

// Spec: MUS-SPEC-13-1310W (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310w)
await check('Whoever may not decide a hosted ticket reads why, a run that did not finish can only be tried again, and an approved ticket says who approved it and what they checked',async()=>{
  for(const why of ['You did this work, so someone else has to check it.','You have view-only access to this project, so someone who can edit it decides.']){
    await show(detail({cards:[stage({locked:why,approverName:'someone else'})]}));
    assert.ok(card().querySelector('[data-testid="role-reason"]')!.textContent!.includes(why));
    assert.ok(!card().querySelector('textarea')&&!button('Approve',card())&&!button('Request changes',card()),'and nothing to press');
  }
  await show(detail({comments:[turn({findings:undefined,files:undefined,body:'Could not finish: the provider has no credit left.'})],cards:[stage({problem:'The provider refused it: no credit left.'})]}));
  assert.ok(!button('Approve',card()),'there is no result to approve');
  await press(button('Try again',card()));
  assert.equal(sent[0]!.input.decision,'request_changes');assert.equal(sent[0]!.input.revision,3);assert.ok(sent[0]!.input.note);
  await show(detail({task:{status:'done'},cards:[stage({status:'approved',approverName:'lea',feedback:'Compared RN-7 with the order.',history:[{stage:0,kind:'review',decision:'changes_requested',by:'lea',note:'Count again',at:at(3),round:1}]})]}));
  assert.match(card().textContent!,/Approved.*by lea.*Compared RN-7 with the order\./);
  assert.match(card().textContent!,/1 earlier decision.*Count again/,'what was sent back stays readable');
  assert.ok(!button('Approve',card()));
  // Nothing handed in: said, not blank. A lost attempt keeps its worker's name.
  await show(detail({task:{status:'todo'},comments:[],receipts:[],cards:[]}));
  assert.match(document.querySelector('.task-evidence')!.textContent!,/0 attempts.*Nothing handed in yet\./);
  await show(detail({comments:[],receipts:[receipt('lease-0','orders-1','interrupted')],cards:[]}));
  assert.match(document.querySelector('.task-evidence')!.textContent!,/orders-1.*interrupted/,'an attempt by an earlier worker is not shown under the current one');
});

// Spec: MUS-SPEC-13-1310X (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310x)
await check('Where tickets disagree the review names both values, and approving records which value stands with the reason',async()=>{
  const conflicts=[{source:'receiving note RN-7',key:'chairs received',value:'46',others:[{value:'50',tickets:['Check the order']}]}];
  await show(detail({cards:[stage({conflicts})]}));
  assert.match(card().textContent!,/Tickets disagree on chairs received\. This one reports 46 from receiving note RN-7\. “Check the order” reports 50\./);
  assert.equal(button('Approve',card())!.disabled,true,'a reason comes first');
  await type('the note is signed\nby the warehouse');await press(button('Approve',card()));
  assert.deepEqual(sent[0]!.input,{projectId:'p1',id:'t1',decision:'approve',revision:3,note:'Resolution: receiving note RN-7 | chairs received = 46 because the note is signed by the warehouse'});
  await show(detail({cards:[stage({conflicts})]}));
  await type('Use the signed note');await press(button('Request changes',card()));
  assert.equal(sent[0]!.input.note,'Use the signed note','sending back carries the plain note');
  await show(detail({cards:[stage({conflicts,locked:'You did this work, so someone else has to check it.'})]}));
  assert.match(card().textContent!,/reports 50/,'whoever may not decide still sees the disagreement');
  assert.ok(!/Approving keeps/.test(card().textContent!));
});

// Spec: MUS-SPEC-13-1311P (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311p)
await check('A hosted ticket opened in the desktop app offers the way to where it is decided, and no control that cannot work there',async()=>{
  const remote={source:'paperclip',assigneeId:'worker:w1'},decideAt={url:'https://team.example/?project=p1&ticket=t1',server:'Close team'};
  const controls=()=>[...document.querySelectorAll('.ws-composer textarea, [contenteditable="true"], select, [aria-haspopup="listbox"], [aria-label="Priority"], [aria-label="Assignee"]')].filter(e=>!(e as any).disabled&&e.getAttribute('contenteditable')!=='false');
  await show({...detail({task:{...remote,hosted:false}}),composerNote:undefined});
  assert.ok(controls().length>0,'the controls exist for a server that takes them, so their absence below means something');
  await show({...detail({task:remote,cards:[stage({decideAt})]}),composerNote:undefined});
  assert.match(card().textContent!,/Approve it or send it back on Close team, signed in as yourself in your browser\./);
  assert.ok(!card().querySelector('textarea')&&!button('Approve',card())&&!button('Request changes',card()),'nothing here pretends to decide');
  await press(button('Decide on Close team',card()));
  assert.deepEqual(sent,[{command:'link.open',input:{url:decideAt.url}}]);
  assert.deepEqual(controls().map(e=>e.outerHTML.slice(0,120)),[],'no comment box, assignee or priority control');
  await show(detail({task:remote,cards:[stage({decideAt,problem:'The provider refused it: no credit left.'})]}));
  assert.match(card().textContent!,/Send it back to try again on Close team/);
  await show(detail({task:{...remote,status:'done'},cards:[stage({status:'approved',approverName:'lea',decideAt})]}));
  assert.ok(!button('Decide on Close team',card()),'a decided ticket asks for nothing');
});

// Spec: MUS-SPEC-13-1310Y (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310y)
await check('A task on this computer keeps its runs, its votes and a decision without a revision',async()=>{
  await show(detail({task:{hosted:false},comments:[turn({findings:undefined,files:undefined,body:'Done.'})]}));
  assert.ok([...document.querySelectorAll('[role="tab"]')].some(t=>/^Runs/.test(t.textContent!)));
  assert.equal(document.querySelector('.task-evidence header small')!.textContent, '0 runs · 1 receipt');
  assert.equal(card().getAttribute('aria-label'),'Review 1 of 1');
  await press(button('Approve',card()));
  assert.deepEqual(sent.at(-1)!.input,{projectId:'p1',id:'t1',decision:'approve'});
});
root.unmount();
process.exit(0);
