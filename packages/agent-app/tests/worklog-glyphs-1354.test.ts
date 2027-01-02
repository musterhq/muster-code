/** #1354: the work log's glyph per action, group wording, timers, steers and wake rows (pure models). */
import test from 'node:test';
import assert from 'node:assert/strict';
import type {TimelineItem} from '../src/shared/protocol.ts';
import {formatElapsed,groupIconName,liveStepLabel,summarizeToolGroup,workEntryIconName} from '../src/renderer/components/workLogModel.ts';
import {classifyTool} from '../src/renderer/components/toolPresentation.ts';
import {describeTurns} from '../src/renderer/components/turnStatusModel.ts';
import {groupActivity} from '../src/renderer/components/activityGrouping.ts';
import {wakeEvent,wakeIconName} from '../src/renderer/components/wakeEvent.ts';

const at=(s:number)=>new Date(Date.UTC(2026,8,22,10,0,s)).toISOString();
const tool=(id:string,data:Record<string,unknown>,status='completed',s=1):TimelineItem=>({id,chatId:'c',kind:'tool',text:'',status,createdAt:at(s),data} as TimelineItem);

test('#1354: one glyph per action', () => {
  const cases:[Record<string,unknown>,string][]=[
    [{type:'commandExecution',command:'npm test'},'terminal'],
    [{type:'fileRead',path:'README.md'},'eye'],
    [{type:'imageView',path:'a.png'},'eye'],
    [{type:'fileChange',changes:[{path:'a.ts',kind:'update',diff:''}]},'square-pen'],
    [{type:'commandExecution',command:'grep TODO',commandActions:[{type:'search',query:'TODO'}]},'search'],
    [{type:'commandExecution',command:'glob *.py',commandActions:[{type:'search',query:'*.py'}]},'search'],
    [{type:'webSearch',query:'x'},'globe'],
    [{type:'dynamicToolCall',tool:'WebFetch',arguments:{url:'https://example.com'}},'globe'],
    [{type:'collabAgentToolCall',tool:'spawnAgent',receiverThreadIds:['a']},'bot'],
    [{type:'collabAgentToolCall',tool:'wait',receiverThreadIds:['a','b']},'bot'],
    [{type:'dynamicToolCall',tool:'TaskOutput',arguments:{}},'bot'],
    [{type:'mcpToolCall',server:'postgres',tool:'run_query'},'hammer'],
    [{type:'todoList',items:[{text:'a',status:'pending'}]},'list-todo'],
    [{type:'somethingElse',name:'x'},'wrench'],
  ];
  for(const [data,icon] of cases)assert.equal(workEntryIconName(tool('t',data)),icon,JSON.stringify(data));
});

test('#1354: a group shows what its steps share, the hammer when mixed, the running step while one runs', () => {
  const read=tool('r',{type:'fileRead',path:'a'}),read2=tool('r2',{type:'fileRead',path:'b'}),cmd=tool('c',{type:'commandExecution',command:'ls'});
  assert.equal(groupIconName([read,read2]),'eye');
  assert.equal(groupIconName([cmd,read]),'hammer');
  assert.equal(groupIconName([read,tool('live',{type:'commandExecution',command:'npm test'},'running')]),'terminal');
});

test('#1354: group wording follows the reference design', () => {
  const cmd=tool('c',{type:'commandExecution',command:'python3 --version'}),read=tool('r',{type:'fileRead',path:'README.md'});
  assert.equal(summarizeToolGroup([cmd,read]),'Ran 1 command and read 1 file');
  assert.equal(summarizeToolGroup([read,tool('r2',{type:'fileRead',path:'b'}),tool('r3',{type:'fileRead',path:'b'})]),'Read 2 files','reads count files');
  assert.equal(summarizeToolGroup([tool('g',{type:'commandExecution',command:'grep x',commandActions:[{type:'search',query:'x'}]}),read,cmd]),'Searched code 1 time, read 1 file, and ran 1 command');
  assert.equal(summarizeToolGroup([tool('d',{type:'commandExecution',command:'rm -rf x',executionDenied:true},'failed')]),'Tried to run 1 command');
  assert.equal(summarizeToolGroup([tool('w',{type:'webSearch',query:'a'}),tool('w2',{type:'webSearch',query:'b'})]),'Searched the web 2 times');
});

test('#1354: a running command reads "Running · <description>"; a wait names its sub-agents', () => {
  const data={type:'commandExecution',command:'sleep 8 && echo ok',title:'Wait 8 seconds, then print ok'};
  assert.equal(liveStepLabel(classifyTool(data),data,'sleep 8 && echo ok'),'Running · Wait 8 seconds, then print ok');
  const bare={type:'commandExecution',command:'npm test'};
  assert.equal(liveStepLabel(classifyTool(bare),bare,'npm test'),'Running · npm test');
  assert.equal(classifyTool({type:'collabAgentToolCall',tool:'wait',receiverThreadIds:['a','b']}).runningVerb,'Waiting on 2 subagents');
});

test('#1354: elapsed times read 7s, 1m 05s, 1h 02m', () => {
  assert.equal(formatElapsed(7400),'7s');assert.equal(formatElapsed(65000),'1m 05s');assert.equal(formatElapsed(3723000),'1h 02m');assert.equal(formatElapsed(-5),'0s');
});

test('#1354: a steer joins the running turn, so "Working for" keeps counting from its first message', () => {
  const items:TimelineItem[]=[
    {id:'u1',chatId:'c',kind:'user',text:'Write a README',status:'completed',createdAt:at(0)} as TimelineItem,
    tool('t1',{type:'fileRead',path:'README.md'},'completed',2),
    {id:'u2',chatId:'c',kind:'user',text:'Keep it short',status:'completed',createdAt:at(10),data:{steered:true}} as TimelineItem,
    tool('t2',{type:'commandExecution',command:'wc -l README.md'},'running',11),
  ];
  const rows=groupActivity(items),model=describeTurns(rows,true);
  assert.deepEqual([...model.turns.keys()],['u1'],'one turn, headed by the first message');
  assert.equal(model.last,'u1');
  assert.equal(model.turns.get('u1')?.complete,false,'still live');
  assert.equal(model.rowTurn[rows.findIndex(row=>row.id==='u2')],'u1','the steer sits inside it');
  // A message sent after the turn ended still starts a new one.
  const later=describeTurns(groupActivity([...items.slice(0,2),{id:'u3',chatId:'c',kind:'user',text:'next',status:'completed',createdAt:at(20)} as TimelineItem]),false);
  assert.deepEqual([...later.turns.keys()],['u1','u3']);
});

test('#1354: wakes read as events: glyph per kind, one-line summary, the report without the lead', () => {
  const lead='Muster: background work you were waiting on ended. This is its report, not a message from the user.\n\n';
  const w=(text:string,data?:Record<string,unknown>)=>wakeEvent({kind:'user',text,data} as unknown as TimelineItem);
  const command=w(`${lead}Background process "npm test" exited (exit code 0) after your last turn ended.\n\nIt printed no output.`)!;
  assert.deepEqual([command.kind,command.summary,wakeIconName(command.kind,command.failed)],['command','Command "npm test" finished','terminal']);
  assert.ok(command.report.startsWith('Background process'),'the model-facing lead is dropped from the row');
  const checks=w(`${lead}Pull request #1353 "Fix it" (+3 −1): its checks failed. Read the failing checks before you fix them.`)!;
  assert.deepEqual([checks.summary,wakeIconName(checks.kind,checks.failed)],['#1353: checks failed','circle-alert']);
  const passed=w(`${lead}Pull request #7 "x" (+1 −0): its checks passed.`)!;
  assert.deepEqual([passed.summary,wakeIconName(passed.kind,passed.failed)],['#7: checks passed','check']);
  const agent=w(`${lead}Sub-agent "Map pricing" finished.`)!;
  assert.deepEqual([agent.summary,wakeIconName(agent.kind)],['Sub-agent "Map pricing" finished','bot']);
  const review=w(`${lead}A reviewer left a comment on #12.`)!;
  assert.equal(wakeIconName(review.kind),'message-square');
  const scheduled=w(`${lead}The scheduled run "Nightly triage" started.`)!;
  assert.equal(wakeIconName(scheduled.kind),'calendar-clock');
  const mail=w(`${lead}New mail from QA about the release.`)!;
  assert.equal(wakeIconName(mail.kind),'mail');
  assert.equal(w('Please run the tests.'),null,'a person\'s message stays a message');
  assert.equal(wakeEvent({kind:'user',text:'x',data:{kind:'delegation-report'}} as unknown as TimelineItem),null,'delegation reports keep their own row');
  assert.ok(w('anything',{requestId:'waitwake-abc-2'}),'a wake sent by request id is an event even without the lead');
});
