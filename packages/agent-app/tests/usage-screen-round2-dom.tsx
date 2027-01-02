/** Preview round 2: the Usage screen and the chat usage popover render the ledger summary: text and counts only.
 *  A router chat shows one line per real model and never its alias. No provider is contacted. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const saved=new Map<string,string>();
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,Event:window.Event,CustomEvent:window.CustomEvent,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value),removeItem:(key:string)=>saved.delete(key)}});
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:'Mozilla/5.0 Muster Electron/39.0.0',language:'en-US',platform:'MacIntel'}});
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:600,height:224,left:0,top:0,right:600,bottom:224});

const {summarizeUsageGroups,chatUsageBreakdown}=await import('../src/shared/usage-summary');
type G=import('../src/shared/usage-summary').UsageGroup;
const g=(over:Partial<G>):G=>({day:'2027-01-02',chatId:'c-fix',providerId:'codex',model:'gpt-6',turns:1,turnWeight:1,requests:1,input:1000,cached:0,cacheWrite:0,output:100,reasoning:0,cost:0.01,pricedTurns:1,unpricedTokens:0,served:false,...over});
const groups:G[]=[
  g({day:'2027-01-01',chatId:'c-fix',providerId:'codex',model:'gpt-6',turns:3,turnWeight:3,input:180_000,cached:120_000,output:9_000,reasoning:2_000,cost:1.2}),
  g({day:'2027-01-02',chatId:'c-router',providerId:'omniroute',model:'claude-sonnet-5',turns:2,turnWeight:1,requests:5,input:90_000,cached:60_000,cacheWrite:4_000,output:6_000,cost:0.42,served:true}),
  g({day:'2027-01-02',chatId:'c-router',providerId:'omniroute',model:'gpt-6-mini',turns:2,turnWeight:1,requests:3,input:30_000,output:2_000,cost:0,pricedTurns:0,unpricedTokens:32_000,served:true}),
];
const summary=summarizeUsageGroups(groups,{days:7,untilDay:'2027-01-02',titles:new Map([['c-fix','Fix parse_price'],['c-router','Plan the migration']])});
const providers=[{id:'codex',name:'Codex',available:true,models:[{id:'gpt-6',name:'GPT-6'}]},{id:'omniroute',name:'OmniRoute (explicit models)',available:true,endpoint:'https://router.example/v1',models:[{id:'planner',name:'Planner'},{id:'claude-sonnet-5',name:'Claude Sonnet 5'}]}] as any;

window.muster={subscribe(){return()=>{};},async invoke(command:string){
  if(command==='providers.usage')return [{providerId:'codex',primary:{usedPercent:42,windowMinutes:300,resetsAt:new Date(Date.now()+3_600_000).toISOString()},secondary:{usedPercent:91,windowMinutes:10_080,resetsAt:new Date(Date.now()+3*86_400_000).toISOString()},planType:'pro',source:'live',updatedAt:new Date().toISOString()}];
  return undefined;
}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const {UsageOverview}=await import('../src/renderer/components/UsageScreen');
const {ChatUsageView}=await import('../src/renderer/components/ChatUsage');
const errors:unknown[]=[];const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const $$=(selector:string)=>[...document.querySelectorAll(selector)] as HTMLElement[];
const text=(selector:string)=>document.querySelector(selector)?.textContent??'';

await check('the Usage overview shows the headline, each provider, a row per served model and the top chats',async()=>{
  root.render(<UsageOverview summary={summary} metric="cost" providers={providers}/>);await delay(80);
  assert.equal(text('[data-testid="usage-headline"]'),'$1.62');
  assert.equal($$('[data-testid="usage-provider"]').length,2);
  assert.deepEqual($$('[data-testid="usage-provider"]').map(row=>`${row.querySelector('.usage-provider-label')!.textContent} · ${row.querySelector('.usage-provider-chats')!.textContent}`),['Codex · 1 chat','OmniRoute · 1 chat'],'providers rank by tokens; a router keeps its clean name');
  const models=$$('[data-testid="usage-model-row"]');
  assert.equal(models.length,3);
  assert.deepEqual(models.map(row=>row.querySelector('.usage-model-name')!.textContent),['GPT-6','Claude Sonnet 5','GPT-6 Mini'],'ranked by cost; unknown ids get a readable label');
  assert.equal(models.filter(row=>row.textContent!.includes('via OmniRoute')).length,2,'the router rows say which route served the named model');
  assert.equal($$('.usage-model-name').some(cell=>cell.textContent==='Planner'),false,'the router alias is never a model row');
  assert.ok(models[2]!.textContent!.includes('Unpriced'),'an unpriced model says so instead of $0');
  const chats=$$('[data-testid="usage-chat-row"]');
  assert.deepEqual(chats.map(row=>row.querySelector('.usage-chat-title')!.textContent),['Fix parse_price','Plan the migration']);
  assert.equal(chats[1]!.querySelectorAll('.usage-model-cell').length,2,'the router chat lists both real models');
  assert.ok(text('.usage-metrics').includes('Processed tokens'));
  assert.equal($$('.usage-metric').length,6);
  assert.equal($$('[data-testid="usage-chart"] caption').length,1);
  assert.equal($$('[data-testid="usage-chart"] tbody tr').length,7,'one chart row per day in the window');
});

await check('switching to tokens changes the headline to processed tokens',async()=>{
  root.render(<UsageOverview summary={summary} metric="tokens" providers={providers}/>);await delay(60);
  assert.equal(text('[data-testid="usage-headline"]'),'317K');
  assert.ok(text('.usage-sub').includes('2 chats · 5 turns'));
});

await check('the chat popover lists one line per real model of a router chat, with turns, tokens and cost',async()=>{
  root.render(<ChatUsageView usage={chatUsageBreakdown('c-router',groups)} providers={providers} alias="Planner"/>);await delay(60);
  assert.equal(text('[data-testid="chat-usage-served"]'),'Planner on OmniRoute answered with these models','the alias is named once, as what the router resolved');
  const rows=$$('[data-testid="chat-usage-row"]');
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(row=>row.querySelector('.usage-model-name')!.textContent),['Claude Sonnet 5','GPT-6 Mini']);
  assert.ok(rows[0]!.textContent!.includes('2 turns · 90K in · 6K out · 60K cached · 5 requests'));
  assert.ok(rows[0]!.textContent!.includes('$0.42'));
  assert.ok(rows[1]!.querySelector('b')!.textContent==='—','an unpriced model shows a dash');
  assert.equal(text('.chat-usage-head span'),'$0.42 · 128K tokens');
});
assert.deepEqual(errors,[]);
root.unmount();
process.exit(0);
