/** Bundled and run by scripts/test-renderer.mjs. #1354: work-log glyphs, the running row, the live tail and wake rows. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const saved=new Map<string,string>();
const storage={getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>{saved.set(key,value);},removeItem:(key:string)=>{saved.delete(key);}};
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:(fn:()=>void)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:storage,sessionStorage:storage});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.muster={subscribe(){return()=>{};},async invoke(command:string){
  if(command==='app.snapshot')return {version:1,chats:[],folders:[],projects:[]};
  if(command==='providers.list'||command==='plugins.list')return [];
  return undefined;
}};
const {createRoot}=await import('react-dom/client');
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:false});
const {ToolCard}=await import('../src/renderer/components/ToolCard');
const {ActivityGroup}=await import('../src/renderer/components/ActivityGroup');
const {WorkingTail}=await import('../src/renderer/components/TurnStatus');
const {WakeEventRow}=await import('../src/renderer/components/WakeEventRow');
const {wakeEvent}=await import('../src/renderer/components/wakeEvent');
const ago=(s:number)=>new Date(Date.now()-s*1000).toISOString();
const tool=(id:string,status:string,data:Record<string,unknown>,s=3)=>({id,chatId:'chat-1',kind:'tool',status,text:'',createdAt:ago(s),data}) as never;
const errors:unknown[]=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const text=(selector:string)=>document.querySelector(selector)?.textContent??null;
const icons=()=>Array.from(document.querySelectorAll('.tool-glyph')).map(glyph=>glyph.getAttribute('data-icon'));

await check('Each action has its own glyph; a group of mixed work reads as one sentence under the hammer',async()=>{
  const items=[
    tool('t1','completed',{type:'commandExecution',command:'grep TODO',commandActions:[{type:'search',query:'TODO',path:'.'}]},9),
    tool('t2','completed',{type:'fileRead',path:'README.md',name:'README.md'},8),
    tool('t3','completed',{type:'commandExecution',command:'python3 --version',title:'Print the Python version',exitCode:0},7),
    tool('t4','completed',{type:'webSearch',query:'pricing'},6),
    tool('t5','completed',{type:'fileChange',changes:[{path:'a.py',kind:'update',diff:'@@ -1 +1 @@\n-a\n+b'}]},5),
  ];
  root.render(<ActivityGroup items={items}/>);await delay(40);
  assert.equal(text('.activity-summary-text'),'Ran 1 command, changed 1 file, and performed 3 other actions','past three actions: the two that matter most, then the rest');
  assert.equal(document.querySelector('.activity-summary .tool-glyph')?.getAttribute('data-icon'),'hammer');
  await (document.querySelector('.activity-summary') as HTMLElement).click();await delay(40);
  assert.deepEqual(icons().slice(1),['search','eye','terminal','globe','square-pen'],'search, read, command, web and edit rows each carry their glyph');
  assert.ok(Array.from(document.querySelectorAll('.tool-row-subject')).some(node=>node.textContent==='Print the Python version'),'a finished command with a description reads as it');
});

await check('A running command names its step in the present tense, shimmers, times itself and shows its output tail',async()=>{
  root.render(<ToolCard item={tool('run','running',{type:'commandExecution',command:'sleep 8 && echo ok',title:'Wait 8 seconds, then print ok',output:'waiting…\n'},4)}/>);await delay(40);
  assert.equal(text('.tool-row-live .tool-row-state'),'Running ·');
  assert.equal(text('.tool-row-live .tool-row-subject'),'Wait 8 seconds, then print ok');
  assert.ok(document.querySelector('.tool-row-live .live-activity-focus'),'the live label carries the sweep');
  assert.match(text('[data-testid="tool-elapsed"]')??'',/^[3-5]s$/,'a live elapsed time');
  assert.equal(text('.tool-row-excerpt'),'waiting…','the latest output under the row');
  root.render(<ToolCard item={tool('run','completed',{type:'commandExecution',command:'sleep 8 && echo ok',title:'Wait 8 seconds, then print ok',exitCode:0,durationMs:8000,output:'waiting…\nok\n'},4)}/>);await delay(40);
  assert.equal(document.querySelector('.live-activity-focus'),null,'no shimmer once it is done');
  assert.equal(text('.tool-row-subject'),'Wait 8 seconds, then print ok');
  assert.equal(text('.tool-row-duration'),'8s','the finished time keeps the live timer\'s format');
});

await check('The live tail does not repeat a running row; it says Starting, then Thinking, with their glyphs',async()=>{
  const user={id:'u1',chatId:'chat-1',kind:'user',text:'go',status:'completed',createdAt:ago(5)};
  const running=tool('run','running',{type:'commandExecution',command:'npm test'},2);
  root.render(<WorkingTail items={[user,running] as never} provider={{id:'claude-code',name:'Claude Code'}}/>);await delay(20);
  assert.equal(text('[data-testid="working-tail"]'),'','the running row already says "Running npm test"');
  root.render(<WorkingTail items={[user] as never} provider={{id:'claude-code',name:'Claude Code'}}/>);await delay(20);
  assert.equal(text('[data-testid="working-tail"] .work-line-label'),'Starting Claude Code');
  assert.ok(document.querySelector('[data-testid="working-tail"] .is-provider svg'),'the provider mark');
  root.render(<WorkingTail items={[user,{id:'a1',chatId:'chat-1',kind:'tool',status:'completed',text:'',createdAt:ago(1),data:{type:'fileRead',path:'a'}}] as never} provider={{id:'claude-code',name:'Claude Code'}}/>);await delay(20);
  assert.equal(text('[data-testid="working-tail"] .work-line-label'),'Thinking');
  root.render(<WorkingTail items={[user,{id:'r1',chatId:'chat-1',kind:'reasoning',status:'running',text:'',createdAt:ago(1)}] as never}/>);await delay(20);
  assert.equal(text('[data-testid="working-tail"]'),'','a thinking row already says Thinking');
});

await check('A wake is a quiet event row whose report opens behind the chevron, rendered',async()=>{
  const body='Muster: background work you were waiting on ended. This is its report, not a message from the user.\n\nBackground process "npm test" exited (exit code 1) after your last turn ended.\n\nLast 20 lines of its output:\n```\n1 failed\n```\n\nNothing else is running for you.';
  const item={id:'w1',chatId:'chat-1',kind:'user',text:body,status:'completed',createdAt:ago(1),data:{requestId:'waitwake-x-1'}} as never;
  const event=wakeEvent(item)!;
  root.render(<WakeEventRow item={item} event={event}/>);await delay(40);
  assert.equal(text('.wake-event-summary'),'Command "npm test" failed');
  assert.equal(document.querySelector('.wake-event-head .work-glyph')?.getAttribute('data-icon'),'circle-alert');
  assert.ok(!document.body.textContent?.includes('not a message from the user'),'the model-facing lead is not shown');
  await (document.querySelector('.wake-event-head') as HTMLElement).click();await delay(60);
  assert.ok(!document.body.textContent?.includes('```'),'no raw fences');
  assert.ok(document.body.textContent?.includes('1 failed'),'the report renders');
});

assert.deepEqual(errors,[]);
root.unmount();
console.log('worklog-1354-dom: ok');
