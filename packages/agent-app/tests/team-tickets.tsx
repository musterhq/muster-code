import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {test} from 'node:test';
const {parseHTML}=createRequire(import.meta.url)('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,localStorage:{getItem(){return null;},setItem(){}}});
const {TeamTickets}=await import('../src/renderer/components/TeamTickets');
const {nextAction}=await import('../src/renderer/teamTickets');

const base={projectId:'p',status:'todo',dependencies:[],acceptance:'',evidence:[],revision:1,createdAt:'',updatedAt:'',owner:{kind:'agent',id:'m1'},priority:2,artifacts:[],attempts:[],verification:null,permissionMode:null,budgetMinutes:null,blockedBy:null,ready:true,verificationStale:false,waitingChatId:null};
const tasks=[
 {...base,id:'t1',seq:1,title:'Check the invoice',state:'running',attempts:[{id:'a',chatId:'c1',runId:null,trigger:'user',startedAt:'',endedAt:null,status:'running',contextVersion:null}]},
 {...base,id:'t2',seq:2,title:'Check receipts',state:'running',attempts:[{id:'b',chatId:'c2',runId:null,trigger:'user',startedAt:'',endedAt:null,status:'running',contextVersion:null}]},
 {...base,id:'t3',seq:3,title:'Hold payment',state:'todo',dependencies:['t1'],ready:false},
 {...base,id:'t4',seq:4,title:'Review the comparison',state:'review',evidence:['Invoice comparison: 50 billed, 46 received'],artifacts:['reports/comparison.md'],verification:{kind:'review',notes:'Hold 4 chairs',reviewer:'Pip',verifiedAt:''},attempts:[{id:'c',chatId:'c4',runId:null,trigger:'user',startedAt:'',endedAt:'x',status:'completed',contextVersion:null}]},
] as any;
const members=[{id:'m1',name:'Mira',title:'Team lead'}] as any;
const lead={active:true,canEdit:true,canAdmin:true,canDispatch:true} as any, viewer={active:true,canEdit:false,canAdmin:false,canDispatch:false} as any;
const mount=(access:any,extra:any={})=>{document.body.innerHTML='<div id="root"></div>';const root=createRoot(document.getElementById('root')!);flushSync(()=>root.render(<TeamTickets projectId="p" tasks={tasks} members={members} access={access} onOpenTicket={()=>{}} onOpenChat={()=>{}} {...extra}/>));return root;};

// Spec: MUS-SPEC-12-1080A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1080a)
test('a team ticket shows its owner, parallel progress and the dependency it waits on',()=>{
 const root=mount(lead);
 const text=document.body.textContent!;
 assert.match(text,/Check the invoice/);assert.match(text,/Mira/);
 assert.match(text,/2 running in parallel/);
 assert.match(document.querySelector('[data-ticket="t3"]')!.textContent!,/Waiting on Check the invoice/);
 root.unmount();
});
// Spec: MUS-SPEC-12-1080B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1080b)
test('team ticket evidence lists documents, artifacts and review notes and opens the run chat',()=>{
 const chats:string[]=[];
 const root=mount(lead,{onOpenChat:(id:string)=>chats.push(id)});
 assert.equal(document.querySelector('[data-ticket="t3"] [aria-label="Show evidence"]'),null,'nothing recorded, so no evidence control');
 flushSync(()=>document.querySelector<HTMLButtonElement>('[data-ticket="t4"] [aria-label="Show evidence"]')!.click());
 const text=document.body.textContent!;
 assert.match(text,/Invoice comparison: 50 billed, 46 received/);assert.match(text,/reports\/comparison\.md/);assert.match(text,/Hold 4 chairs/);
 document.querySelector<HTMLButtonElement>('[data-evidence] [aria-label="Open run chat"]')!.click();
 assert.deepEqual(chats,['c4']);
 root.unmount();
});
// Spec: MUS-SPEC-12-1080C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1080c)
test('the next ticket action follows the real role and never offers a decision to a viewer',()=>{
 assert.equal(nextAction(tasks[3],lead)?.label,'Review');
 assert.equal(nextAction(tasks[3],viewer),null);
 assert.equal(nextAction(tasks[2],lead),null,'a ticket that waits on another has no action yet');
 const root=mount(viewer);
 assert.equal(document.querySelector('[data-ticket="t4"] [data-next-action]'),null);
 root.unmount();
 const again=mount(lead);
 assert.equal(document.querySelector('[data-ticket="t4"] [data-next-action]')!.textContent,'Review');
 again.unmount();
});
