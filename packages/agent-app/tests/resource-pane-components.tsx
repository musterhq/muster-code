/** Run with npm run test:renderer (suite resource-pane-components): file tree keyboard + retained expansion, '+' menu, and the one
 *  Git tab (Changes · History · Pull request): staged/unstaged sections, colour classes per status, segment navigation,
 *  CI and conflict banner routing. */
import {check} from './dom-check.ts';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput=null;
const saved=new Map<string,string>();
const storage={getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>{saved.set(key,value);}};
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}unobserve(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:storage,sessionStorage:storage});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:224,height:30,left:0,top:0,right:224,bottom:30});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLElement.prototype.scrollIntoView=function(){};
const calls:{command:string;input:any}[]=[];
const listing:Record<string,any[]>={
  '':[{name:'src',path:'src',kind:'directory'},{name:'README.md',path:'README.md',kind:'file'},{name:'package.json',path:'package.json',kind:'file'}],
  src:[{name:'app.tsx',path:'src/app.tsx',kind:'file'}],
};
const file=(path:string,index:string,worktree:string,extra:any={})=>({path,index,worktree,staged:index!==' '&&index!=='?',untracked:index==='?',conflict:false,...extra});
const gitStatus={branch:'feat/x',detached:false,unborn:false,revision:'r1',files:[
  file('src/app.tsx',' ','M'),file('docs/new.md','R',' ',{previousPath:'docs/old.md'}),file('logo.png','A',' '),file('gone.txt',' ','D'),file('new.txt','?','?'),
],truncated:false,stagedCount:2,conflicted:false,upstream:'origin/feat/x',ahead:2,behind:1,remoteUrl:'https://github.com/o/r',pushRemote:'origin'};
let prs:any[]=[];
let watchChecksPassed=false,rerunning=false;
const logRow={number:57,title:'Review dispatch',author:'Lee',state:'open',draft:false,headSha:'checksha',headRef:'other-branch',baseRef:'main',url:'https://github.com/o/r/pull/57',updatedAt:'2026-12-14T08:00:00Z'};
let trashFails=false;
const conflictStatus={...gitStatus,files:[file('src/merge.ts','U','U',{conflict:true,staged:false})],stagedCount:0,conflicted:true};
const sha=(n:number)=>String(n).padStart(40,'b');
const commits=[
  {sha:sha(0),short:'bbbbbb0',author:'Ada',email:'a@b',authoredAt:new Date().toISOString(),subject:'Merge topic',parents:[sha(1),sha(2)],refs:['feat/x','origin/feat/x','tag: v2'],head:true},
  {sha:sha(1),short:'bbbbbb1',author:'Ada',email:'a@b',authoredAt:new Date().toISOString(),subject:'Main work',parents:[sha(3)],refs:[],head:false},
  {sha:sha(2),short:'bbbbbb2',author:'Bo',email:'a@b',authoredAt:new Date().toISOString(),subject:'Topic work',parents:[sha(3)],refs:[],head:false},
  {sha:sha(3),short:'bbbbbb3',author:'Bo',email:'a@b',authoredAt:new Date().toISOString(),subject:'Base',parents:[],refs:[],head:false},
];
window.muster={subscribe(){return()=>{};},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='files.trash'){if(trashFails)throw new Error('Trash unavailable');return;}
  if(command==='review.changes'&&input.folderId==='f'&&input.baseline!=='head')return {baseline:input.baseline,label:'Changes',files:[{path:'src/app.tsx',status:'modified',adds:4,dels:2},{path:'new.txt',status:'untracked',adds:1,dels:0}],truncated:false};
  if(command==='review.fileDiff')return {path:input.path,status:input.path==='new.txt'?'untracked':'modified',before:'',after:'new\n',beforeHash:'',afterHash:'new',revision:'r1',size:{before:0,after:4},label:'Changes',truncated:false};
  if(command==='artifacts.sideChat.list')return {sideChats:[]};
  if(command==='git.status'&&input.folderId==='f')return gitStatus;
  if(command==='git.status'&&input.folderId==='h')return conflictStatus;
  if(command==='git.mutate')return gitStatus;
  if(command==='git.pullRequests')return {available:true,items:prs};
  if(command==='git.conflicts')return input.folderId==='h'?{operation:'rebase',currentLabel:'feat/x',incomingLabel:'main',incomingSubject:'main work',files:[{path:'src/merge.ts',status:'UU',description:'Both modified',resolved:false}],canContinue:false}:{operation:null,currentLabel:'HEAD',incomingLabel:'incoming',incomingSubject:null,files:[],canContinue:false};
  if(command==='git.info')return {branch:'feat/x',detached:false,fetchedAt:null,hasRemote:true,worktree:null};
  if(command==='git.log')return {commits,hasMore:false,skip:0};
  if(command==='git.branches')return {current:'feat/x',detached:false,local:[{name:'feat/x'},{name:'main'}],recent:[],truncated:false};
  if(command==='github.pr.log')return {repo:'o/r',items:[logRow,{...logRow,number:58,state:'merged',title:'Finished work'}],more:false};
  if(command==='github.pr.get'&&input.number===57)return logRow;
  if(command==='github.pr.checks'&&input.number===57)return {headSha:'checksha',items:[],summary:{passed:watchChecksPassed?3:2,failed:watchChecksPassed?0:1,pending:0,skipped:0}};
  if(command==='github.pr.checks' && rerunning)return {headSha:'h1',items:[{id:'c1',name:'build',status:'in_progress'}],summary:{passed:0,failed:0,pending:1,skipped:0}};
  if(command==='github.pr.checks')return {headSha:'h1',items:[{id:'c1',name:'build',kind:'check',status:'completed',conclusion:'failure'},{id:'c2',name:'lint',kind:'check',status:'completed',conclusion:'success'},{id:'c3',name:'e2e',kind:'check',status:'in_progress',conclusion:null}],summary:{passed:1,failed:1,pending:1,skipped:0}};
  if(command==='github.pr.get')return {number:9,nodeId:'n',title:'Ship it',body:'## Verification\n\nPassed **12 tests**.',url:'https://github.com/o/r/pull/9',state:'open',draft:false,author:'ada',headRef:'feat/x',headSha:'h1',baseRef:'main',mergeable:true,mergeableState:'unstable',additions:4,deletions:2,changedFiles:1,commits:2,requestedReviewers:[],createdAt:'',updatedAt:''};
  if(command==='github.repo')return {nameWithOwner:'o/r',url:'',defaultBranch:'main',mergeMethods:['squash'],viewerCanPush:true};
  if(command==='github.pr.files')return {headSha:'h1',items:[],truncated:false};
  if(command==='github.pr.threads')return {items:[]};
  if(command==='github.pr.conversation')return {comments:[],reviews:[{id:1,author:'bob',state:'APPROVED',body:'',submittedAt:''},{id:2,author:'cy',state:'CHANGES_REQUESTED',body:'Fix it',submittedAt:''}]};
  if(command==='ci.repair.list')return [];
  if(command==='chat.editOwners')return [];
  if(command==='files.list')return listing[input.path??'']??[];
  if(command==='files.search')return {entries:[{name:'app.tsx',path:'src/app.tsx',kind:'file'}],truncated:false};
  if(command==='git.changes'&&input.folderId==='g')throw new Error("git.changes: Error invoking remote method 'muster:invoke': Error: Not a git repository: /tmp/plain");
  if(command==='review.changes'&&input.folderId==='g')throw new Error("review.changes: Error invoking remote method 'muster:invoke': Error: Not a git repository: /tmp/plain");
  if(command==='git.status'&&input.folderId==='g')throw new Error("git.status: Error invoking remote method 'muster:invoke': Error: Not a git repository: /tmp/plain");
  if(command==='git.changes')return [{path:'src/app.tsx',status:'modified',adds:4,dels:2},{path:'docs/new.md',previousPath:'docs/old.md',status:'renamed',adds:0,dels:0},{path:'logo.png',status:'added',adds:0,dels:0},{path:'gone.txt',status:'deleted',adds:0,dels:3},{path:'new.txt',status:'untracked',adds:1,dels:0}];
  if(command==='files.read')return {path:input.path,text:'x',truncated:false};
  if(command==='app.snapshot')return {version:1,chats:[{id:'c',title:'Chat',folderId:'f',status:'completed',updatedAt:'',pinned:false,archived:false,draft:'',model:'m',mode:'agent'}],folders:[{id:'f',name:'Repo',path:'/repo'},{id:'h',name:'Rebasing',path:'/rebasing'}],projects:[],activeChatId:'c'};
  if(command==='chat.timeline')return {items:[],revision:0};
  if(command==='processes.summary')return {revision:1,sessions:[]};
  return undefined;
}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const {act}=await import('react');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=false;
const store=await import('../src/renderer/store');
const {FileTree}=await import('../src/renderer/components/FileTree');
const view=await import('../src/renderer/resourceViewState');
const {recordClosedTab,recentlyClosedTabs,addressFromQuery}=await import('../src/renderer/components/ResourceAddMenu');
const {Workspace}=await import('../src/renderer/components/Workspace');
const {GitActions}=await import('../src/renderer/components/GitActions');

// --- File tree: role=tree, arrow keys, expansion that survives a remount -------------------------
const host=document.getElementById('root')!;
let root=createRoot(host);
root.render(<FileTree folderId="f" path=""/>);
await delay(350);
assert.ok(host.querySelector('[role="tree"]'),'the explorer is an ARIA tree');
const rows=()=>Array.from(host.querySelectorAll<HTMLElement>('[role="treeitem"]'));
assert.deepEqual(rows().map(row=>row.textContent),['src','README.md','package.json']);
assert.equal(rows()[0].getAttribute('aria-expanded'),'false');
assert.equal(rows()[0].getAttribute('tabindex'),'0','the first row is the tree tab stop');
assert.equal(host.querySelector('[data-kind="markdown"]')?.getAttribute('data-tone'),'accent','files carry per-extension icons');
const key=(target:HTMLElement,name:string)=>{const event=new window.Event('keydown',{bubbles:true,cancelable:true});Object.defineProperty(event,'key',{value:name});target.dispatchEvent(event);};
let focused='';
window.HTMLElement.prototype.focus=function(){focused=this.textContent??'';};
key(rows()[0],'ArrowDown');
assert.equal(focused,'README.md','Down moves to the next row');
key(rows()[1],'ArrowUp');
assert.equal(focused,'src','Up moves to the previous row');
key(rows()[0],'ArrowRight');
await delay(350);
assert.equal(view.isExpanded('f','src'),true,'Right expands a folder');
assert.deepEqual(rows().map(row=>row.textContent),['src','app.tsx','README.md','package.json']);
assert.equal(rows()[1].getAttribute('aria-level'),'2');
key(rows()[1],'ArrowLeft');
assert.equal(focused,'src','Left on a child climbs to its folder');
root.unmount();
root=createRoot(host);
root.render(<FileTree folderId="f" path=""/>);
await delay(50);
assert.deepEqual(rows().map(row=>row.textContent),['src','app.tsx','README.md','package.json'],'expansion survives a tab switch remount');
key(rows()[0],'ArrowLeft');
await delay(50);
assert.equal(view.isExpanded('f','src'),false,'Left collapses an open folder');
assert.match(saved.get('muster.resourceView.expanded.v1')??'',/^\[\]$/,'expansion is mirrored to sessionStorage');
root.unmount();

// --- '+' menu helpers ---------------------------------------------------------------------------
for(let index=0;index<12;index++)recordClosedTab({id:`file:f:${index}.md`,kind:'file',folderId:'f',path:`${index}.md`,title:`${index}.md`});
assert.equal(recentlyClosedTabs().length,10,'recently closed keeps the last ten');
assert.equal(recentlyClosedTabs()[0].title,'11.md','most recent first');
assert.equal(addressFromQuery('notes.md'),null,'file names are not URLs');
assert.equal(addressFromQuery('example.com/docs'),'https://example.com/docs');
assert.equal(addressFromQuery('localhost:5173'),'http://localhost:5173/');

// --- Workspace: '+' after the tabs, Terminal label, Changes list details ---------------
await store.boot();
await delay(50);
root=createRoot(host);
root.render(<Workspace/>);
await delay(50);
assert.deepEqual(Array.from(host.querySelectorAll('.resource-launchers button')).map(button=>button.textContent),['Changes','Browser','Terminal','Files'],'the Terminal tile opens a real PTY terminal (W2-C), so it is labelled Terminal');
const reviewFailures:unknown[]=[];
const typeQuery=(input:HTMLInputElement,value:string)=>{
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')!.set!.call(input,value);
  input.dispatchEvent(new window.Event('input',{bubbles:true}));
};
const waitForReview=async(test:()=>unknown)=>{for(let i=0;i<100;i++){if(test())return;await delay(25);}assert.fail(String(test));};
// Spec: MUS-SPEC-07-954A (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-954a)
await check('a new workspace searches files and URLs and exposes Git before opening a tab',async()=>{
  const input=host.querySelector<HTMLInputElement>('.resource-empty input[aria-label="Open file or URL"]');
  assert.ok(input,'missing direct file and URL search');
  typeQuery(input,'app.tsx');
  await waitForReview(()=>host.querySelector('.resource-empty [role="option"]')?.textContent?.includes('app.tsx'));
  typeQuery(input,'localhost:5173');
  await waitForReview(()=>host.querySelector('.resource-empty [role="option"]')?.textContent?.includes('http://localhost:5173'));
  key(input,'Escape');await waitForReview(()=>input.value==='');
  const git=host.querySelector<HTMLButtonElement>('[aria-label="Open Git workspace for Repo"]');
  assert.ok(git);git.click();
  await waitForReview(()=>store.getState().activeTabId==='git:f');
  await waitForReview(()=>host.querySelector('.git-review-space'));
}).catch(error=>reviewFailures.push(error));
store.openChangesTab('f','Repo');
await delay(150);
assert.ok(host.querySelector('.workspace-head > .resource-add-trigger'),'a + trigger follows the tab strip once tabs are open');
// One Git tab per folder, named for it.
assert.deepEqual(store.getState().tabs.filter(t=>t.folderId==='f').map(t=>[t.id,t.kind,t.gitView]),[['git:f','git','changes']],'Changes opens the folder\'s one Git tab');
assert.ok(Array.from(host.querySelectorAll('.workspace-tab-title')).some(node=>node.textContent==='Git · Repo'));
const gitTab=()=>host.querySelector<HTMLElement>('[data-testid="git-tab"]')!;
const segments=()=>Array.from(host.querySelectorAll<HTMLButtonElement>('.git-segment')).map(button=>(button.getAttribute('data-view')??'')+':'+(button.textContent??''));
assert.deepEqual(segments(),['changes:Changes5','history:History'],'Changes · History; no Pull request segment without a PR');
// Branch chip in the accent, diverged ahead/behind in red.
assert.equal(host.querySelector('.git-tab-branch .git-ref')?.className,'git-ref is-current');
assert.equal(host.querySelector('.git-tab-branch .git-ref')?.textContent,'feat/x');
assert.equal(host.querySelector('.git-tab-branch .git-sync')?.getAttribute('data-sync'),'diverged','↑2 ↓1 reads as diverged');
assert.match(host.querySelector('.git-tab-branch .git-sync')?.textContent??'',/↑2.*↓1/);
// Spec: MUS-SPEC-08-955A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-955a)
await check('a Git review filters folders and changes the active diff without adding tabs',async()=>{
  const start=host.querySelector<HTMLButtonElement>('[aria-label="Review files"]');
  assert.ok(start,'missing in-place Git review');
  start.click();
  await waitForReview(()=>host.querySelector('.git-review-space .diff-view'));
  const search=host.querySelector<HTMLInputElement>('[aria-label="Filter changed files"]')!;
  assert.ok(host.querySelector('.git-review-space summary')?.textContent);
  typeQuery(search,'docs/old');
  await waitForReview(()=>host.querySelectorAll('.git-review-file').length===1);
  assert.match(host.querySelector('.git-review-file')!.textContent!,/new.md/);
  await waitForReview(()=>calls.some(c=>c.command==='review.fileDiff' && c.input.path==='docs/new.md'));
  key(search,'Escape');await waitForReview(()=>host.querySelectorAll('.git-review-file').length===5);
  host.querySelector<HTMLButtonElement>('.git-review-file[title="src/app.tsx"]')!.click();
  await waitForReview(()=>host.querySelector('.git-review-space .diff-head .file-path')?.textContent?.includes('src/app.tsx'));
  assert.equal(host.querySelectorAll('.git-review-space .diff-view').length,1);
  assert.deepEqual(store.getState().tabs.map(tab=>tab.id),['git:f']);
  host.querySelector<HTMLButtonElement>('[aria-label="Back to changes"]')!.click();
  await waitForReview(()=>host.querySelector('[data-testid="git-section-staged"]'));
}).catch(error=>reviewFailures.push(error));
assert.deepEqual(reviewFailures,[]);
// Spec: MUS-SPEC-08-957B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-957b)
await check('watch a pull request and retain observed check changes across closing the log',async()=>{
  const press=async(label:string)=>{
    const button=host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    assert.ok(button,label);button.click();await delay(40);
  };
  await press('Pull requests');
  await waitForReview(()=>host.textContent?.includes('Review dispatch'));
  assert.match(host.textContent!,/Finished work/);
  await press('Watch #57');
  await waitForReview(()=>host.querySelector('.pr-observations')?.textContent?.includes('1 failed'));
  watchChecksPassed=true;
  await press('Refresh pull requests');
  await waitForReview(()=>host.querySelector('.pr-observations')?.textContent?.includes('3 passed'));
  await press('Refresh pull requests');
  await press('Pull requests');
  await press('Pull requests');
  await waitForReview(()=>host.querySelector('.pr-observations')?.textContent?.includes('1 failed'));
  assert.equal(host.querySelectorAll('.pr-observations li').length,2);
  await press('Stop watching #57');
  assert.ok(host.querySelector('[aria-label="Watch #57"]'));
  await press('Pull requests');
});
// Spec: MUS-SPEC-08-958A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-958a)
await check('a linked pull request opens beside chat with summary changes and copy feedback',async()=>{
  const {MessageBody}=await import('../src/renderer/components/MessageBody');
  const container=document.createElement('div');document.body.appendChild(container);
  const reply=createRoot(container);
  reply.render(<MessageBody text="[PR #9](https://github.com/o/r/pull/9) and [Other](https://github.com/other/r/pull/9)"/>);
  await waitForReview(()=>container.querySelectorAll('a').length===2);
  const links=container.querySelectorAll('a');
  links[0].click();
  await waitForReview(()=>host.querySelector('.pr-detail .pr-title'));
  assert.equal(store.getState().activeTabId,'pull:f:9');
  assert.ok(store.getState().tabs.some(t=>t.id==='git:f'));
  assert.match(host.querySelector('.pr-detail .pr-title')!.textContent!,/Ship it/);
  assert.equal(host.querySelector('.pr-detail .pr-markdown strong')?.textContent,'12 tests');
  assert.match(host.querySelector('.pr-detail')!.textContent!,/1 failing/);
  const copy=host.querySelector<HTMLButtonElement>('[aria-label="Copy pull request link"]')!;
  copy.click();
  await waitForReview(()=>copy.getAttribute('aria-label')==='Link copied');
  assert.equal(calls.filter(c=>c.command==='clipboard.write').at(-1)?.input.text,'https://github.com/o/r/pull/9');
  const tabs=host.querySelectorAll<HTMLButtonElement>('.pr-detail [role=tab]');
  assert.match(tabs[1].textContent!,/Changes.*\+4.*−2/);
  tabs[1].click();await waitForReview(()=>tabs[1].getAttribute('aria-selected')==='true');
  tabs[0].click();await waitForReview(()=>host.querySelector('.pr-detail .pr-markdown strong'));
  // Spec: MUS-SPEC-08-960A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-960a)
  await check('pending checks do not imply a failed pull request',async()=>{
    rerunning=true;
    host.querySelector<HTMLButtonElement>('[aria-label="Refresh pull request"]')!.click();
    await waitForReview(()=>host.querySelector('.pr-detail-facts .lucide-circle-dot')?.parentElement?.textContent==='1 running');
    assert.doesNotMatch(host.querySelector('.pr-detail-facts')!.textContent!,/failing|failed/i);
    rerunning=false;
  });
  links[1].click();
  await waitForReview(()=>store.getState().tabs.some(t=>t.kind==='browser'&&t.url?.includes('other/r/pull/9')));
  assert.equal(store.getState().tabs.filter(t=>t.kind==='pullRequest').length,1);
  for(const tab of store.getState().tabs.filter(t=>t.kind==='browser'||t.kind==='pullRequest'))store.closeTab(tab.id);
  reply.unmount();container.remove();
  await waitForReview(()=>host.querySelector('[data-testid="git-section-staged"]'));
});
// Staged and not-staged sections, visually distinct, each row coloured by its status.
const section=(side:string)=>host.querySelector<HTMLElement>(`[data-testid="git-section-${side}"]`);
assert.ok(section('staged')?.classList.contains('is-staged'),'a Staged section');
assert.ok(section('unstaged')?.classList.contains('is-unstaged'),'a Not staged section');
assert.equal(section('conflict'),null,'no Conflicts section without conflicts');
const rowsIn=(side:string)=>Array.from(section(side)!.querySelectorAll<HTMLElement>('.change-row')).map(row=>({text:row.textContent??'',badge:row.querySelector('.git-status')!.className,code:row.querySelector('.git-status')!.getAttribute('data-status')}));
const staged=rowsIn('staged'), unstaged=rowsIn('unstaged');
assert.match(staged[0].text,/docs\/old\.md.*docs\/new\.md/,'renames show old → new');
assert.deepEqual([staged[0].badge,staged[0].code],['git-status git-tone-renamed','R'],'renamed is blue R');
assert.match(staged[1].text,/logo\.png.*Binary/,'binary files are marked');
assert.deepEqual([staged[1].badge,staged[1].code],['git-status git-tone-added','A'],'added is green A');
assert.match(unstaged[0].text,/app\.tsx.*\+4.*−2/,'per-file additions and deletions');
assert.deepEqual([unstaged[0].badge,unstaged[0].code],['git-status git-tone-modified','M'],'modified is amber M');
assert.deepEqual([unstaged[1].badge,unstaged[1].code],['git-status git-tone-deleted','D'],'deleted is red D');
assert.ok(section('unstaged')!.querySelector('.git-name-deleted'),'a deleted file name is struck through');
assert.deepEqual([unstaged[2].badge,unstaged[2].code],['git-status git-tone-untracked','U'],'untracked is green U');
assert.equal(section('unstaged')!.querySelector('.change-adds')?.className,'change-adds git-add','additions use the shared add colour');
assert.equal(section('unstaged')!.querySelector('.change-dels')?.className,'change-dels git-del','deletions use the shared delete colour');
// Stage / Unstage per row; the commit box names what it commits.
(host.querySelector('button[aria-label="Stage src/app.tsx"]') as HTMLButtonElement).click();
await delay(60);
assert.deepEqual(calls.filter(c=>c.command==='git.mutate').at(-1)?.input,{folderId:'f',operation:'stage',revision:'r1',paths:['src/app.tsx']});
const commitButton=host.querySelector<HTMLButtonElement>('.git-commit-box button[type="submit"]')!;
assert.equal(commitButton.textContent,'Commit 2 staged');
assert.equal(commitButton.disabled,true,'no commit without a message');
// "Compare against" replaces the old "baseline" wording.
assert.match(host.querySelector('.review-baseline-trigger')?.textContent??'',/Compare against.*Last commit/);
// Opening either side of a file must not change the Changes picker or hide its commit box.
const reviewState=await import('../src/renderer/reviewState');
for(const [side,path,baseline] of [['unstaged','src/app.tsx','unstaged'],['staged','docs/new.md','staged']] as const){
  const row=Array.from(section(side)!.querySelectorAll<HTMLButtonElement>('.change-row')).find(row=>row.textContent?.includes(path.split('/').pop()!))!;
  row.click();await delay(100);
  assert.equal(reviewState.reviewBaselineFor('f'),'head','opening a diff preserves the Changes comparison');
  assert.equal(store.getState().tabs.find(tab=>tab.id===`diff:f:${path}`)?.reviewBaseline,baseline,'the diff compares the selected side');
  store.closeTab(`diff:f:${path}`);await delay(80);
  assert.match(host.querySelector('.review-baseline-trigger')?.textContent??'',/Last commit/);
  assert.ok(host.querySelector('.git-commit-box'),'closing a diff keeps the commit box');
}
const discard=()=>host.querySelector<HTMLButtonElement>('button[aria-label="Discard new.txt"]');
const confirmation=()=>document.querySelector<HTMLElement>('[data-testid="git-discard-confirm"]');
const confirmAction=(label:string)=>Array.from(confirmation()!.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent===label)!;
assert.ok(discard(),'untracked rows offer Discard');
assert.equal(host.querySelector('button[aria-label="Discard src/app.tsx"]'),null,'tracked files are not offered Trash');
discard()!.click();await delay(30);
assert.match(confirmation()?.textContent??'',/Move new.txt to Trash/);
assert.equal(calls.filter(call=>call.command==='files.trash').length,0,'opening confirmation does not discard');
confirmAction('Cancel').click();await delay(30);
assert.equal(confirmation(),null);
assert.equal(calls.filter(call=>call.command==='files.trash').length,0,'cancelling leaves the file alone');
store.openTab({id:'file:f:new.txt',kind:'file',folderId:'f',path:'new.txt',title:'new.txt'},{preview:false});store.activateTab('git:f');await delay(60);
discard()!.click();await delay(30);
trashFails=true;
confirmAction('Move to Trash').click();await delay(50);
assert.match(confirmation()?.textContent??'',/Trash unavailable/,'a failed discard stays open with its error');
trashFails=false;
confirmAction('Move to Trash').click();await delay(80);
assert.equal(confirmation(),null);
assert.equal(store.getState().tabs.some(tab=>tab.id==='file:f:new.txt'),false,'discarding from Changes closes the file\'s open editor tab');
assert.deepEqual(calls.filter(call=>call.command==='files.trash').at(-1)?.input,{folderId:'f',path:'new.txt'});
await store.openDiff('f','new.txt','unstaged');await delay(120);
assert.ok(host.querySelector('.diff-head button[aria-label="Discard new.txt"]'),'the untracked diff also offers Discard');
reviewState.setReviewBaseline('f',{ref:'main'});await delay(30);
host.querySelector<HTMLButtonElement>('.diff-head .review-baseline-trigger')!.click();await delay(50);
const lastCommit=Array.from(document.querySelectorAll<HTMLElement>('.review-baseline-item')).find(item=>item.textContent?.includes('Last commit'))!;
lastCommit.click();await delay(80);
assert.equal(store.getState().tabs.find(tab=>tab.id==='diff:f:new.txt')?.reviewBaseline,'head','changing a diff comparison updates only that tab');
assert.deepEqual(reviewState.reviewBaselineFor('f'),{ref:'main'},'the diff picker leaves the Changes comparison alone');
reviewState.setReviewBaseline('f','head');await delay(30);
host.querySelector<HTMLButtonElement>('.diff-head button[aria-label="Discard new.txt"]')!.click();await delay(30);
confirmAction('Move to Trash').click();await delay(80);
assert.equal(store.getState().tabs.some(tab=>tab.id==='diff:f:new.txt'),false,'successful discard closes the stale diff');
assert.equal(reviewState.reviewBaselineFor('f'),'head');
assert.ok(host.querySelector('.git-commit-box'));
// Explicit comparisons used outside the working-tree sections are inherited when opening a diff.
reviewState.setReviewBaseline('f',{ref:'main'});
await store.openDiff('f','src/app.tsx');await delay(60);
assert.deepEqual(store.getState().tabs.find(tab=>tab.id==='diff:f:src/app.tsx')?.reviewBaseline,{ref:'main'});
store.closeTab('diff:f:src/app.tsx');await delay(60);
assert.deepEqual(reviewState.reviewBaselineFor('f'),{ref:'main'});
assert.match(host.querySelector('.review-baseline-trigger')?.textContent??'',/main/);
reviewState.setReviewBaseline('f','head');await delay(60);
// Segment navigation: Changes → History (with its lane graph and coloured refs).
(host.querySelector('.git-segment[data-view="history"]') as HTMLButtonElement).click();
await delay(250);
assert.equal(store.getState().tabs.find(t=>t.id==='git:f')?.gitView,'history','the segment is kept on the tab');
assert.equal(gitTab().getAttribute('data-view'),'history');
for(let i=0;i<60&&!host.querySelector('.git-history-row');i++)await delay(50); // the History segment is a lazy chunk
assert.ok(host.querySelector('[data-testid="git-history"].is-embedded'),'History renders inside the Git tab');
const firstCommit=host.querySelector('.git-history-row')!;
assert.ok(firstCommit.querySelector('svg.git-graph circle.git-graph-dot.is-merge'),'a merge commit is marked in the lane column');
assert.ok(host.querySelectorAll('.git-history-row svg.git-graph').length>=3,'every row draws its lanes');
assert.ok(firstCommit.classList.contains('is-merge'));
const refKinds=Array.from(firstCommit.querySelectorAll('.git-ref')).map(chip=>`${chip.getAttribute('data-ref-kind')}:${chip.textContent}`);
assert.deepEqual(refKinds,['head:HEAD','current:feat/x','remote:origin/feat/x','tag:v2'],'HEAD, current branch, remote branch and tag each get their own colour class');
// A PR for the branch adds the Pull request segment; the summary card's "View pull request" lands on it.
prs=[{number:9,title:'Ship it',url:'https://github.com/o/r/pull/9',state:'OPEN',headRefName:'feat/x',isDraft:false}];
store.openPullRequestTab('f',9,'Ship it');
for(let i=0;i<60&&!host.querySelector('.pr-view');i++)await delay(50); // the Pull request segment is a lazy chunk
await delay(100);
assert.deepEqual(store.getState().tabs.filter(t=>t.folderId==='f').map(t=>[t.id,t.gitView,t.prNumber]),[['git:f','pullRequest',9]],'no second tab: the Git tab switches to its Pull request segment');
assert.deepEqual(segments().map(s=>s.split(':')[0]),['changes','history','pullRequest']);
assert.match(segments()[2],/Pull request #9/);
assert.ok(host.querySelector('.git-segment[data-view="pullRequest"] .pr-state.is-open'),'the segment icon is the open (green) PR state');
assert.equal(host.querySelector('.git-segment[data-view="pullRequest"] .git-dot')?.getAttribute('data-check'),'failure','failing CI shows as a red dot on the segment');
assert.equal(host.querySelector('.pr-view .git-state-pill.pr-state')?.getAttribute('data-pr-state'),'open');
assert.equal(host.querySelector('.pr-view .git-state-pill.pr-state')?.textContent,'Open');
await delay(100);
const reviews=Array.from(host.querySelectorAll('.pr-comment .review-state')).map(pill=>pill.getAttribute('data-review-state'));
assert.deepEqual(reviews,['approved','changes'],'review states are coloured: approved green, changes requested red');
// CI failing banner → View checks opens the PR on its Checks section, with the check states coloured.
const banner=host.querySelector('[data-testid="ci-banner"]')!;
assert.match(banner.textContent??'',/1 check failing on #9.*build/);
assert.ok(banner.querySelector('.ci-repair'),'the banner offers the Fix repair task');
(host.querySelector('.git-segment[data-view="changes"]') as HTMLButtonElement).click();
await delay(120);
assert.ok(host.querySelector('[data-testid="ci-banner"]'),'the CI banner stays visible on every segment');
(Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="ci-banner"] button')).find(b=>b.textContent==='View checks'))!.click();
await delay(300);
assert.equal(store.getState().tabs.find(t=>t.id==='git:f')?.gitView,'pullRequest');
assert.match(host.querySelector('.pr-section-tab[aria-selected="true"]')?.textContent??'',/^Checks/,'View checks lands on the Checks section');
const checkStates=Array.from(host.querySelectorAll('.pr-check-row [data-check]')).map(icon=>icon.getAttribute('data-check'));
assert.deepEqual(checkStates,['failure','success','pending'],'checks: failure red, success green, running amber');
// Keyboard: ← from the Pull request segment goes to History.
host.querySelector('.git-segments')!.dispatchEvent(Object.assign(new window.Event('keydown',{bubbles:true,cancelable:true}),{key:'ArrowLeft'}));
await delay(60);
assert.equal(store.getState().tabs.find(t=>t.id==='git:f')?.gitView,'history');
// A rebase in progress: the banner leads to the resolver, and the conflicted file has its own section.
store.openChangesTab('h','Rebasing');
await delay(250);
const conflictBanner=host.querySelector('[data-testid="conflict-banner"]')!;
assert.match(conflictBanner.textContent??'',/Rebase in progress.*feat\/x.*main.*src\/merge\.ts.*Both modified.*Resolve/);
assert.equal(section('conflict')?.querySelector('.git-status')?.className,'git-status git-tone-conflict','a conflict is an orange C with a warning icon');
assert.ok(section('conflict')?.querySelector('.git-status svg'),'the conflict badge carries an icon');
(conflictBanner.querySelector('.git-conflict-resolve') as HTMLButtonElement).click();
await delay(60);
assert.equal(store.getState().activeTabId,'conflict:h:src/merge.ts','Resolve opens the conflict resolver');
assert.equal(host.querySelector('.git-commit-box button[type="submit"]'),null,'the resolver replaced the Git tab on screen');
store.activateTab('git:f');
await delay(60);
(host.querySelector('.resource-add-trigger') as HTMLButtonElement).click();
await delay(80);
const options=()=>Array.from(document.querySelectorAll('.resource-add-option')).map(option=>option.textContent??'');
assert.ok(options().some(text=>text.startsWith('Browser')),'the menu offers resource types: '+options().join(' | '));
assert.ok(options().some(text=>text.startsWith('Subagents')));
assert.ok(options().some(text=>text.startsWith('11.md')),'recently closed resources are listed');
const option=Array.from(document.querySelectorAll<HTMLElement>('.resource-add-option')).find(item=>item.textContent?.startsWith('Files'))!;
option.click();
await delay(80);
assert.equal(store.getState().activeTabId,'files:f','choosing Files opens the folder explorer');
assert.equal(document.querySelectorAll('.resource-add-option').length,0,'choosing an option closes the menu');
assert.ok(host.querySelector('.files-explorer [role="tree"]'),'the Files tab is the folder tree');
assert.ok(!host.querySelector('.files-explorer .change-row'),'the Files tab does not repeat the Changes list');
// The terminal is always "Terminal": + menu, tab title (including older saved titles).
(host.querySelector('.resource-add-trigger') as HTMLButtonElement).click();
await delay(80);
assert.ok(options().some(text=>text.startsWith('Terminal')),'the + menu names it Terminal: '+options().join(' | '));
assert.ok(!options().some(text=>text.startsWith('Commands')),'no separate "Commands" entry');
(host.querySelector('.resource-add-trigger') as HTMLButtonElement).click();await delay(40);
store.openTab({id:'processes:c',kind:'processes',chatId:'c',title:'Commands · Local commands'});store.activateTab('files:f'); // the PTY view itself needs a real DOM
await delay(80);
assert.ok(Array.from(host.querySelectorAll('.workspace-tab-title')).some(node=>node.textContent==='Terminal'),'a saved "Commands · …" title renders as Terminal: '+Array.from(host.querySelectorAll('.workspace-tab-title')).map(n=>n.textContent).join('|')+' '+JSON.stringify(store.getState().tabs.map(t=>t.id)));
assert.ok(!Array.from(host.querySelectorAll('.workspace-tab-title')).some(node=>/Commands/.test(node.textContent??'')));
// A folder without Git: calm neutral state, no raw IPC text, no "vs HEAD" baseline, no counts.
store.openChangesTab('g','Plain');
await delay(120);
assert.match(host.querySelector('.resource-neutral')?.textContent??'',/Not a Git repository/,'non-git folders show a neutral state');
assert.ok(!/Error invoking|git\.changes/.test(host.textContent??''),'raw IPC error strings never reach the pane');
assert.ok(!host.querySelector('.review-baseline-trigger'),'no baseline picker without a repository');
assert.ok(!host.querySelector('.change-counts'),'no change counts without a repository');
// New-chat draft: an empty pane with working tiles, never the previous chat's tabs.
const draftModule=await import('../src/renderer/newChatDraft');
draftModule.openNewChat();
await delay(60);
assert.equal(host.querySelectorAll('.workspace-tab').length,0,'the draft does not show the previous chat\'s tabs');
assert.deepEqual(Array.from(host.querySelectorAll('.resource-launchers button')).map(button=>button.textContent),['Changes','Browser','Files'],'draft tiles are the ones that work for its folder');
assert.match(host.querySelector('.resource-launchers-note')?.textContent??'',/Terminal/,'one line says why Terminal is absent');
Array.from(host.querySelectorAll<HTMLButtonElement>('.resource-launchers button')).find(button=>button.textContent==='Files')!.click();
await delay(80);
assert.deepEqual(Array.from(host.querySelectorAll('.workspace-tab-title')).map(node=>node.textContent),['Repo'],'a tile opened from the draft shows, even when the previous chat had it open');
draftModule.closeNewChat();
await delay(60);
assert.ok(host.querySelectorAll('.workspace-tab').length>1,'leaving the draft restores the chat\'s tabs');
root.unmount();

// GitActions itself (rendered standalone, e.g. from the resource-pane overview) must reach the same
// quiet neutral state on its own — it reads its own `git.status` independently of the Changes tab's
// `notRepo` gating, so it needs its own not-a-repo handling rather than relying on a parent to hide it.
root=createRoot(host);
root.render(<GitActions folderId="g"/>);
await delay(120);
assert.match(host.querySelector('.git-actions-neutral')?.textContent??'',/Not a Git repository/,'GitActions reads a non-repo folder as neutral, not a red error');
assert.ok(!host.querySelector('.git-action-error'),'no red error row');
assert.ok(!host.querySelector('.git-actions-trigger'),'no Repository disclosure, Refresh button or commit form for a non-repo folder');
assert.ok(!/Error invoking|git\.status/.test(host.textContent??''),'raw IPC error strings never reach GitActions either');
root.unmount();

console.log('PASS: file tree ARIA keys and retained expansion; + menu resource types and recents; Terminal naming; one Git tab per folder with Staged / Not staged / Conflicts sections, status colour classes (M amber, A/U green, D red, R blue, C conflict), coloured counts, refs, ahead/behind, PR/review/check states; Changes → History → Pull request navigation (click, ← key, summary routing); CI banner → Checks and conflict banner → resolver; Files tab is the tree; non-git neutral state; draft shows an empty pane; GitActions non-git neutral state');
process.exit(0);
