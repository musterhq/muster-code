import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {test} from 'node:test';
const {parseHTML}=createRequire(import.meta.url)('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,localStorage:{getItem(){return null;},setItem(){}}});
const {TaskEvidence}=await import('../src/renderer/components/TaskEvidence');
import type {WorkspaceTaskDetail} from '../src/shared/domains/paperclip-protocol';
// Spec: MUS-SPEC-12-1065A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1065a)
test('task evidence shows real linked runs, files, tests and agent navigation',()=>{
 const detail={runs:[{id:'attempt',agentId:'member:1',status:'succeeded',chatId:'chat-1'}],receipts:[{runId:'provider-run',chatId:'chat-1',agent:'Alex',files:[{path:'src/a.ts',status:'modified',added:4,removed:1}],tests:3}],mentionable:[{id:'member:1',name:'Alex'}]} as unknown as WorkspaceTaskDetail;
 const opened:string[]=[];
 const root=createRoot(document.getElementById('root')!);
 flushSync(()=>root.render(<TaskEvidence detail={detail} onOpenAgent={id=>opened.push(id)} onOpenRun={id=>opened.push(id)} onCode={async(entry,path)=>{opened.push(entry.runId,path);}}/>));
 assert.match(document.body.textContent!,/3 test commands/);
 document.querySelector<HTMLButtonElement>('.task-evidence-agent')!.click();
 document.querySelector<HTMLButtonElement>('.task-evidence-files button')!.click();
 document.querySelector<HTMLButtonElement>('[aria-label="Open run details"]')!.click();
 assert.deepEqual(opened,['member:1','provider-run','src/a.ts','attempt']);
 root.unmount();
});
