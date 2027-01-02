/** Run with npm run test:renderer (suite pr-list-screen-dom): the Pull requests screen (#1331) against a fake bridge. Rows,
 *  groups and counts; every empty, error and partial state with its buttons; Clear search; one search per typed word after
 *  the pause; and the Watching list with its observation history. #1332: a row opens the detail view beside the list. */
import {check} from './dom-check.ts';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
// React reads text-field changes from input events only where the document says it has them.
(window.document as any).oninput=null;
class MemoryStorage{map=new Map<string,string>();get length(){return this.map.size;}key(i:number){return [...this.map.keys()][i]??null;}getItem(k:string){return this.map.get(k)??null;}setItem(k:string,v:string){this.map.set(k,String(v));}removeItem(k:string){this.map.delete(k);}clear(){this.map.clear();}}
const storage=new MemoryStorage();
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}unobserve(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:storage,sessionStorage:new MemoryStorage()});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:224,height:30,left:0,top:0,right:224,bottom:30});
window.HTMLElement.prototype.scrollIntoView=function(){};
if(!(window.HTMLElement.prototype as any).matches)(window.HTMLElement.prototype as any).matches=()=>false;

// --- Fake bridge -------------------------------------------------------------------------------------
const row=(number:number,extra:Record<string,unknown>={})=>({folderId:'f',host:'github.com',repository:'acme/widgets',number,title:`Pull request ${number}`,url:`https://github.com/acme/widgets/pull/${number}`,
  state:'open',isDraft:false,createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-31T00:00:00Z',additions:3,deletions:1,author:{login:'alice',avatarUrl:null},labels:[],
  viewerReviewRequested:false,viewerDidAuthor:false,headBranch:`b${number}`,baseBranch:'main',...extra});
type Answer={rows:any[];errors?:any[];cursors?:Record<string,string>;openOnly?:string[]}|Error;
let answer:(input:any)=>Answer=()=>({rows:[]});
const searches:any[]=[];
const calls:{command:string;input:any}[]=[];
const pull=(number:number,extra:Record<string,unknown>={})=>({number,nodeId:'n',title:`Pull request ${number}`,body:'',url:`https://github.com/acme/widgets/pull/${number}`,state:'open',draft:false,author:'alice',
  headRef:`b${number}`,headSha:`sha${number}aaaa`,baseRef:'main',mergeable:true,mergeableState:'clean',additions:3,deletions:1,changedFiles:1,commits:1,requestedReviewers:[],createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-31T00:00:00Z',...extra});
let checksFailed=1;
(window as any).muster={subscribe(){return()=>{};},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return {version:1,chats:[],folders:[{id:'f',name:'widgets',path:'/widgets'}],projects:[],activeChatId:null};
  if(command==='github.pr.search'){searches.push(input);const out=answer(input);if(out instanceof Error)throw out;return {cursors:{},errors:[],openOnly:[],viewers:{'github.com':'rev'},...out};}
  if(command==='github.repo.labels')return {labels:[]};
  if(command==='github.repo.authors')return {authors:[]};
  if(command==='github.pr.get')return pull(input.number,input.number===9?{state:'merged',title:'Merged long ago'}:{});
  if(command==='github.pr.checks')return {headSha:`sha${input.number}aaaa`,items:[{id:'c',name:'build',kind:'check',status:'completed',conclusion:checksFailed?'failure':'success'}],summary:{passed:checksFailed?0:1,failed:checksFailed,pending:0,skipped:0}};
  if(command==='github.pr.conversation')return {comments:[],reviews:[]};
  return undefined;
}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=false;
const store=await import('../src/renderer/store');
await store.boot();
const {PullRequestsScreen}=await import('../src/renderer/components/pulls/PullRequestsPage');
const host=document.getElementById('root')!;
const until=async(test:()=>unknown,what:string)=>{for(let i=0;i<120;i++){if(test())return;await delay(25);}assert.fail(`timed out waiting for ${what}: ${host.textContent?.slice(0,400)}`);};
const text=()=>host.textContent??'';
const button=(label:string)=>Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(b=>b.textContent?.trim()===label||b.getAttribute('aria-label')===label);
const type=(input:HTMLInputElement,value:string)=>{let proto=Object.getPrototypeOf(input),descriptor;while(proto&&!(descriptor=Object.getOwnPropertyDescriptor(proto,'value')))proto=Object.getPrototypeOf(proto);descriptor!.set!.call(input,value);input.dispatchEvent(new window.Event('input',{bubbles:true}));};
const searchBox=()=>host.querySelector<HTMLInputElement>('input[aria-label="Search pull requests"]')!;
const mount=async(preferences:Record<string,unknown>={})=>{
  storage.removeItem('muster.pulls.snapshot.v1');
  storage.setItem('muster.pulls.preferences.v1',JSON.stringify({involvement:'all',state:'open',...preferences}));
  searches.length=0;
  const root=createRoot(host);
  root.render(<PullRequestsScreen/>);
  return root;
};

// Spec: MUS-SPEC-08-1331I (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331i)
await check('#1331 the screen lists every folder’s pull requests in groups with counts, status words and labels', async () => {
  answer=()=>({rows:[
    row(1,{title:'Add a rate limiter',viewerDidAuthor:true,reviewDecision:'approved',checksState:'passing',labels:[{name:'enhancement',color:'a2eeef'}]}),
    row(4,{title:'Fix crash on empty config',checksState:'failing',labels:[{name:'bug',color:'d73a4a'},{name:'priority: high',color:'b60205'},{name:'docs',color:null}]}),
    row(3,{title:'Refactor cache eviction',viewerReviewRequested:true,mergeability:'conflicting'}),
    row(2,{title:'Migrate settings storage',isDraft:true,author:{login:'rev',avatarUrl:null}}),
  ]});
  const root=await mount();
  await until(()=>text().includes('Add a rate limiter'),'the rows');
  assert.equal(searches[0].state,'open'); assert.deepEqual(searches[0].folderIds,['f'],'every folder in the workspace is searched');
  const groups=Array.from(host.querySelectorAll('.pulls-group-head')).map(head=>head.textContent);
  assert.deepEqual(groups,['Authored2','Review requested1','Others1'],'authored (by flag or the viewer’s login) first, with counts');
  const words=Array.from(host.querySelectorAll('.pulls-status')).map(status=>status.textContent);
  assert.deepEqual(words,['Ready to merge','Draft','Conflicts with main','Checks failing']);
  assert.match(text(),/enhancement/); assert.match(text(),/priority: high\+1/,'two label chips, then +n');
  assert.ok(host.querySelector('[aria-label="Conflicts with main"]'),'the conflict mark sits on the glyph');
  assert.match(text(),/#4/); assert.match(text(),/acme\/widgets/);
  root.unmount();
});

// Spec: MUS-SPEC-08-1331J (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331j)
await check('#1331 the empty, searching, error and partial states say what happened and offer Clear search, Check again, Retry and Open settings', async () => {
  // Nothing matches a search; Clear search empties the field and reads again without words.
  answer=input=>input.q?{rows:[]}:{rows:[row(5)]};
  let root=await mount({q:'label:wontfix'});
  await until(()=>text().includes('Nothing matches “label:wontfix”'),'the no-match state');
  assert.match(text(),/The hosts were searched for it\. Try fewer words, or search by number, author or branch\./);
  assert.ok(button('Check again')); assert.ok(button('Clear search'));
  button('Clear search')!.click();
  await until(()=>text().includes('Pull request 5'),'the unfiltered list');
  assert.equal(searchBox().value,'','Clear search empties the field');
  assert.equal(searches.at(-1).q,undefined,'and reads again without words');
  root.unmount();

  // Nothing under the filters.
  answer=()=>({rows:[]});
  root=await mount({state:'merged'});
  await until(()=>text().includes('Nothing under these filters'),'the filtered empty state');
  assert.match(text(),/Widen the state, involvement or folder filter to see more\./);
  root.unmount();

  // No pull requests at all.
  root=await mount();
  await until(()=>text().includes('No pull requests'),'the empty state');
  assert.match(text(),/Pull requests from every folder in this workspace appear here\./);
  root.unmount();

  // The whole read fails, signed out: Retry and Open settings.
  answer=()=>new Error('github.pr.search: Sign in with `gh auth login` to work with pull requests here.');
  root=await mount();
  await until(()=>text().includes('Could not load pull requests'),'the unavailable state');
  assert.match(text(),/Sign in with `gh auth login`/,'the reason, without the command label');
  assert.ok(button('Retry')); assert.ok(button('Open settings'));
  answer=()=>({rows:[row(6)]});
  button('Retry')!.click();
  await until(()=>text().includes('Pull request 6'),'the list after Retry');
  root.unmount();

  // A search where every repository failed.
  answer=()=>({rows:[],errors:[{folderId:'f',repository:'acme/widgets',message:'GitHub didn’t respond in time. Try again.'}]});
  root=await mount({q:'label:docs'});
  await until(()=>text().includes('Could not finish searching for “label:docs”'),'the failed search');
  assert.match(text(),/acme\/widgets: GitHub didn’t respond in time\. Try again\./);
  root.unmount();

  // One folder failed and the others answered: the rows stay with a banner and Retry.
  answer=()=>({rows:[row(7)],errors:[{folderId:'g',repository:'acme/gadgets',message:'Not found on GitHub, or this account can’t see it.'}]});
  root=await mount();
  await until(()=>text().includes('Pull request 7'),'the partial list');
  assert.equal(host.querySelector('.pulls-banner [role="alert"], .pulls-banner')?.querySelector('span')?.textContent,'acme/gadgets: Not found on GitHub, or this account can’t see it.');
  assert.ok(Array.from(host.querySelectorAll('.pulls-banner button')).some(b=>b.textContent==='Retry'));
  root.unmount();

  // While a search is in flight with nothing to show yet: ghost rows with the caption.
  let release!:()=>void;
  answer=()=>({rows:[]});
  const slow=new Promise<void>(resolve=>{release=resolve;});
  const original=(window as any).muster.invoke;
  (window as any).muster.invoke=async(command:string,input:any)=>{if(command==='github.pr.search'){await slow;}return original(command,input);};
  root=await mount({q:'spinner'});
  await until(()=>text().includes('Searching every host for “spinner”'),'the searching ghost');
  assert.equal(host.querySelectorAll('.pulls-ghost-row').length,5);
  release(); (window as any).muster.invoke=original;
  root.unmount();
});

// Spec: MUS-SPEC-08-1331K (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331k)
await check('#1331 typing a search reads once after the pause, not on every keystroke', async () => {
  answer=input=>({rows:input.q?[row(8,{title:'Crash fix'})]:[row(5)]});
  const root=await mount();
  await until(()=>text().includes('Pull request 5'),'the first read');
  const before=searches.length;
  const box=searchBox();
  for(const value of ['c','cr','cra','cras','crash']){type(box,value);await delay(40);}
  await delay(120);
  assert.equal(searches.length,before,'nothing is read while typing');
  await until(()=>text().includes('Crash fix'),'the search result');
  assert.deepEqual(searches.slice(before).map(input=>input.q),['crash'],'one read, with the whole word');
  assert.equal(JSON.parse(storage.getItem('muster.pulls.preferences.v1')!).q,'crash','the search is kept for the next visit');
  root.unmount();
});

// Spec: MUS-SPEC-08-957B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-957b)
await check('watch a pull request and retain observed check changes across closing the log', async () => {
  // Watching lists the pull requests followed with the bell, with what was observed each time they were read.
  storage.setItem('muster.pull-watches.v1:f:acme/widgets',JSON.stringify([{number:9,entries:[]}]));
  answer=()=>({rows:[row(7,{title:'Watched one'}),row(8,{title:'Not watched'})]});
  checksFailed=1;
  let root=await mount({involvement:'all'});
  await until(()=>text().includes('Watched one'),'the list');
  button('Watch #7')!.click();
  await until(()=>host.querySelector('.pr-observations')?.textContent?.includes('1 failed'),'the first observation');
  root.unmount();

  root=await mount({involvement:'watching'});
  await until(()=>text().includes('Merged long ago'),'a watched pull request the search did not list');
  assert.match(text(),/Watched one/);
  assert.doesNotMatch(text(),/Not watched/,'only watched pull requests are listed');
  assert.deepEqual(Array.from(host.querySelectorAll('.pulls-group-head')).map(head=>head.textContent),['Watching2']);
  checksFailed=0;
  button('Refresh pull requests')!.click();
  await until(()=>Array.from(host.querySelectorAll('.pr-observations li')).length>=3,'the new observation');
  const history=storage.getItem('muster.pull-watches.v1:f:acme/widgets')!;
  const seven=JSON.parse(history).find((watch:any)=>watch.number===7);
  assert.deepEqual(seven.entries.map((entry:any)=>entry.checks),['1 passed','1 failed'],'the earlier failure is kept and the new state is recorded once');
  button('Stop watching #7')!.click();
  await until(()=>!text().includes('Watched one'),'the unwatched row to leave the Watching list');
  assert.equal(JSON.parse(storage.getItem('muster.pull-watches.v1:f:acme/widgets')!).some((watch:any)=>watch.number===7),false);
  root.unmount();
  storage.removeItem('muster.pull-watches.v1:f:acme/widgets');
  root=await mount({involvement:'watching'});
  await until(()=>text().includes('Nothing watched yet'),'the empty Watching list');
  assert.match(text(),/Use the bell beside a pull request to follow it\./);
  root.unmount();
});

// Spec: MUS-SPEC-08-1331L (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331l)
await check('#1331 resting on a row prefetches its pull request, and a click opens it beside the list', async () => {
  answer=()=>({rows:[row(11,{title:'Hover me'})]});
  const root=await mount();
  await until(()=>text().includes('Hover me'),'the row');
  const main=host.querySelector<HTMLButtonElement>('.pulls-row-main')!;
  const gets=()=>calls.filter(call=>call.command==='github.pr.get'&&call.input.number===11).length;
  main.dispatchEvent(new window.Event('pointerover',{bubbles:true}));
  main.dispatchEvent(new window.Event('focusin',{bubbles:true}));
  await delay(60);
  assert.equal(gets(),0,'not before the pointer has rested');
  await until(()=>gets()===1,'the prefetch after 150 ms');
  main.click();
  await until(()=>host.querySelector('.pulls-detail'),'the pull request beside the list');
  assert.equal(host.querySelector('.pulls-screen')!.getAttribute('data-detail'),'open');
  assert.equal(host.querySelector('.pulls-row-main')!.getAttribute('aria-current'),'true');
  // #1332: Close is in the detail view's own chrome, which loads with the view.
  await until(()=>button('Close pull request'),'the detail view\u2019s close button');
  button('Close pull request')!.click();
  await until(()=>!host.querySelector('.pulls-detail'),'the pane to close');
  root.unmount();
});

// Spec: MUS-SPEC-08-1332L (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332l)
await check('#1332 opening a row on the Pull requests screen mounts the detail view on the page, with maximize and close', async () => {
  answer=()=>({rows:[row(12,{title:'Open me'})]});
  const root=await mount();
  await until(()=>text().includes('Open me'),'the row');
  host.querySelector<HTMLButtonElement>('.pulls-row-main')!.click();
  await until(()=>host.querySelector('.pulls-detail .prd .prd-title'),'the detail view beside the list');
  const detail=host.querySelector('.pulls-detail .prd')!;
  assert.equal(detail.getAttribute('data-context'),'page');
  assert.equal(host.querySelector('.pulls-detail .prd-title')!.textContent,'Pull request 12');
  assert.match(host.querySelector('.pulls-detail .prd-chrome-tab')!.textContent??'',/#12/);
  assert.ok(host.querySelector('.pulls-detail [role="tab"][data-tab="summary"][aria-selected="true"]'),'the Summary tab');
  assert.ok(calls.some(call=>call.command==='github.pr.get'&&call.input.number===12&&call.input.detail===true),'the detail read');
  button('Maximize panel')!.click();
  await until(()=>host.querySelector('.pulls-screen')!.getAttribute('data-maximized')==='true','maximize to hide the list');
  button('Restore panel')!.click();
  await until(()=>host.querySelector('.pulls-screen')!.getAttribute('data-maximized')===null,'restore');
  button('Close pull request')!.click();
  await until(()=>!host.querySelector('.pulls-detail'),'the detail to close');
  root.unmount();
});
process.exit(0);
