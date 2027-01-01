/** Run with npm run test:renderer (suite pr-detail-dom): the pull request detail view (#1331) against a fake GitHub bridge,
 *  synthetic data only. Merge confirms in place and disarms after 3 s or on Esc; a blocked merge shows its reason and never
 *  arms; #1317's stale head still blocks it; the title renames on Enter and cancels on Esc; the ⋯ menu follows the viewer's
 *  permissions; the checks popover counts; the header condenses on scroll; the same view renders on a page and in a pane. */
import {check} from './dom-check.ts';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
const saved=new Map<string,string>();
const storage={getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>{saved.set(key,value);},removeItem:(key:string)=>{saved.delete(key);}};
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}unobserve(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:storage,sessionStorage:storage});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:224,height:30,left:0,top:0,right:224,bottom:30});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLElement.prototype.scrollIntoView=function(){};
for(const name of ['KeyboardEvent','MouseEvent','PointerEvent','FocusEvent'])if(!(window as any)[name])(window as any)[name]=class extends window.Event {constructor(type:string,init:any={}){super(type,init);Object.assign(this,init);}};
// The header's fold measures 120px, its condensed row 24px (linkedom has no layout).
Object.defineProperty(window.HTMLElement.prototype,'scrollHeight',{configurable:true,get(){return this.classList?.contains('prd-fold-inner')?(this.querySelector('.prd-condensed-line')?24:120):0;}});

// --- Fake GitHub -----------------------------------------------------------------------------------
const calls:{command:string;input:any}[]=[];
let head='aaa1111', author='octo', viewer='rev', state='open', write=true, title='Add widget', blockThreads=false;
let updateFails='';
const checks=()=>({headSha:head,items:[
  {id:'c1',name:'build',kind:'check',status:'completed',conclusion:'failure',url:'https://ci.example/build'},
  {id:'c2',name:'lint',kind:'check',status:'completed',conclusion:'failure'},
  {id:'c3',name:'unit',kind:'check',status:'completed',conclusion:'success'},
  {id:'c4',name:'e2e',kind:'check',status:'completed',conclusion:'success'}],summary:{passed:2,failed:2,pending:0,skipped:0}});
const pull=()=>({number:7,nodeId:'n',title,body:'Adds the widget.',url:'https://github.com/acme/widgets/pull/7',state,draft:false,author,headRef:'feature/widget',headSha:head,baseRef:'main',
  mergeable:true,mergeableState:'clean',additions:3,deletions:1,changedFiles:1,commits:1,requestedReviewers:['sam'],labels:['enhancement'],createdAt:'2027-01-01T00:00:00Z',updatedAt:'2027-01-01T00:00:00Z',
  headRepo:'acme/widgets',autoMerge:null,behindBy:2,viewerPermissions:{merge:write,write,triage:write},capabilities:{mergeMethods:['merge','squash','rebase'],autoMerge:false,updateBranch:true,deleteBranch:true}});
(window as any).muster={subscribe(){return()=>undefined;},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='github.pr.get')return pull();
  if(command==='github.repo')return {nameWithOwner:'acme/widgets',url:'https://github.com/acme/widgets',defaultBranch:'main',mergeMethods:['merge','squash','rebase'],viewerCanPush:write,forge:'github',...(input.viewer?{viewerLogin:viewer}:{})};
  if(command==='github.pr.checks')return checks();
  if(command==='github.pr.mergeRules')return {requiresConversationResolution:blockThreads,unresolvedThreads:blockThreads?1:0,unresolvedThreadsBlockMerge:blockThreads};
  if(command==='github.pr.conversation')return {comments:[],reviews:[]};
  if(command==='github.pr.files')return {headSha:input.headSha??head,items:[],truncated:false};
  if(command==='github.pr.threads')return {items:[]};
  if(command==='github.pr.update'){if(updateFails)throw new Error(`github.pr.update: GitHubError: ${updateFails}`);if(input.title)title=input.title;return pull();}
  if(command==='github.pr.merge')return {merged:true,sha:'m',message:'Merged.'};
  if(command==='ci.repair.list')return [];
  if(command==='clipboard.write')return undefined;
  if(command==='app.snapshot')return {version:1,chats:[],folders:[{id:'f',name:'widgets',path:'/widgets'}],projects:[],activeChatId:null};
  return undefined;
}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=false;
const {PullRequestDetail}=await import('../src/renderer/components/pulls/PullRequestDetail');
const {PullRequestTab}=await import('../src/renderer/components/PullRequestTab');
const host=document.getElementById('root')!;
const until=async(test:()=>unknown,what:string,tries=80)=>{for(let i=0;i<tries;i++){if(test())return;await delay(25);}assert.fail(`timed out waiting for ${what}`);};
const merge=()=>host.querySelector<HTMLButtonElement>('button[data-action="merge"]')!;
const menuItems=()=>Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"],[role="menuitemradio"]')).map(item=>item.getAttribute('aria-label')??item.textContent?.trim()??'');
const props=(node:Element)=>(node as any)[Object.keys(node).find(key=>key.startsWith('__reactProps'))!];
const type=async(input:HTMLInputElement,value:string)=>{input.value=value;props(input).onChange({target:input,currentTarget:input});await delay(20);};
const key=(target:EventTarget,name:string)=>target.dispatchEvent(new (window as any).KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:name}));
const mount=async(element:React.ReactElement)=>{const root=createRoot(host);root.render(element);await until(()=>host.querySelector('.prd-controls'),'the detail view');await delay(40);return root;};
const openMenu=async()=>{(host.querySelector('button[aria-label="More pull request actions"]') as HTMLButtonElement).click();await until(()=>menuItems().length>0,'the ⋯ menu');};
const closeMenu=async()=>{const open=document.querySelector('[role=menu]');if(open)open.dispatchEvent(new (window as any).KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Escape'}));await until(()=>menuItems().length===0,'the menu to close');};

// Spec: MUS-SPEC-08-1332G (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332g)
await check('#1331 Merge arms Confirm merge? in place, then disarms after 3 seconds and on Esc; the armed tip says what is failing', async () => {
  const root=await mount(<PullRequestDetail folderId="f" number={7}/>);
  assert.equal(merge().getAttribute('aria-label'),'Merge');
  merge().click();
  await until(()=>merge().getAttribute('aria-label')==='Confirm merge?','the merge to arm');
  assert.ok(merge().classList.contains('is-armed'));
  assert.equal(merge().getAttribute('aria-description'),'2 checks are failing.','the armed control keeps the old confirm’s checks sentence');
  assert.match(merge().getAttribute('data-tip')??'',/Confirm merge\? 2 checks are failing\./);
  await delay(3150);
  assert.equal(merge().getAttribute('aria-label'),'Merge','disarmed after 3 seconds');
  merge().click();
  await until(()=>merge().getAttribute('aria-label')==='Confirm merge?','the merge to arm again');
  key(window,'Escape');
  await until(()=>merge().getAttribute('aria-label')==='Merge','Esc to disarm');
  assert.equal(calls.filter(call=>call.command==='github.pr.merge').length,0,'nothing merged without the second click');
  merge().click();
  await until(()=>merge().getAttribute('aria-label')==='Confirm merge?','the merge to arm');
  merge().click();
  await until(()=>calls.some(call=>call.command==='github.pr.merge'),'the merge');
  assert.deepEqual(calls.find(call=>call.command==='github.pr.merge')!.input,{folderId:'f',number:7,method:'merge',expectedHeadSha:'aaa1111'});
  root.unmount();
});

// Spec: MUS-SPEC-08-1332H (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332h)
await check('#1331 a blocked merge shows its reason as a tooltip and never arms; #1317 New commits were pushed still blocks it', async () => {
  blockThreads=true; calls.length=0;
  let root=await mount(<PullRequestDetail folderId="f" number={7}/>);
  await until(()=>merge().getAttribute('aria-disabled')==='true','the thread rule to block');
  assert.equal(merge().disabled,false,'a blocked merge stays focusable');
  assert.equal(merge().getAttribute('data-tip'),'Resolve all threads before merging');
  assert.equal(merge().getAttribute('aria-description'),'Resolve all threads before merging');
  merge().click(); merge().click();
  await delay(40);
  assert.equal(merge().getAttribute('aria-label'),'Merge','never armed');
  assert.equal(calls.filter(call=>call.command==='github.pr.merge').length,0);
  root.unmount();
  blockThreads=false;
  root=await mount(<PullRequestDetail folderId="f" number={7}/>);
  head='bbb2222';
  await openMenu();
  Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(item=>item.textContent?.trim()==='Refresh')!.click();
  await until(()=>host.querySelector('[data-testid="pr-new-commits"]'),'the new commits notice');
  assert.match(host.querySelector('[data-testid="pr-new-commits"]')!.textContent??'',/A merge or review still applies to aaa1111/);
  assert.equal(merge().getAttribute('data-tip'),'Load the new commits first');
  assert.ok(calls.filter(call=>call.command==='github.pr.checks').every(call=>!call.input.headSha||call.input.headSha==='aaa1111'),'the checks stay on the reviewed head');
  Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="pr-new-commits"] button')).find(b=>b.textContent==='Load new commits')!.click();
  await until(()=>merge().getAttribute('aria-disabled')===null,'merge to unblock');
  root.unmount();
  head='aaa1111';
});

// Spec: MUS-SPEC-08-1332I (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332i)
await check('#1331 the title renames on Enter and cancels on Esc; a refusal keeps the typed title and shows a toast', async () => {
  const root=await mount(<PullRequestDetail folderId="f" number={7}/>);
  const edit=()=>host.querySelector<HTMLButtonElement>('button[aria-label="Edit title"]')!;
  edit().click();
  await until(()=>host.querySelector('input[aria-label="Pull request title"]'),'the title editor');
  let input=host.querySelector<HTMLInputElement>('input[aria-label="Pull request title"]')!;
  await type(input,'Drop this');
  key(input,'Escape');
  await until(()=>!host.querySelector('input[aria-label="Pull request title"]'),'Esc to cancel');
  assert.equal(calls.filter(call=>call.command==='github.pr.update').length,0,'Esc saves nothing');
  assert.equal(host.querySelector('.prd-title')!.textContent,'Add widget');
  edit().click();
  await until(()=>host.querySelector('input[aria-label="Pull request title"]'),'the title editor');
  input=host.querySelector<HTMLInputElement>('input[aria-label="Pull request title"]')!;
  await type(input,'Add the widget');
  key(input,'Enter');
  await until(()=>calls.some(call=>call.command==='github.pr.update'),'the rename');
  assert.deepEqual(calls.find(call=>call.command==='github.pr.update')!.input,{folderId:'f',number:7,title:'Add the widget'});
  await until(()=>host.querySelector('.prd-title')?.textContent==='Add the widget','the new title');
  updateFails='Validation Failed: title is too long';
  edit().click();
  await until(()=>host.querySelector('input[aria-label="Pull request title"]'),'the title editor');
  input=host.querySelector<HTMLInputElement>('input[aria-label="Pull request title"]')!;
  await type(input,'Refused title');
  key(input,'Enter');
  await until(()=>host.querySelector('[data-testid="pr-toast"]'),'the failure toast');
  assert.equal(host.querySelector('.prd-toast-title')!.textContent,'The title could not be saved');
  assert.equal(host.querySelector('.prd-toast-detail')!.textContent,'Validation Failed: title is too long');
  await until(()=>host.querySelector<HTMLInputElement>('input[aria-label="Pull request title"]')?.value==='Refused title','the typed title kept');
  updateFails=''; title='Add widget';
  root.unmount();
});

// Spec: MUS-SPEC-08-1332J (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332j)
await check('#1331 the ⋯ menu and Approve follow the viewer’s permissions, and the checks popover counts', async () => {
  let root=await mount(<PullRequestDetail folderId="f" number={7}/>);
  await until(()=>host.querySelector('button[data-action="approve"]'),'Approve on someone else’s PR');
  await openMenu();
  let items=menuItems();
  for (const item of ['Refresh','Convert to draft','Merge','Squash and merge','Rebase and merge','Open on GitHub','Close pull request']) assert.ok(items.some(text=>text.startsWith(item)),`offers ${item}: ${items.join(' | ')}`);
  assert.ok(!items.some(text=>text.startsWith('Delete branch')),'no Delete branch while open');
  await closeMenu();
  // The checks popover at the right end of the tab bar.
  const trigger=host.querySelector<HTMLButtonElement>('.prd-checks-trigger')!;
  assert.equal(trigger.getAttribute('aria-label'),'Open checks: 2 of 4 failing');
  assert.equal(trigger.getAttribute('data-checks-state'),'failing');
  trigger.click();
  await until(()=>document.querySelector('.prd-checks-popover'),'the checks popover');
  const popover=document.querySelector('.prd-checks-popover')!;
  assert.match(popover.querySelector('.prd-popover-title')!.textContent??'',/Some checks were not successful/);
  assert.deepEqual(Array.from(popover.querySelectorAll('.prd-checks-row')).map(row=>`${row.querySelector('.prd-checks-name')!.textContent}:${row.querySelector('.prd-checks-status')!.textContent}`),['build:Failed','lint:Failed'],'failing checks first, passed ones folded');
  Array.from(popover.querySelectorAll<HTMLButtonElement>('button')).find(b=>b.textContent==='Show all')!.click();
  await until(()=>popover.querySelectorAll('.prd-checks-row').length===4,'Show all');
  trigger.click();
  await until(()=>!document.querySelector('.prd-checks-popover'),'the popover to close');
  root.unmount();
  // Your own PR on a repository you can't write to: no Approve, no merge controls, no Close; a merged one offers no Delete branch without write.
  author='rev'; write=false;
  root=await mount(<PullRequestDetail folderId="f" number={7}/>);
  await delay(60);
  assert.equal(host.querySelector('button[data-action="approve"]'),null,'no Approve on your own PR');
  assert.equal(merge(),null,'no Merge without merge permission');
  await openMenu();
  items=menuItems();
  assert.ok(items.some(text=>text.startsWith('Convert to draft')),'the author may still convert to draft');
  assert.ok(items.some(text=>text.startsWith('Close pull request')),'the author may close their own PR');
  assert.ok(!items.some(text=>/^(Merge|Squash and merge|Rebase and merge)$/.test(text)),'no merge methods without merge permission');
  await closeMenu();
  root.unmount();
  author='rev2'; state='closed';
  root=createRoot(host); root.render(<PullRequestDetail folderId="f" number={7}/>);
  await until(()=>host.querySelector('.prd-badge.is-state'),'the closed badge');
  await openMenu();
  items=menuItems();
  assert.ok(!items.some(text=>text.startsWith('Close pull request')||text.startsWith('Reopen')),'someone else’s closed PR without write: no Reopen');
  assert.ok(!items.some(text=>text.startsWith('Delete branch')),'no Delete branch without write access');
  await closeMenu();
  root.unmount();
  write=true;
  root=createRoot(host); root.render(<PullRequestDetail folderId="f" number={7}/>);
  await until(()=>host.querySelector('.prd-badge.is-state'),'the closed badge');
  await openMenu();
  items=menuItems();
  assert.ok(items.some(text=>text.startsWith('Reopen pull request')),'Reopen with write access');
  assert.ok(items.some(text=>text.startsWith('Delete branch')),'Delete branch once closed, with write access');
  await closeMenu();
  root.unmount();
  author='octo'; state='open';
});

// Spec: MUS-SPEC-08-1332K (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332k)
await check('#1331 the header condenses after scrolling past the title, and the same view renders on a page and in a pane', async () => {
  let closed=0, maximized=0;
  let root=await mount(<PullRequestDetail folderId="f" number={7} context="page" onClose={()=>closed++} onMaximize={()=>maximized++}/>);
  const panel=()=>host.querySelector('.prd')!;
  assert.equal(panel().getAttribute('data-context'),'page');
  assert.match(host.querySelector('.prd-chrome-tab')!.textContent??'',/#7/);
  (host.querySelector('button[aria-label="Maximize panel"]') as HTMLButtonElement).click();
  (host.querySelector('button[aria-label="Close pull request"]') as HTMLButtonElement).click();
  assert.deepEqual([maximized,closed],[1,1]);
  assert.equal(panel().getAttribute('data-condensed'),null);
  const scroller=host.querySelector<HTMLElement>('.prd-scroller')!;
  const scroll=(top:number)=>{scroller.scrollTop=top;scroller.dispatchEvent(new window.Event('scroll',{bubbles:false}));};
  scroll(100);
  await delay(30);
  assert.equal(panel().getAttribute('data-condensed'),null,'not past the fold plus 32px yet');
  scroll(200);
  await until(()=>panel().getAttribute('data-condensed')==='true','the header to condense');
  assert.equal(host.querySelectorAll('.prd-crumbs-row')[1]!.getAttribute('data-shown'),'true','the crumbs swap to #N and the title');
  assert.equal(host.querySelector('.prd-fold[data-open="true"] .prd-condensed-line')?.textContent?.includes('feature/widget'),true);
  scroll(2);
  await until(()=>panel().getAttribute('data-condensed')===null,'the header to unfold at the top');
  root.unmount();
  // The resource pane: the Git tab's segment and a link's own tab use the same view, without the page chrome.
  root=createRoot(host);
  root.render(<PullRequestTab tab={{id:'pull:f:7',kind:'pullRequest',title:'PR #7',folderId:'f',prNumber:7,url:'https://github.com/acme/widgets/pull/7'} as any}/>);
  await until(()=>merge(),'the pane view');
  assert.equal(panel().getAttribute('data-context'),'pane');
  assert.equal(host.querySelector('.prd-chrome'),null,'no page chrome in the pane');
  assert.ok(host.querySelector('.prd-tabbar [role="tab"][data-tab="summary"][aria-selected="true"]'));
  (host.querySelector('.prd-tabbar [data-tab="code"]') as HTMLButtonElement).click();
  await until(()=>calls.some(call=>call.command==='github.pr.files'),'the Code tab');
  root.unmount();
});
process.exit(0);
