import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createAgentService} from '../src/runtime/service.ts';
import {TerminalSessions,scanTerminalSignals,type TerminalLaunch} from '../src/runtime/terminal-sessions.ts';
import type {ProviderAdapter} from '../src/runtime/provider.ts';
import type {AgentEvent} from '../src/shared/protocol.ts';

// #1243: a CLI agent in a Muster terminal that reports "waiting" by escape sequence joins the same Needs-you summary as
// provider approvals and questions, so the row badge, the Needs-you list, the Inbox, the Dock and toasts all follow.
const provider:ProviderAdapter={info:()=>[{id:'fake',name:'Fake',available:true,identityMasked:'Hidden',models:[]}],run:async()=>({status:'completed',finalMessage:'ok'}),stop:async()=>true,dispose(){}};

async function desktop(t:TestContext,launch:TerminalLaunch) {
  const dataDir=await mkdtemp(join(tmpdir(),'muster-terminal-attention-'));
  const events:AgentEvent[]=[];
  let terminals!:TerminalSessions;
  const service=createAgentService({dataDir,provider,onEvent:event=>events.push(event),terminalAttention:()=>terminals.attention()});
  terminals=new TerminalSessions(join(dataDir,'terminals.json'),async()=>({cwd:dataDir}),()=>{},launch,{onAttention:()=>service.attentionChanged?.()});
  t.after(async()=>{await terminals.dispose();await service.dispose();await rm(dataDir,{recursive:true,force:true,maxRetries:5,retryDelay:200});});
  const folder=await service.invoke('folder.add',{path:dataDir});
  const chat=await service.invoke('chat.create',{folderId:folder.id});
  await service.invoke('chat.update',{id:chat.id,title:'Fix the importer'});
  const attention=async()=>(await service.invoke('app.snapshot',undefined)).attention!;
  const pushed=()=>events.flatMap(event=>event.type==='snapshot'?[event.snapshot.attention]:[]).at(-1);
  return {service,terminals,chat,attention,pushed,events};
}
async function until(check:()=>unknown|Promise<unknown>,label:string) {
  for(let attempt=0;attempt<250;attempt++){if(await check())return;await delay(20);}
  throw new Error(`Timed out waiting for ${label}.`);
}

// Spec: MUS-SPEC-16-1243A (docs/spec/clauses/16-notifications-and-attention.md#mus-spec-16-1243a)
test('an OSC 7501 waiting status in a terminal adds one Needs-you request to its chat',async t=>{
  const d=await desktop(t,{file:'/bin/sh',args:['-c',"printf 'Planning the fix\\n\\033]7501;state=waiting\\007Apply the patch? '; read answer; printf 'applied\\n'; sleep 30"]});
  const terminal=await d.terminals.create({chatId:d.chat.id,cols:80,rows:24});
  await until(async()=>(await d.attention()).totalRequests===1,'the waiting terminal to need you');
  const attention=await d.attention();
  assert.equal(attention.chats.length,1);
  const [entry]=attention.chats;
  assert.equal(entry!.chatId,d.chat.id);
  assert.equal(entry!.chatTitle,'Fix the importer');
  assert.equal(entry!.questionCount,1);
  assert.equal(entry!.requests[0]!.sourceLabel,'Terminal');
  assert.equal(entry!.requests[0]!.terminalId,terminal.id);
  assert.equal(entry!.requests[0]!.terminalTitle,'sh');
  // The renderer and the main process (Dock, toasts) get it pushed, not only on the next read.
  await until(()=>d.pushed()?.totalRequests===1,'a pushed snapshot');
  // Typing an answer in that terminal means the user is on it: the request clears.
  d.terminals.input({id:terminal.id,data:'y\r'});
  await until(async()=>(await d.attention()).totalRequests===0,'the answered terminal to clear');
  await until(()=>d.pushed()?.totalRequests===0,'a pushed clear');
});

// Spec: MUS-SPEC-16-1243B (docs/spec/clauses/16-notifications-and-attention.md#mus-spec-16-1243b)
test('plain terminal output, including a prompt that asks a question, adds nothing to Needs you',async t=>{
  // A question in plain text, a window title (OSC 0), a progress report (OSC 9;4) and a bell are not a waiting signal.
  const d=await desktop(t,{file:'/bin/sh',args:['-c',"printf '\\033]0;agent\\007\\033]9;4;1;40\\007Continue? [y/N] \\007'; printf 'printed-all\\n'; sleep 30"]});
  const terminal=await d.terminals.create({chatId:d.chat.id,cols:80,rows:24});
  await until(async()=>(await d.terminals.snapshot({id:terminal.id})).data.includes('printed-all'),'the output');
  await delay(100);
  assert.equal((await d.attention()).totalRequests,0);
  assert.deepEqual(d.terminals.attention(),[]);
});

// Spec: MUS-SPEC-16-1243C (docs/spec/clauses/16-notifications-and-attention.md#mus-spec-16-1243c)
test('a desktop notification sequence from a terminal agent needs you until the terminal ends, and a split sequence counts once',async t=>{
  // OSC 9 is what agent CLIs send for "needs your attention"; a sequence cut across two output chunks still counts, once.
  const first=scanTerminalSignals('', 'output \u001b]9;Agent needs your');
  assert.deepEqual(first.signals,[]);
  const second=scanTerminalSignals(first.carry,' approval\u0007 more \u001b]777;notify;Codex;Turn complete\u001b\\');
  assert.deepEqual(second.signals,['waiting','waiting']);
  assert.equal(second.carry,'');
  assert.deepEqual(scanTerminalSignals('', '\u001b]7501;state=working\u0007').signals,['working']);
  assert.deepEqual(scanTerminalSignals('', '\u001b]99;i=1;Done\u001b\\').signals,['waiting']);
  assert.deepEqual(scanTerminalSignals('', '\u001b]9;4;3;\u0007\u001b]1337;SetMark\u0007').signals,[]);
  const d=await desktop(t,{file:'/bin/sh',args:['-c',"printf '\\033]9;Claude needs your permission\\007'; sleep 1; printf '\\033]7501;state=working\\007'; sleep 1; printf '\\033]9;Waiting\\007'; sleep 1"]});
  await d.terminals.create({chatId:d.chat.id,cols:80,rows:24});
  await until(async()=>(await d.attention()).totalRequests===1,'the notification to need you');
  const firstItem=(await d.attention()).chats[0]!.requests[0]!.itemId;
  await until(async()=>(await d.attention()).totalRequests===0,'the working status to clear it');
  await until(async()=>(await d.attention()).totalRequests===1,'the second notification');
  // A new wait is a new request, so it is announced again.
  assert.notEqual((await d.attention()).chats[0]!.requests[0]!.itemId,firstItem);
  await until(async()=>(await d.attention()).totalRequests===0,'the ended terminal to clear');
});
