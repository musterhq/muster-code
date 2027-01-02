/** Run with npm run test:renderer (suite issues-screen-dom): the Issues screen and issue panel (#1331) against a fake bridge.
 *  Tracker groups and rows; filters and search in the query; every empty and error state; the ghost while an issue loads;
 *  the state menu, title edit, label picker and comment box with their failures; the error panel with Open on GitHub. */
import {check} from './dom-check.ts';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput=null;
// Base UI's focus manager checks `instanceof KeyboardEvent` (and friends), which linkedom does not define.
for(const name of ['KeyboardEvent','MouseEvent','PointerEvent','FocusEvent'])if(!(window as any)[name])(window as any)[name]=class extends window.Event {constructor(type:string,init:any={}){super(type,init);Object.assign(this,init);}};
class MemoryStorage{map=new Map<string,string>();get length(){return this.map.size;}key(i:number){return [...this.map.keys()][i]??null;}getItem(k:string){return this.map.get(k)??null;}setItem(k:string,v:string){this.map.set(k,String(v));}removeItem(k:string){this.map.delete(k);}clear(){this.map.clear();}}
const storage=new MemoryStorage();
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,CustomEvent:window.CustomEvent,Event:window.Event,
  ResizeObserver:class{observe(){}disconnect(){}unobserve(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:storage,sessionStorage:new MemoryStorage()});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',transitionDelay:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});(window as any).getComputedStyle=styles;
(window.HTMLElement.prototype as any).getBoundingClientRect=function(){return {x:0,y:0,width:600,height:400,left:0,top:0,right:600,bottom:400};};
(window.HTMLElement.prototype as any).getClientRects=function(){return [this.getBoundingClientRect()];};
(window.HTMLElement.prototype as any).scrollIntoView=function(){};
(window.document as any).hasFocus=()=>true;
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{platform:'MacIntel',userAgent:'linkedom',clipboard:{writeText:async()=>undefined}}});

// --- Fake bridge -------------------------------------------------------------------------------------
const row=(number:number,extra:Record<string,unknown>={})=>({folderId:'f',host:'github.com',repository:'acme/widgets',number,title:`Issue ${number}`,url:`https://github.com/acme/widgets/issues/${number}`,
  state:{category:'open',name:'Open'},createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-31T00:00:00Z',closedAt:null,author:{login:'alice',avatarUrl:null},assignees:[],labels:[],commentCount:0,...extra});
const TRACKERS=[{tracker:'github',host:'github.com',folderIds:['f'],configured:true}];
type Answer={rows:any[];errors?:any[];cursors?:Record<string,string>;trackers?:any[]}|Error;
let answer:(input:any)=>Answer=()=>({rows:[]});
const searches:any[]=[];
const calls:{command:string;input:any}[]=[];
const detail=(number:number,extra:Record<string,unknown>={})=>({...row(number),body:'After sleep every request is rejected.',reactions:[{content:'THUMBS_UP',count:2,viewerHasReacted:true}],
  commentCount:1,comments:[{id:'c1',author:{login:'bob',avatarUrl:null},body:'I can reproduce this on Linux too.',createdAt:'2026-12-30T00:00:00Z',url:null,reactions:[]}],commentsCursor:null,
  events:[{id:'e1',kind:'labeled',actor:{login:'alice',avatarUrl:null},createdAt:'2026-12-29T00:00:00Z',detail:'bug'}],
  linkedPullRequests:[{repository:'acme/widgets',number:1,title:'Add a token-bucket rate limiter',url:'https://github.com/acme/widgets/pull/1',state:'open',isDraft:false,closesIssue:true}],
  labels:[{name:'bug',color:'d73a4a'}],assignees:[{login:'bob',avatarUrl:null}],
  permissions:{comment:true,edit:true,setState:true,labels:true,assignees:true},viewer:'bob',
  states:[{category:'open',name:'Open'},{category:'closed',name:'Completed',closeReason:'completed'},{category:'closed',name:'Not planned',closeReason:'not-planned'},{category:'closed',name:'Duplicate',closeReason:'duplicate'}],...extra});
let getIssue:(input:any)=>any=input=>detail(input.number);
let write:(command:string,input:any)=>any=()=>undefined;
const linkLookups:any[]=[];
let linkedChats:any[]=[];
(window as any).muster={subscribe(){return()=>{};},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return {version:1,chats:[],folders:[{id:'f',name:'widgets',path:'/widgets'}],projects:[],activeChatId:null};
  if(command==='github.issue.search'){searches.push(input);const out=answer(input);if(out instanceof Error)throw out;return {cursors:{},errors:[],trackers:TRACKERS,viewers:{'github.com':'bob'},...out};}
  if(command==='github.repo.labels')return {labels:[]};
  if(command==='github.repo.authors')return {authors:[]};
  if(command==='github.issue.get')return getIssue(input);
  if(command==='github.issue.candidates')return {labels:[{name:'bug',color:'d73a4a'},{name:'docs',color:'0075ca',description:'Docs'}],assignees:[{login:'alice',avatarUrl:null},{login:'bob',avatarUrl:null}],truncated:false};
  if(command==='chat.links.byTarget'){linkLookups.push(input);return linkedChats;}
  if(command.startsWith('github.issue.'))return write(command,input);
  return undefined;
}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const {act}=await import('react');
const store=await import('../src/renderer/store');
await store.boot();
const {IssuesScreen}=await import('../src/renderer/components/issues/IssuesPage');
const host=document.getElementById('root')!;
const until=async(test:()=>unknown,what:string)=>{for(let i=0;i<160;i++){if(test())return;await act(async()=>{await delay(25);});}assert.fail(`timed out waiting for ${what}: ${host.textContent?.slice(0,500)}`);};
const text=()=>host.textContent??'';
const clean=(el:Element|null|undefined)=>(el?.textContent??'').replace(/\s+/g,' ').trim();
const button=(label:string,root:ParentNode=host)=>Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(b=>b.textContent?.trim()===label||b.getAttribute('aria-label')===label);
const click=async(el:Element|undefined|null)=>{assert.ok(el,'click target');await act(async()=>{(el as HTMLElement).click();await delay(30);});};
const type=async(input:Element|null,value:string)=>{assert.ok(input,'input');let proto=Object.getPrototypeOf(input),descriptor;while(proto&&!(descriptor=Object.getOwnPropertyDescriptor(proto,'value')))proto=Object.getPrototypeOf(proto);await act(async()=>{descriptor!.set!.call(input,value);input!.dispatchEvent(new window.Event('input',{bubbles:true}));await delay(5);});};
const key=async(el:Element|null,init:Record<string,unknown>)=>{assert.ok(el,'key target');await act(async()=>{el!.dispatchEvent(new (window as any).KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init}));await delay(30);});};
const items=()=>Array.from(document.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
const notices=()=>store.getState().notices.map(notice=>notice.message);
let root:ReturnType<typeof createRoot>|null=null;
const mount=async(preferences:Record<string,unknown>={})=>{
  storage.removeItem('muster.issues.snapshot.v1');
  storage.setItem('muster.issues.preferences.v1',JSON.stringify({who:'all',status:'open',...preferences}));
  searches.length=0;
  root=createRoot(host);
  await act(async()=>{root!.render(<IssuesScreen/>);await delay(10);});
};
const unmount=async()=>{await act(async()=>{root?.unmount();});root=null;};
const openIssue=async(title:string)=>{await click(Array.from(host.querySelectorAll('.pulls-row-main')).find(b=>b.textContent?.includes(title)));};

// Spec: MUS-SPEC-08-1340J (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340j)
await check('#1331 the Issues screen lists every folder’s issues grouped by tracker, with labels, assignees, comments and closed glyphs', async () => {
  answer=()=>({rows:[
    row(11,{title:'Rate limiter drops requests',labels:[{name:'bug',color:'d73a4a'}],assignees:[{login:'bob',avatarUrl:null}],commentCount:3,updatedAt:'2026-12-31T10:00:00Z'}),
    row(12,{title:'Keyboard shortcut',labels:[{name:'enhancement',color:null},{name:'good first issue',color:'7057ff'},{name:'ux',color:null},{name:'a11y',color:null}],updatedAt:'2026-12-31T09:00:00Z'}),
    row(14,{title:'Crash on empty config',state:{category:'closed',name:'Completed',closeReason:'completed'},updatedAt:'2026-12-30T00:00:00Z'}),
    row(15,{title:'Legacy export',state:{category:'closed',name:'Not planned',closeReason:'not-planned'},updatedAt:'2026-12-29T00:00:00Z'}),
  ],trackers:[...TRACKERS,{tracker:'gitlab',host:'gitlab.com',folderIds:['g'],configured:false,detail:'Issues on GitLab are not shown in Muster yet. Open the repository on GitLab to see them.'}]});
  await mount();
  await until(()=>text().includes('Rate limiter drops requests'),'the rows');
  assert.deepEqual(searches[0],{folderIds:['f'],state:'open',involvement:'all',first:50,refresh:false},'every folder, open, everyone, fifty a page');
  assert.deepEqual(Array.from(host.querySelectorAll('.issues-group-head')).map(clean),['GitHub· github.com · 1 folder','GitLab· gitlab.com · 1 folder']);
  assert.match(text(),/Issues on GitLab are not shown in Muster yet\. Open the repository on GitLab to see them\./,'the tracker that cannot be read says so where its rows would be');
  assert.deepEqual(Array.from(host.querySelectorAll('.pulls-row-title')).map(clean),['Rate limiter drops requests','Keyboard shortcut','Crash on empty config','Legacy export'],'recently updated first');
  assert.ok(host.querySelector('[aria-label="Assigned to bob"]')); assert.ok(host.querySelector('[aria-label="3 comments"]'));
  assert.match(text(),/ux\+1/,'three label chips, then +n');
  assert.deepEqual(Array.from(host.querySelectorAll('.issues-glyph [role="img"]')).map(glyph=>[glyph.getAttribute('aria-label'),glyph.getAttribute('class')?.match(/is-\w+/)?.[0]]),
    [['Open','is-open'],['Open','is-open'],['Completed','is-completed'],['Not planned','is-stopped']],'completed and not planned wear different glyphs');
  await unmount();
});

// Spec: MUS-SPEC-08-1340K (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340k)
await check('#1331 filters, order and the debounced search reach the query; empty, no-match, tracker-error and failed states say what happened', async () => {
  answer=input=>({rows:input.q?[]:[row(5)]});
  await mount({status:'closed',who:'assigned',order:'created',label:['bug'],assignee:'bob'});
  await until(()=>searches.length>0,'the first read');
  assert.deepEqual(searches[0],{folderIds:['f'],state:'closed',involvement:'assigned',first:50,sort:'created',labels:['bug'],assignee:'bob',refresh:false});
  await until(()=>text().includes('Issue 5'),'the row');
  const before=searches.length;
  const box=host.querySelector<HTMLInputElement>('input[aria-label="Search issues"]')!;
  for(const value of ['k','ke','ker','kernel']){await type(box,value);await delay(30);}
  assert.equal(searches.length,before,'nothing is read while typing');
  await until(()=>text().includes('Nothing matches that.'),'the no-match line');
  assert.deepEqual(searches.slice(before).map(input=>input.q),['kernel'],'one read, with the whole word');
  assert.equal(JSON.parse(storage.getItem('muster.issues.preferences.v1')!).q,'kernel','the search is kept for the next visit');
  await unmount();

  answer=()=>({rows:[]});
  await mount();
  await until(()=>text().includes('No issues under these filters.'),'the empty group');
  await unmount();

  answer=()=>({rows:[],errors:[{folderId:'f',repository:'acme/widgets',message:'Can’t reach GitHub. Check your connection and try again.'}]});
  await mount();
  await until(()=>text().includes('acme/widgets: Can’t reach GitHub. Check your connection and try again.'),'the tracker error');
  assert.doesNotMatch(text(),/No issues under these filters/,'an error is not an empty list');
  await unmount();

  answer=()=>new Error('github.issue.search: Sign in with `gh auth login` to work with pull requests here.');
  await mount();
  await until(()=>text().includes('Could not load issues'),'the failed state');
  assert.ok(button('Retry')); assert.ok(button('Open settings'));
  answer=()=>({rows:[row(6)]});
  await click(button('Retry'));
  await until(()=>text().includes('Issue 6'),'the list after Retry');
  await unmount();

  answer=()=>({rows:[],trackers:[]});
  await mount();
  await until(()=>text().includes('No trackers to read'),'no trackers');
  assert.match(text(),/Add a folder whose remote is on a supported tracker\./);
  await unmount();

  // A snapshot of the last visit paints at once, dimmed, until the first read answers.
  let release!:()=>void;
  const slow=new Promise<void>(resolve=>{release=resolve;});
  answer=()=>({rows:[row(7,{title:'Fresh'})]});
  const original=(window as any).muster.invoke;
  (window as any).muster.invoke=async(command:string,input:any)=>{if(command==='github.issue.search')await slow;return original(command,input);};
  root=createRoot(host);
  storage.setItem('muster.issues.preferences.v1',JSON.stringify({who:'all',status:'open'}));
  storage.setItem('muster.issues.snapshot.v1',JSON.stringify({[JSON.stringify({folderIds:['f'],state:'open',involvement:'all',first:50})]:{at:Date.now(),data:{rows:[row(8,{title:'From last time'})],cursors:{},errors:[],trackers:TRACKERS,viewers:{}}}}));
  await act(async()=>{root!.render(<IssuesScreen/>);await delay(20);});
  assert.match(text(),/From last time/); assert.ok(host.querySelector('.issues-groups.is-stale'),'dimmed while it refreshes');
  release(); (window as any).muster.invoke=original;
  await until(()=>text().includes('Fresh'),'the fresh rows');
  assert.equal(host.querySelector('.issues-groups.is-stale'),null);
  await unmount();
});

// Spec: MUS-SPEC-08-1340L (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340l)
await check('#1331 a row opens its issue beside the list: the row stands in while it loads, then the full issue; a failed read offers Retry and Open on GitHub', async () => {
  answer=()=>({rows:[row(11,{title:'Rate limiter drops requests',labels:[{name:'bug',color:'d73a4a'}]})]});
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  getIssue=async input=>{await gate;return detail(input.number,{title:'Rate limiter drops requests'});};
  await mount();
  await until(()=>text().includes('Rate limiter drops requests'),'the row');
  await openIssue('Rate limiter');
  const ghost=host.querySelector('[aria-label="Loading issue"]');
  assert.ok(ghost,'the ghost while the issue loads');
  assert.match(clean(ghost),/#11acme\/widgets.*Rate limiter drops requests.*Labels.*bug/,'seeded from the row');
  release();
  await until(()=>host.querySelector('.issue-panel .issue-title')&&!host.querySelector('[aria-label="Loading issue"]'),'the issue');
  const panel=host.querySelector('.issues-detail')!;
  assert.match(clean(panel),/After sleep every request is rejected\./,'the description, as markdown');
  assert.ok(panel.querySelector('[aria-label="Issue state, Open"]'));
  assert.match(clean(panel.querySelector('.issue-reactions')),/👍2/);
  assert.match(clean(panel),/Linked pull requests.*Add a token-bucket rate limiter.*Closes this issue.*#1/);
  assert.match(clean(panel),/Activity \(1\).*alice.*added the bug label.*bob.*I can reproduce this on Linux too\./,'events and comments in time order');
  assert.equal(host.querySelector('.pulls-row-main')!.getAttribute('aria-current'),'true');
  await click(button('Close issue'));
  assert.equal(host.querySelector('.issues-detail'),null);

  getIssue=()=>{throw new Error('github.issue.get: Not found on GitHub, or this account can’t see it.');};
  await openIssue('Rate limiter');
  await until(()=>text().includes('Could not load this issue'),'the error panel');
  assert.match(text(),/Not found on GitHub, or this account can’t see it\./);
  assert.ok(button('Retry')); assert.ok(button('Open on GitHub'));
  getIssue=input=>detail(input.number);
  await click(button('Retry'));
  await until(()=>host.querySelector('.issue-panel .issue-title'),'the issue after Retry');
  await unmount();
});

// Spec: MUS-SPEC-08-1340M (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340m)
await check('#1331 the state menu closes with a reason or reopens, the title edits inline, and a refused change says why', async () => {
  answer=()=>({rows:[row(11)]});
  getIssue=input=>detail(input.number);
  const sent:{command:string;input:any}[]=[];
  let refuse=false;
  write=(command,input)=>{
    sent.push({command,input});
    if(refuse)throw new Error(`${command}: GitHub cannot change why a closed issue was closed. Reopen it, then close it again.`);
    if(command==='github.issue.setState')return {state:input.state==='open'?{category:'open',name:'Open'}:{category:'closed',name:'Not planned',closeReason:'not-planned'}};
    if(command==='github.issue.update')return {title:input.title,body:''};
    return undefined;
  };
  await mount();
  await until(()=>text().includes('Issue 11'),'the row');
  await openIssue('Issue 11');
  await until(()=>host.querySelector('[aria-label="Issue state, Open"]'),'the state menu');
  await click(host.querySelector('[aria-label="Issue state, Open"]'));
  await until(()=>items().length,'the state choices');
  assert.deepEqual(items().map(clean),['Completed','Not planned','Duplicate'],'an open issue closes for a reason');
  await click(items().find(item=>clean(item)==='Not planned'));
  await until(()=>sent.some(call=>call.command==='github.issue.setState'),'the write');
  assert.deepEqual(sent.at(-1),{command:'github.issue.setState',input:{folderId:'f',number:11,state:'not-planned'}});

  getIssue=input=>detail(input.number,{state:{category:'closed',name:'Not planned',closeReason:'not-planned'}});
  await click(button('Refresh issue'));
  await until(()=>host.querySelector('[aria-label="Issue state, Not planned"]'),'the closed state');
  await click(host.querySelector('[aria-label="Issue state, Not planned"]'));
  await until(()=>items().length,'the reopen choice');
  assert.deepEqual(items().map(clean),['Reopen'],'a closed issue only reopens: GitHub cannot change the reason');
  refuse=true;
  await click(items()[0]);
  await until(()=>notices().some(message=>message.startsWith('The state could not be changed.')),'the failure');
  assert.ok(notices().includes('The state could not be changed. GitHub cannot change why a closed issue was closed. Reopen it, then close it again.'));
  refuse=false;

  await click(button('Edit title'));
  const input=host.querySelector<HTMLInputElement>('input[aria-label="Issue title"]')!;
  assert.equal(input.value,'Issue 11');
  await key(input,{key:'Escape'});
  assert.equal(host.querySelector('input[aria-label="Issue title"]'),null,'Escape cancels');
  await click(button('Edit title'));
  await type(host.querySelector('input[aria-label="Issue title"]'),'Rate limiter drops requests after sleep');
  await act(async()=>{host.querySelector('.issue-title-form')!.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await delay(40);});
  await until(()=>clean(host.querySelector('.issue-panel .issue-title'))==='Rate limiter drops requests after sleep','the saved title');
  assert.deepEqual(sent.at(-1),{command:'github.issue.update',input:{folderId:'f',number:11,title:'Rate limiter drops requests after sleep'}});
  await unmount();
});

// Spec: MUS-SPEC-08-1340N (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340n)
await check('#1331 a failed comment keeps its draft, a posted one clears it, and the label picker writes its picks when it closes', async () => {
  answer=()=>({rows:[row(11)]});
  // The host's issue: what the panel reads again after a write.
  const posted:any[]=[];
  getIssue=input=>{const base=detail(input.number);return {...base,comments:[...base.comments,...posted]};};
  let fail=true;
  const sent:{command:string;input:any}[]=[];
  write=(command,input)=>{
    sent.push({command,input});
    if(command==='github.issue.comment'){if(fail)throw new Error('github.issue.comment: Not found on GitHub, or this account can’t see it.');const comment={id:'c9',author:{login:'bob',avatarUrl:null},body:input.body,createdAt:'2026-12-31T12:00:00Z',url:null,reactions:[]};posted.push(comment);return comment;}
    if(command==='github.issue.labels')return {labels:input.labels.map((name:string)=>({name,color:null}))};
    return undefined;
  };
  storage.removeItem('muster.issues.drafts.v1');
  await mount();
  await until(()=>text().includes('Issue 11'),'the row');
  await openIssue('Issue 11');
  await until(()=>host.querySelector('textarea[aria-label="Add a comment"]'),'the comment box');
  const box=()=>host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Add a comment"]')!;
  await type(box(),'Confirmed on macOS too.');
  assert.equal(JSON.parse(storage.getItem('muster.issues.drafts.v1')!)['github.com acme/widgets 11'].body,'Confirmed on macOS too.','the draft is kept per issue');
  await key(box(),{key:'Enter',metaKey:true});
  await until(()=>notices().some(message=>message.startsWith('The comment could not be posted.')),'the failure');
  assert.ok(notices().includes('The comment could not be posted. Not found on GitHub, or this account can’t see it.'));
  await until(()=>!box().disabled,'the box to unlock');
  assert.equal(box().value,'Confirmed on macOS too.','every word is kept');
  fail=false;
  assert.ok(button('Comment'),'the send button');
  await key(box(),{key:'Enter',ctrlKey:true});
  await until(()=>box().value==='','the posted comment clears the box');
  assert.deepEqual(sent.filter(call=>call.command==='github.issue.comment').map(call=>call.input),[{folderId:'f',number:11,body:'Confirmed on macOS too.'},{folderId:'f',number:11,body:'Confirmed on macOS too.'}]);
  assert.equal(storage.getItem('muster.issues.drafts.v1'),'{}','and forgets the draft');
  assert.match(text(),/Confirmed on macOS too\./,'the comment shows in the activity');

  await click(button('Change labels'));
  await until(()=>items().some(item=>clean(item).startsWith('docs')),'the labels');
  await click(items().find(item=>clean(item).startsWith('docs')));
  await click(items().find(item=>clean(item).startsWith('bug')));
  await key(document.querySelector('[role="menu"]'),{key:'Escape'});
  await until(()=>sent.some(call=>call.command==='github.issue.labels'),'the label write');
  assert.deepEqual(sent.find(call=>call.command==='github.issue.labels')!.input,{folderId:'f',number:11,labels:['docs']},'one write with the picks, on close');
  await until(()=>clean(host.querySelector('.issue-facts'))?.startsWith('Labelsdocs'),'the new labels');
  await unmount();
});
// Spec: MUS-SPEC-08-1340R (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340r)
await check('#1331 the issue header shows Linked from n chats and its Link to chat button opens the link palette', async () => {
  answer=()=>({rows:[row(11)]});
  getIssue=input=>detail(input.number);
  linkedChats=[{chatId:'c1',title:'Fix the rate limiter',folderId:'f',source:'user',addedAt:'2026-12-31T00:00:00Z'},{chatId:'c2',title:'Triage sleep bugs',folderId:'f',source:'agent',addedAt:'2026-12-31T00:00:00Z'}];
  await mount();
  await until(()=>text().includes('Issue 11'),'the row');
  await openIssue('Issue 11');
  await until(()=>host.querySelector('[data-testid="linked-chats-chip"]'),'the linked chats chip');
  const chip=host.querySelector('[data-testid="linked-chats-chip"]')!;
  assert.equal(chip.getAttribute('aria-label'),'Linked from 2 chats');
  assert.deepEqual(linkLookups.at(-1),{kind:'issue',host:'github.com',repo:'acme/widgets',number:11},'the reverse lookup names this issue');
  assert.equal(document.querySelector('[data-testid="link-to-chat-palette"]'),null);
  await click(button('Link to chat',host.querySelector('.issue-crumbs')!));
  await until(()=>document.querySelector('[data-testid="link-to-chat-palette"]'),'the link palette');
  assert.equal(document.querySelector('[data-testid="link-to-chat-palette"]')!.getAttribute('aria-label'),'Link issue to a chat');
  await unmount();
  linkedChats=[];
});
process.exit(0);
