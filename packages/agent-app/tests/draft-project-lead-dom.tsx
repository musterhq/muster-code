/** Run with npm run test:renderer (suite draft-project-lead-dom): the first message of a draft inside a Project reaches its lead. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{localStorage:{getItem(){return null;},setItem(){},removeItem(){}},window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout});
Object.assign(window,{setTimeout,clearTimeout});
(window.document as any).hasFocus=()=>true;
const calls:{command:string;input:any}[]=[];
let hasLead=true,failTeam=false;
const snapshot={version:1,chats:[] as any[],folders:[{id:'f1',path:'/work/finance',name:'finance'}],projects:[{id:'p1',name:'Finance close',goal:'',folderIds:['f1'],primaryFolderId:'f1',archived:false}]};
(window as any).muster={subscribe:()=>()=>{},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot;
  if(command==='chat.create'){const chat={id:'c1',title:'New chat',status:'idle',folderId:input.folderId,projectId:input.projectId,archived:false,pinned:false,draft:'',queue:[]};snapshot.chats.push(chat);return {id:'c1'};}
  if(command==='project.team.lead')return hasLead?{group:true,lead:{id:'m1',name:'Atlas lead'}}:{group:false};
  if(command==='project.team.message'){if(failTeam)throw new Error('The lead is paused.');return {tasks:['t1']};}
  if(command==='chat.send')return undefined;
  return undefined;
}};
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=false;
const store=await import('../src/renderer/store');
const draft=await import('../src/renderer/newChatDraft');
await store.boot();
import {check} from './dom-check.ts';
const sent=(command:string)=>calls.filter(call=>call.command===command);

// Spec: MUS-SPEC-12-1267A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1267a)
await check('the first message of a draft inside a project with a lead goes to the lead, not to a plain run',async()=>{
  draft.openNewChat({folderId:'f1',projectId:'p1'});draft.setNewChatText('Match the 46 received invoices');
  assert.equal(await draft.submitNewChat(),true);await delay(40);
  assert.equal(sent('chat.send').length,0,'no plain run for a project with a lead');
  const message=sent('project.team.message').at(-1)!.input;
  assert.deepEqual({projectId:message.projectId,chatId:message.chatId,text:message.text,memberIds:message.memberIds},{projectId:'p1',chatId:'c1',text:'Match the 46 received invoices',memberIds:[]});
  assert.ok(message.requestId,'one request identity per send');
  assert.equal(store.getState().composerDrafts.c1?.text??'','','the sent text leaves the composer');
});

// Spec: MUS-SPEC-12-1267B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1267b)
await check('a failed handoff to the lead keeps the message in the composer and shows the reason',async()=>{
  calls.length=0;snapshot.chats.length=0;failTeam=true;
  draft.openNewChat({folderId:'f1',projectId:'p1'});draft.setNewChatText('Chase the 4 outstanding invoices');
  await draft.submitNewChat();await delay(40);
  assert.equal(sent('chat.send').length,0,'a failed handoff is not retried as a plain run');
  assert.equal(store.getState().composerDrafts.c1?.text,'Chase the 4 outstanding invoices','the message is kept');
  assert.ok(store.getState().notices.some(notice=>/The lead is paused/.test(notice.message)),'the reason is shown');
});

// Spec: MUS-SPEC-12-1267C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1267c)
await check('without a lead group, outside a project, or for a slash command the first message is an ordinary send',async()=>{
  for(const [label,project,lead,text] of [['no lead group','p1',false,'Plain question'],['no project',undefined,true,'Plain question'],['slash command','p1',true,'/compact']] as const){
    calls.length=0;snapshot.chats.length=0;failTeam=false;hasLead=lead;
    draft.openNewChat(project?{folderId:'f1',projectId:project}:{folderId:'f1'});draft.setNewChatText(text);
    await draft.submitNewChat();await delay(40);
    assert.equal(sent('project.team.message').length,0,`${label}: no team message`);
    assert.equal(sent('chat.send').length,1,`${label}: ordinary send`);
  }
});
console.log('draft-project-lead-dom: ok');
process.exit(0);
