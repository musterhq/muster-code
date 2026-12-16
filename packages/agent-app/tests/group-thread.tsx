import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {test} from 'node:test';
const {parseHTML}=createRequire(import.meta.url)('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,localStorage:{getItem(){return null;},setItem(){}}});
const {GroupThread}=await import('../src/renderer/components/GroupThread');
// Spec: MUS-SPEC-12-1064B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1064b)
test('group thread shows a compact reply count and expands linked stages',async()=>{
 const items=[{id:'u',chatId:'main',kind:'user',text:'Delegate this',createdAt:'',data:{groupRequestId:'g1'}},{id:'a',chatId:'main',kind:'assistant',text:'Finished the task',createdAt:'',data:{groupRequestId:'g1',groupStage:'answer',agentName:'Mira',sourceChatId:'run-1',agentMemberId:'m1'}},{id:'b',chatId:'main',kind:'assistant',text:'Other thread',createdAt:'',data:{groupRequestId:'g2'}}] as const;
 let selected='';
 const root=createRoot(document.getElementById('root')!);
 flushSync(()=>root.render(<GroupThread items={items} requestId="g1" onAgent={id=>{selected=id;}}/>));
 assert.match(document.body.textContent!,/1 reply/);
 flushSync(()=>document.querySelector<HTMLButtonElement>('.group-thread-trigger')!.click());
 assert.match(document.body.textContent!,/Finished the task/);
 assert.doesNotMatch(document.body.textContent!,/Other thread/);
 document.querySelector<HTMLButtonElement>('.group-thread-agent')!.click();
 assert.equal(selected,'m1');
 flushSync(()=>document.querySelector<HTMLButtonElement>('[aria-label="Close grouped replies"]')!.click());
 assert.doesNotMatch(document.body.textContent!,/Finished the task/);
 root.unmount();
});
