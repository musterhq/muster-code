import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {test} from 'node:test';
const {parseHTML}=createRequire(import.meta.url)('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,localStorage:{getItem(){return null;},setItem(){}}});
const {GroupThread,GROUP_THREAD_WINDOW,threadDepths}=await import('../src/renderer/components/GroupThread');
type Row={id:string;chatId:string;kind:'user'|'assistant'|'notice';text:string;createdAt:string;data:Record<string,unknown>};
const row=(id:string,kind:Row['kind'],text:string,data:Record<string,unknown>={}):Row=>({id,chatId:'main',kind,text,createdAt:'',data:{groupRequestId:'g1',...data}});
const mount=(items:readonly Row[],props:Partial<React.ComponentProps<typeof GroupThread>>={})=>{
  const root=createRoot(document.getElementById('root')!);
  flushSync(()=>root.render(<GroupThread items={items as never} requestId="g1" {...props}/>));
  return root;
};
const open=()=>flushSync(()=>document.querySelector<HTMLButtonElement>('.group-thread-trigger')!.click());
const lead={agentName:'Lead',agentMemberId:'m-lead',taskId:'t-root'};
const longName='Extremely-'.repeat(40)+'Long Reviewer';
const hierarchy=[
  row('u','user','Ship the importer'),
  row('d','assistant','Splitting into parser and review',{...lead,groupStage:'delegate'}),
  row('w','notice','Mira started work on parser',{agentName:'Mira',agentMemberId:'m-mira',taskId:'t-child',parentTaskId:'t-root',parentAgentName:'Lead',groupStage:'working'}),
  row('b','notice','Parser blocked',{agentName:longName,agentMemberId:'m-long',taskId:'t-grand',parentTaskId:'t-child',parentAgentName:'Mira',groupStage:'blocked',groupProblem:'Needs fixture access'}),
  row('r','notice','Review requested',{taskId:'t-child',groupStage:'review',sourceChatId:'review-run'}),
  row('a','assistant','Parser done',{agentName:'Mira',agentMemberId:'m-mira',taskId:'t-child',parentTaskId:'t-root',parentAgentName:'Lead',groupStage:'answer'}),
  row('s','assistant','All parts merged',{...lead,groupStage:'summary'}),
];

// Spec: MUS-SPEC-12-1064J (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064j)
test('group thread shows real parent to child handoffs, live status and the lead conclusion',()=>{
  const agents:string[]=[],tasks:string[]=[];
  const root=mount(hierarchy,{onAgent:id=>agents.push(id),onTask:id=>tasks.push(id)});
  const trigger=document.querySelector('.group-thread-trigger')!.textContent!;
  assert.match(trigger,/3 replies/);
  assert.match(trigger,/1 blocked/);
  assert.doesNotMatch(trigger,/concluded/,'a lead reply cannot close an unresolved blocker');
  assert.doesNotMatch(document.body.textContent!,/Parser done/,'collapsed thread does not mount hidden messages');
  open();
  const rows=[...document.querySelectorAll('.group-thread-row')];
  assert.equal(rows.length,6,'only real timeline items render; nothing synthetic');
  assert.deepEqual(rows.map(r=>r.getAttribute('data-depth')),[null,'1','2','1','1',null]);
  assert.match(rows[1]!.textContent!,/Lead.*Mira.*Working/);
  assert.match(rows[2]!.textContent!,/Blocked/);
  assert.match(rows[2]!.textContent!,/Needs fixture access/);
  assert.match(rows[3]!.textContent!,/In review.*Open review run/);
  assert.match(rows[4]!.textContent!,/Returned/);
  assert.match(document.querySelector('.group-thread-conclusion')!.textContent!,/Lead conclusion.*Lead/);
  [...document.querySelectorAll<HTMLButtonElement>('.group-thread-agent')].find(b=>b.textContent===longName)!.click();
  document.querySelectorAll<HTMLButtonElement>('button.group-thread-stage')[2]!.click();
  assert.deepEqual(agents,['m-long']);
  assert.deepEqual(tasks,['t-grand']);
  root.unmount();
});

// Spec: MUS-SPEC-12-1064K (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064k)
test('enormous threads mount a bounded window and page earlier updates on request',()=>{
  const many=[row('u','user','Big job'),...Array.from({length:500},(_,i)=>row('n'+i,'notice','update '+i,{agentName:'A'+i,taskId:'t'+i,groupStage:'working'}))];
  const root=mount(many);
  open();
  assert.equal(document.querySelectorAll('.group-thread-row').length,GROUP_THREAD_WINDOW);
  assert.match(document.body.textContent!,/update 499/);
  assert.doesNotMatch(document.body.textContent!,/update 0\b/);
  flushSync(()=>document.querySelector<HTMLButtonElement>('.group-thread-more')!.click());
  assert.equal(document.querySelectorAll('.group-thread-row').length,GROUP_THREAD_WINDOW*2);
  root.unmount();
});

// Spec: MUS-SPEC-12-1064L (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064l)
test('plain chats and unlinked rows stay flat; unknown members and tasks are not clickable',()=>{
  assert.equal(threadDepths([row('x','notice','x',{taskId:'a',parentTaskId:'missing'})] as never)('a'),0);
  const cyclic=[row('x','notice','x',{taskId:'a',parentTaskId:'b'}),row('y','notice','y',{taskId:'b',parentTaskId:'a'})];
  assert.ok(threadDepths(cyclic as never)('a')<=4);
  let root=mount([row('u','user','solo')]);
  assert.equal(document.querySelector('.group-thread'),null,'a single plain message renders no group chrome');
  root.unmount();
  root=mount([row('u','user','q'),row('a','assistant','answer',{agentName:'Ghost'})]);
  open();
  assert.equal(document.querySelector<HTMLButtonElement>('.group-thread-agent')!.disabled,true);
  assert.equal(document.querySelector('button.group-thread-stage'),null);
  flushSync(()=>window.dispatchEvent(Object.assign(new window.Event('keydown'),{key:'Escape'})));
  assert.equal(document.querySelector('.group-thread-panel'),null,'Escape closes the panel');
  root.unmount();
});
