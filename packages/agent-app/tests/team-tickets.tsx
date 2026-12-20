import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {test} from 'node:test';
const {parseHTML}=createRequire(import.meta.url)('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const calls:{command:string;input:any}[]=[];
let detailFor:(id:string)=>any=()=>null;
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,localStorage:{getItem(){return null;},setItem(){}}});
(window as any).muster={subscribe(){return()=>{};},async invoke(command:string,input:any){calls.push({command,input});if(command==='paperclip.task')return detailFor(input.id);throw Error('unexpected '+command);}};
const {TicketStrip,TicketProgress}=await import('../src/renderer/components/TeamTickets');
const {summarize,waitingOn,nextAction,viewerCan,progressText}=await import('../src/renderer/teamTickets');
const {hubRoute}=await import('../src/renderer/hubStore');
const {getState}=await import('../src/renderer/store');

const t=(id:string,key:string,status:string,extra:any={})=>({id,key,title:'Ticket '+key,status,priority:'medium',source:'local',projectId:'p',parentId:null,goalId:null,assigneeId:'member:m1',assigneeLabel:'Mira',createdAt:'',updatedAt:'',startedAt:null,completedAt:null,live:status==='in_progress',blockedByIds:[],origin:null,...extra}) as any;
const tasks=[t('t1','OSS-1','in_progress'),t('t2','OSS-2','in_progress'),t('t3','OSS-3','todo',{blockedByIds:['t1']}),t('t4','OSS-4','in_review'),
 t('t5','OSS-5','todo',{blockedByIds:['gone']}),t('t6','OSS-6','cancelled'),t('t7','OSS-7','todo',{blockedByIds:['t6']}),t('t8','OSS-8','done')];
const byId=new Map(tasks.map((x:any)=>[x.id,x]));
const roster=[{id:'m1',name:'Mira',kind:'agent',title:'Team lead',avatar:'frog'}] as any;
const mount=(node:React.ReactElement)=>{document.body.innerHTML='<div id="root"></div>';const root=createRoot(document.getElementById('root')!);flushSync(()=>root.render(node));return root;};
const strip=(task:any,extra:any={})=><TicketStrip task={task} tasks={byId} roster={roster} agents={[]} canDecide onOpenTicket={()=>{}} onNavigate={()=>{}} {...extra}/>;

// Spec: MUS-SPEC-12-1080A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1080a)
test('a team ticket shows its owner, parallel progress and the dependency it waits on',()=>{
 assert.equal(progressText(summarize(tasks.slice(0,1))),'1 running · 0 of 1 done');
 assert.match(progressText(summarize(tasks)),/^2 running in parallel/);
 const root=mount(<TicketProgress tasks={tasks}/>);
 assert.match(document.body.textContent!,/2 running in parallel/);root.unmount();
 const waits=(id:string)=>waitingOn(byId.get(id)!,byId);
 assert.deepEqual(waits('t3').known.map((x:any)=>x.key),['OSS-1']);
 assert.equal(waits('t5').unknown,1,'a dependency off the loaded page is still unmet, as in the runtime');
 assert.deepEqual(waits('t7').known.map((x:any)=>x.key),['OSS-6'],'a cancelled dependency never satisfies the task, as in the runtime');
 assert.equal(waits('t8').known.length+waits('t8').unknown,0);
 const r=mount(strip(tasks[2]));
 assert.match(document.body.textContent!,/Mira/);assert.match(document.body.textContent!,/Waiting on OSS-1/);
 r.unmount();
 const off=mount(strip(tasks[4]));assert.match(document.body.textContent!,/Waiting on another ticket/);off.unmount();
 const own=mount(strip({...tasks[0],assigneeId:'member:ghost',assigneeLabel:'Ghost'}));
 assert.equal(document.querySelector('img'),null,'an owner missing from the roster gets no borrowed avatar');own.unmount();
 const known=mount(strip(tasks[0]));assert.ok(document.querySelector('img'),'a roster member shows their own avatar');known.unmount();
});

// Spec: MUS-SPEC-12-1080B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1080b)
test('team ticket evidence lists documents and work products, opens the run chat and closes the board first',async()=>{
 detailFor=id=>({task:t(id,'OSS-4','in_review'),description:'',comments:[],runs:[{id:'r1',agentId:'member:m1',status:'succeeded',chatId:'chat-9'}],receipts:[],subtasks:[],blocking:[],mentionable:[{id:'m1',name:'Mira'}],
  cards:[{kind:'document',id:'d',at:'',key:'plan',title:'Invoice comparison',format:'markdown',body:'',revision:2,revisions:[]},{kind:'workproduct',id:'w',at:'',type:'artifact',title:'Hold letter',status:'ready',provider:null,url:null,summary:''}]});
 calls.length=0;
 const events:string[]=[];
 const root=mount(strip(tasks[3],{onNavigate:()=>events.push('close'),onOpenTicket:()=>events.push('ticket')}));
 assert.equal(calls.length,0,'nothing is fetched until the evidence is opened');
 flushSync(()=>document.querySelector<HTMLButtonElement>('[aria-label="Show evidence"]')!.click());
 await new Promise(r=>setTimeout(r,20));
 assert.equal(calls.filter(c=>c.command==='paperclip.task').length,1);
 const text=document.body.textContent!;
 assert.match(text,/Invoice comparison/);assert.match(text,/Hold letter/);assert.doesNotMatch(text,/Run 1/);
 const before=getState().activeChatId;
 document.querySelector<HTMLButtonElement>('[aria-label="Open Mira run chat"]')!.click();
 await new Promise(r=>setTimeout(r,20));
 assert.equal(events[0],'close','the board closes before the source opens');
 assert.equal(getState().activeChatId,'chat-9');assert.notEqual(before,'chat-9');
 document.querySelector<HTMLButtonElement>('[aria-label="Open run details"]')!.click();
 assert.equal(hubRoute().page,'run');assert.equal(events.filter(e=>e==='close').length,2);
 root.unmount();
 const idle=mount(strip(t('t9','OSS-9','todo')));assert.equal(document.querySelector('[aria-label="Show evidence"]'),null,'a ticket nobody has worked on has no evidence control');idle.unmount();
});

// Spec: MUS-SPEC-12-1080C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1080c)
test('the next ticket action follows the authenticated viewer and denies when unknown',()=>{
 const people=[{id:'p1',name:'Anika Shah (@anika)',kind:'person',role:'editor',revokedAt:null},{id:'p2',name:'Vik (@vik)',kind:'person',role:'viewer',revokedAt:null},{id:'local',name:'You',kind:'person',role:'owner',revokedAt:null}] as any;
 const access={p1:{active:true,canEdit:true,canAdmin:false,canDispatch:true},p2:{active:true,canEdit:false,canAdmin:false,canDispatch:false},local:{active:true,canEdit:true,canAdmin:true,canDispatch:true}} as any;
 const as=(viewer:any)=>viewerCan(people,access,viewer);
 assert.equal(as({hosted:false,user:null}),true,'the desktop owner');
 assert.equal(as({hosted:true,user:null}),false,'hosted without a signed-in person never falls back to the local owner');
 assert.equal(as({hosted:true,user:{id:'a',username:'anika',role:'member'}}),false,'a matching label proves nothing');
 const editor = {hosted:true,user:{id:'a',username:'anika',role:'member'}};
 assert.equal(viewerCan(people,access,editor,{userId:'b',canDecide:true}),false,'no stale grant from a different session');
 assert.equal(viewerCan(people,access,editor,{userId:'a',canDecide:true}),true);
 assert.equal(viewerCan(people,access,editor,{userId:'a',canDecide:false}),false);
 assert.equal(as({hosted:true,user:{username:'vik',role:'member'}}),false);
 assert.equal(as({hosted:true,user:{username:'nobody',role:'member'}}),false,'not on the roster: deny');
 assert.equal(as({hosted:true,user:{username:'anika',role:'viewer'}}),false,'an organisation viewer never decides');
 assert.equal(as({hosted:true,user:{username:'root',role:'admin'}}),false);
 assert.equal(nextAction(tasks[3],true)?.label,'Review');assert.equal(nextAction(tasks[3],false),null);
 assert.equal(nextAction(tasks[2],true),null,'waiting tickets have no decision yet');
 const gone=mount(strip(tasks[3],{canDecide:false}));assert.equal(document.querySelector('[data-next-action]'),null);gone.unmount();
 const open=[] as string[];
 const lead=mount(strip(tasks[3],{onOpenTicket:(id:string)=>open.push(id)}));
 document.querySelector<HTMLButtonElement>('[data-next-action]')!.click();assert.deepEqual(open,['t4']);lead.unmount();
});
