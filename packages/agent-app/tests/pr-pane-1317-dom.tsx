/** Run with npm run test:renderer (suite pr-pane-1317-dom): the PR pane against a fake GitHub (#1317). A push by someone
 *  else shows "New commits were pushed" and keeps the reviewed head (Merge sends it, or waits); the CI banner and the segment
 *  dot follow the newest check results after a repair; on your own PR the review box (the composer, #1331 part 5) offers only Comment.
 *  #1331 moved the pane into one detail view: Refresh is in the ⋯ menu, a blocked Merge is aria-disabled with its reason,
 *  Merge confirms in place, and a refusal is a toast on the panel. */
import {check} from './dom-check.ts';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const saved=new Map<string,string>();
const storage={getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>{saved.set(key,value);},removeItem:(key:string)=>{saved.delete(key);}};
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}unobserve(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:storage,sessionStorage:storage});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});window.getComputedStyle=styles;
window.HTMLElement.prototype.getBoundingClientRect=()=>({x:0,y:0,width:224,height:30,left:0,top:0,right:224,bottom:30});
window.HTMLElement.prototype.scrollIntoView=function(){};

// --- Fake GitHub -----------------------------------------------------------------------------------
const calls:{command:string;input:any}[]=[];
const listeners=new Set<(event:any)=>void>();
const emit=(event:any)=>{for(const listener of listeners)listener(event);};
let head='aaa1111', author='octo', viewer='rev';
let checks={headSha:'aaa1111',items:[{id:'c1',name:'build',kind:'check',status:'completed',conclusion:'failure'},{id:'c2',name:'lint',kind:'check',status:'completed',conclusion:'failure'},{id:'c3',name:'unit',kind:'check',status:'completed',conclusion:'success'},{id:'c4',name:'e2e',kind:'check',status:'completed',conclusion:'success'}],summary:{passed:2,failed:2,pending:0,skipped:0}};
let reviewFails='';
const pull=()=>({number:7,nodeId:'n',title:'Add widget',body:'Adds the widget.',url:'https://github.com/acme/widgets/pull/7',state:'open',draft:false,author,headRef:'feature/widget',headSha:head,baseRef:'main',
  mergeable:true,mergeableState:'clean',additions:head==='aaa1111'?3:9,deletions:1,changedFiles:head==='aaa1111'?1:2,commits:head==='aaa1111'?1:2,requestedReviewers:[],createdAt:'',updatedAt:''});
const gitStatus={branch:'feature/widget',detached:false,unborn:false,revision:'r1',files:[],truncated:false,stagedCount:0,conflicted:false,upstream:'origin/feature/widget',ahead:0,behind:0,remoteUrl:'https://github.com/acme/widgets',pushRemote:'origin'};
(window as any).muster={subscribe(listener:(event:any)=>void){listeners.add(listener);return()=>listeners.delete(listener);},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='github.pr.get')return pull();
  if(command==='github.pr.mergeRules')return {requiresConversationResolution:false,unresolvedThreads:0,unresolvedThreadsBlockMerge:false};
  if(command==='clipboard.write')return undefined;
  if(command==='github.repo')return {nameWithOwner:'acme/widgets',url:'',defaultBranch:'main',mergeMethods:['squash'],viewerCanPush:true,...(input.viewer?{viewerLogin:viewer}:{})};
  if(command==='github.pr.checks')return checks;
  if(command==='github.pr.files')return {headSha:input.headSha??head,items:[],truncated:false};
  if(command==='github.pr.threads')return {items:[]};
  if(command==='github.pr.conversation')return {comments:[],reviews:[]};
  if(command==='github.pr.merge'){if(input.expectedHeadSha!==head)throw new Error('github.pr.merge: GitHubError: New commits were pushed to this pull request since you loaded it. Load the new commits and review them before you merge.');return {merged:true,sha:'m',message:'Merged.'};}
  if(command==='github.pr.review'){if(reviewFails)throw new Error(`github.pr.review: GitHubError: ${reviewFails}`);return {ok:true};}
  if(command==='ci.repair.list')return [];
  if(command==='git.status')return gitStatus;
  if(command==='git.pullRequests')return {available:true,items:[{number:7,title:'Add widget',url:'https://github.com/acme/widgets/pull/7',state:'OPEN',headRefName:'feature/widget',isDraft:false}]};
  if(command==='git.conflicts')return {operation:null,currentLabel:'HEAD',incomingLabel:'incoming',incomingSubject:null,files:[],canContinue:false};
  if(command==='git.changes')return [];
  if(command==='review.changes')return {baseline:'head',label:'Changes',files:[],truncated:false};
  if(command==='app.snapshot')return {version:1,chats:[],folders:[{id:'f',name:'widgets',path:'/widgets'}],projects:[],activeChatId:null};
  return undefined;
}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=false;
const {PullRequestTab}=await import('../src/renderer/components/PullRequestTab');
const {GitTab}=await import('../src/renderer/components/GitTab');
const host=document.getElementById('root')!;
const until=async(test:()=>unknown,what:string)=>{for(let i=0;i<80;i++){if(test())return;await delay(25);}assert.fail(`timed out waiting for ${what}`);};
const button=(label:string|RegExp)=>Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(b=>typeof label==='string'?b.textContent?.trim()===label:label.test(b.textContent??''));
const prTab:any={id:'git:f',kind:'git',title:'widgets',folderId:'f',prNumber:7,gitView:'pullRequest'};
const menuItem=(label:string)=>Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(item=>item.textContent?.trim()===label);

// Spec: MUS-SPEC-08-1317D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1317d)
await check('#1317 a push by someone else shows New commits were pushed, keeps the reviewed head and Merge waits for Load new commits (aria-disabled, never armed)', async () => {
  const root=createRoot(host);
  root.render(<PullRequestTab tab={prTab}/>);
  await until(()=>host.querySelector('.prd-files'),'the PR view');
  const files=()=>host.querySelector('.prd-header-body .prd-files')?.getAttribute('aria-label');
  const merge=()=>host.querySelector<HTMLButtonElement>('button[data-action="merge"]')!;
  assert.equal(host.querySelector('[data-testid="pr-new-commits"]'),null,'no notice before anything is pushed');
  assert.equal(files(),'1 changed file');
  head='bbb2222';
  // #1331: Refresh lives in the ⋯ menu.
  (host.querySelector('button[aria-label="More pull request actions"]') as HTMLButtonElement).click();
  await until(()=>menuItem('Refresh'),'the actions menu');
  menuItem('Refresh')!.click();
  await until(()=>host.querySelector('[data-testid="pr-new-commits"]'),'the new commits notice');
  const notice=host.querySelector('[data-testid="pr-new-commits"]')!;
  assert.match(notice.textContent??'',/New commits were pushed\. A merge or review still applies to aaa1111/);
  assert.equal(files(),'1 changed file','the pane still shows the commits the user loaded');
  // #1331: a blocked merge stays focusable and says why, and a click never arms it.
  assert.equal(merge().disabled,false);
  assert.equal(merge().getAttribute('aria-disabled'),'true','Merge waits until the new commits are loaded');
  assert.equal(merge().getAttribute('aria-description'),'Load the new commits first');
  assert.equal(merge().getAttribute('data-tip'),'Load the new commits first');
  merge().click();
  await delay(30);
  assert.equal(merge().getAttribute('aria-label'),'Squash and merge','a blocked merge never arms');
  assert.equal(calls.filter(call=>call.command==='github.pr.merge').length,0);
  (Array.from(notice.querySelectorAll('button')).find(b=>b.textContent==='Load new commits') as HTMLButtonElement).click();
  await until(()=>!host.querySelector('[data-testid="pr-new-commits"]'),'the notice to clear');
  assert.equal(files(),'2 changed files','loading shows the new head');
  assert.equal(merge().getAttribute('aria-disabled'),null);
  // Someone pushes again between the last read and the click: GitHub refuses the old head and the pane says why.
  head='ccc3333';
  merge().click();
  await until(()=>merge().getAttribute('aria-label')==='Confirm merge?','the merge to arm');
  merge().click();
  await until(()=>host.querySelector('[data-testid="pr-toast"]'),'the merge refusal');
  assert.equal(calls.filter(call=>call.command==='github.pr.merge').at(-1)!.input.expectedHeadSha,'bbb2222','Merge sends the head the user loaded');
  assert.equal(host.querySelector('[data-testid="pr-toast"] .prd-toast-title')!.textContent,'Could not merge this pull request');
  assert.equal(host.querySelector('[data-testid="pr-toast"] .prd-toast-detail')!.textContent,'New commits were pushed to this pull request since you loaded it. Load the new commits and review them before you merge.');
  root.unmount();
});

// Spec: MUS-SPEC-08-1317E (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1317e)
await check('#1317 after a repair fixes CI the banner title, colour and the segment dot say passing, not the old failure', async () => {
  head='aaa1111';
  const root=createRoot(host);
  root.render(<GitTab tab={{...prTab,gitView:'changes'}}/>);
  await until(()=>host.querySelector('[data-testid="ci-banner"]'),'the CI banner');
  const banner=()=>host.querySelector('[data-testid="ci-banner"]')!;
  const dot=()=>host.querySelector('.git-segment[data-view="pullRequest"] .git-dot');
  assert.match(banner().querySelector('.git-banner-title')!.textContent??'',/^2 checks failing on #7$/);
  assert.equal(banner().getAttribute('data-check'),'failure');
  assert.equal(dot()?.getAttribute('data-check'),'failure');
  const repair={id:'r1',folderId:'f',number:7,headRef:'feature/widget',maxAttempts:3,phase:'fixing',message:'Attempt 1 of 3: the agent is fixing build, lint.',headSha:'aaa1111',checks:{passed:2,failed:2,pending:0,skipped:0},attempts:[{n:1,startedAt:'',failing:['build','lint'],headBefore:'aaa1111'}],startedAt:'2027-01-01T00:00:00Z'};
  emit({type:'ciRepair',repair});
  await delay(60);
  // The fix lands; GitHub's checks cache still has the old failure for a moment, the repair's own reading is newer.
  emit({type:'ciRepair',repair:{...repair,phase:'succeeded',message:'All checks pass after 1 fix attempt.',headSha:'ddd4444',checks:{passed:4,failed:0,pending:0,skipped:0},endedAt:'2027-01-01T00:05:00Z'}});
  await until(()=>banner().getAttribute('data-check')==='success','the banner to follow the repair');
  assert.equal(banner().querySelector('.git-banner-title')!.textContent,'All checks passing on #7');
  assert.ok(banner().classList.contains('is-success'),'the banner is tinted green, not red');
  assert.match(banner().querySelector('.ci-repair-status')!.textContent??'',/Fixed/);
  assert.equal(dot()?.getAttribute('data-check'),'success','the segment dot is green');
  assert.ok(calls.filter(call=>call.command==='github.pr.checks'&&call.input.refresh===true).length>=1,'the repair re-reads the checks');
  // The re-read agrees: still passing, and the banner stays to show how the repair ended.
  checks={headSha:'ddd4444',items:checks.items.map(item=>({...item,conclusion:'success'})),summary:{passed:4,failed:0,pending:0,skipped:0}};
  emit({type:'ciRepair',repair:{...repair,phase:'succeeded',message:'All checks pass after 1 fix attempt.',headSha:'ddd4444',checks:{passed:4,failed:0,pending:0,skipped:0},endedAt:'2027-01-01T00:05:01Z'}});
  await delay(80);
  assert.equal(banner().querySelector('.git-banner-title')!.textContent,'All checks passing on #7');
  root.unmount();
});

// Spec: MUS-SPEC-08-1317F (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1317f)
await check('#1317 on your own PR the review box offers only Comment and a GitHub refusal reads in plain words', async () => {
  author='rev'; viewer='Rev';
  const root=createRoot(host);
  root.render(<PullRequestTab tab={prTab}/>);
  await until(()=>button(/^Review/),'the Review button');
  button(/^Review/)!.click();
  // #1331 part 5: the review box is the composer; on your own PR it has no verdict choice.
  const popup=()=>document.querySelector('.prc-popup');
  await until(()=>popup()?.querySelector('[data-form="review"]:not([hidden])'),'the review box');
  assert.equal(popup()!.querySelector('button[aria-label="Review verdict"]'),null,'Approve and Request changes are not offered on your own PR');
  assert.equal(popup()!.querySelector('button[data-verdict]')!.getAttribute('data-verdict'),'COMMENT','Comment is selected');
  assert.match(popup()!.textContent??'',/You opened this pull request, so GitHub only takes a comment from you/);
  reviewFails='GitHub didn’t accept this review. Refresh the pull request and try again.';
  const text=popup()!.querySelector('textarea[aria-label="Review summary"]') as HTMLTextAreaElement;
  text.value='Looks right';
  (text as any)[Object.keys(text).find(key=>key.startsWith('__reactProps'))!].onChange({target:text,currentTarget:text});
  await delay(30);
  const submit=popup()!.querySelector('button[data-verdict]') as HTMLButtonElement;
  assert.equal(submit.disabled,false,'a comment with text can be sent');
  submit.click();
  await until(()=>host.querySelector('[data-testid="pr-toast"]'),'the review error');
  assert.equal(calls.filter(call=>call.command==='github.pr.review').at(-1)!.input.event,'COMMENT');
  assert.equal(host.querySelector('[data-testid="pr-toast"] .prd-toast-title')!.textContent,'The review could not be submitted');
  assert.equal(host.querySelector('[data-testid="pr-toast"] .prd-toast-detail')!.textContent,'GitHub didn’t accept this review. Refresh the pull request and try again.','no GitHubError: prefix');
  root.unmount();
  reviewFails='';
  // Someone else's PR keeps all three outcomes.
  author='octo'; viewer='rev';
  const other=createRoot(host);
  other.render(<PullRequestTab tab={{...prTab,id:'git:f2'}}/>);
  await until(()=>button(/^Review/),'the Review button');
  button(/^Review/)!.click();
  await until(()=>popup()?.querySelector('[data-form="review"]:not([hidden]) button[aria-label="Review verdict"]'),'the verdict choice');
  (popup()!.querySelector('button[aria-label="Review verdict"]') as HTMLButtonElement).click();
  await until(()=>document.querySelectorAll('.prc-verdict-menu [role^="menuitem"]').length===3,'all outcomes');
  assert.deepEqual(Array.from(document.querySelectorAll('.prc-verdict-menu [role^="menuitem"]')).map(item=>item.textContent),['Comment','Approve','Request changes']);
  other.unmount();
});
process.exit(0);
