/** Run with npm run test:renderer (suite pr-code-tab-dom): the pull request Code tab (#1331 part 6) inside the production
 *  PullRequestDetail, against a fake GitHub bridge that keeps Viewed marks and the pending review the way the runtime does.
 *  Synthetic data only. The scope picker switches the files; Viewed ticks count, fold and persist; line comments and ranges
 *  go into one pending review that survives a remount; the submit menu follows #1317 (own PR: Comment only); a moved head
 *  blocks the review; a failed read says so and recovers. */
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

// --- Fake GitHub, with the runtime's Viewed marks and pending review ---------------------------------
const calls:{command:string;input:any}[]=[];
let head='aaa1111', latest='aaa1111', author='octo', filesFail='', submitFail='';
let marks=new Map<string,string>(); // path -> blob marked
let pending:{headSha:string|null;comments:any[]}={headSha:null,comments:[]};
const blobs:Record<string,string>={'src/widget.ts':'blob-a1','README.md':'blob-readme'};
const files=()=>[
  {path:'src/widget.ts',status:'modified',additions:3,deletions:1,sha:blobs['src/widget.ts'],patch:'@@ -1,3 +1,5 @@\n export const a = 1;\n-export const b = 2;\n+export const b = 3;\n+export const c = 4;\n+export const d = 5;\n export const e = 6;'},
  {path:'README.md',status:'modified',additions:1,deletions:0,sha:blobs['README.md'],patch:'@@ -1 +1,2 @@\n # Widgets\n+More words.'},
];
const viewedAnswer=(sha:string)=>({headSha:sha,files:files().filter(file=>marks.has(file.path)).map(file=>({path:file.path,state:marks.get(file.path)===file.sha?'viewed':'changed'}))});
const pull=()=>({number:7,nodeId:'n',title:'Add widget',body:'Adds the widget.',url:'https://github.com/acme/widgets/pull/7',state:'open',draft:false,author,headRef:'feature/widget',headSha:latest,baseRef:'main',
  mergeable:true,mergeableState:'clean',additions:4,deletions:1,changedFiles:2,commits:2,requestedReviewers:[],labels:[],createdAt:'2027-01-01T00:00:00Z',updatedAt:'2027-01-01T00:00:00Z',
  headRepo:'acme/widgets',autoMerge:null,behindBy:0,viewerPermissions:{merge:true,write:true,triage:true},capabilities:{mergeMethods:['merge','squash','rebase'],autoMerge:false,updateBranch:true,deleteBranch:true}});
let nextId=1;
(window as any).muster={subscribe(){return()=>undefined;},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='github.pr.get')return pull();
  if(command==='github.repo')return {nameWithOwner:'acme/widgets',url:'https://github.com/acme/widgets',defaultBranch:'main',mergeMethods:['merge','squash','rebase'],viewerCanPush:true,forge:'github',...(input.viewer?{viewerLogin:'rev'}:{})};
  if(command==='github.pr.checks')return {headSha:input.headSha??latest,items:[],summary:{passed:0,failed:0,pending:0,skipped:0}};
  if(command==='github.pr.mergeRules')return {requiresConversationResolution:false,unresolvedThreads:0,unresolvedThreadsBlockMerge:false};
  if(command==='github.pr.conversation')return {comments:[],reviews:[]};
  if(command==='github.pr.threads')return {items:[]};
  if(command==='github.pr.files'){if(filesFail)throw new Error(`github.pr.files: GitHubError: ${filesFail}`);return {headSha:input.headSha??latest,items:files(),truncated:false};}
  if(command==='github.pr.commits')return {headSha:input.headSha,items:[{sha:'aaa0000',subject:'Start the widget',author:'octo',committedAt:'2027-01-01T00:00:00Z'},{sha:'aaa1111',subject:'Finish the widget',author:'octo',committedAt:'2027-01-01T00:00:00Z'}],truncated:false};
  if(command==='github.pr.commitFiles')return {headSha:input.sha,items:[{path:'src/widget.ts',status:'added',additions:2,deletions:0,sha:'blob-a0',patch:'@@ -0,0 +1,2 @@\n+export const a = 1;\n+export const b = 2;'}],truncated:false};
  if(command==='github.pr.viewed')return viewedAnswer(input.headSha);
  if(command==='github.pr.setViewed'){for(const file of input.files){if(file.viewed)marks.set(file.path,files().find(f=>f.path===file.path)!.sha);else marks.delete(file.path);}return viewedAnswer(input.headSha);}
  if(command==='github.pr.pendingReview')return structuredClone(pending);
  if(command==='github.pr.pendingReview.add'){if(pending.headSha&&pending.headSha!==input.headSha)throw new Error('Your pending comments are on another head.');const {folderId:_f,number:_n,headSha,...comment}=input;pending={headSha,comments:[...pending.comments,{id:`p${nextId++}`,createdAt:'2027-01-02T00:00:00Z',...comment}]};return structuredClone(pending);}
  if(command==='github.pr.pendingReview.remove'){pending={...pending,comments:pending.comments.filter(c=>c.id!==input.id)};if(!pending.comments.length)pending.headSha=null;return structuredClone(pending);}
  if(command==='github.pr.pendingReview.discard'){pending={headSha:null,comments:[]};return structuredClone(pending);}
  if(command==='github.pr.pendingReview.repin'){pending={...pending,headSha:input.headSha};return structuredClone(pending);}
  if(command==='github.pr.pendingReview.submit'){if(submitFail)throw new Error(`github.pr.pendingReview.submit: GitHubError: ${submitFail}`);pending={headSha:null,comments:[]};return {ok:true};}
  if(command==='ci.repair.list')return [];
  if(command==='app.snapshot')return {version:1,chats:[],folders:[{id:'f',name:'widgets',path:'/widgets'}],projects:[],activeChatId:null};
  return undefined;
}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=false;
const {PullRequestDetail}=await import('../src/renderer/components/pulls/PullRequestDetail');
const host=document.getElementById('root')!;
const until=async(test:()=>unknown,what:string,tries=120)=>{for(let i=0;i<tries;i++){if(test())return;await delay(25);}assert.fail(`timed out waiting for ${what}`);};
const props=(node:Element)=>(node as any)[Object.keys(node).find(key=>key.startsWith('__reactProps'))!];
const type=async(input:HTMLTextAreaElement,value:string)=>{input.value=value;props(input).onChange({target:input,currentTarget:input});await delay(20);};
const click=(node:Element,init:any={})=>node.dispatchEvent(new (window as any).MouseEvent('click',{bubbles:true,cancelable:true,...init}));
const byText=(selector:string,text:string,root:ParentNode=document)=>Array.from(root.querySelectorAll<HTMLElement>(selector)).find(node=>node.textContent?.trim()===text);
const fileSection=(path:string)=>host.querySelector<HTMLElement>(`.prc-file[aria-label="${path}"]`);
/** The + of a line on the head side (a removed line can carry the same number). */
const plus=(path:string,line:number)=>Array.from(fileSection(path)?.querySelectorAll<HTMLButtonElement>(`button[aria-label="Comment on line ${line}"]`)??[]).find(button=>!button.closest('.inline-diff-row')?.classList.contains('is-del'));
const count=(command:string)=>calls.filter(call=>call.command===command).length;
const mountCode=async()=>{
  const root=createRoot(host);root.render(<PullRequestDetail folderId="f" number={7}/>);
  await until(()=>host.querySelector('.prd-tabbar [data-tab="code"]'),'the detail view');
  click(host.querySelector('.prd-tabbar [data-tab="code"]')!);
  await until(()=>fileSection('README.md'),'the Code tab files');
  await delay(60);
  return root;
};
const reset=()=>{calls.length=0;head='aaa1111';latest='aaa1111';author='octo';filesFail='';submitFail='';marks=new Map();pending={headSha:null,comments:[]};blobs['src/widget.ts']='blob-a1';};

// Spec: MUS-SPEC-08-1342G (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342g)
await check('#1331 the scope picker switches between all changes and one commit’s files in the same diff viewer', async () => {
  reset();
  const root=await mountCode();
  assert.deepEqual(Array.from(host.querySelectorAll('.prc-file')).map(node=>node.getAttribute('aria-label')),['src/widget.ts','README.md']);
  assert.ok(fileSection('src/widget.ts')!.querySelector('.fde .fde-code'),'the files use Muster’s diff viewer');
  assert.match(host.querySelector('.prc-count')!.textContent??'',/^2 files$/);
  const trigger=()=>host.querySelector<HTMLButtonElement>('.prc-scope')!;
  await until(()=>trigger().getAttribute('aria-label')==='Diff scope: All changes'&&!trigger().disabled,'the commits');
  assert.deepEqual(calls.find(call=>call.command==='github.pr.commits')!.input,{folderId:'f',number:7,headSha:'aaa1111',refresh:false});
  click(trigger());
  await until(()=>document.querySelector('.prc-scope-menu'),'the scope menu');
  const items=Array.from(document.querySelectorAll<HTMLElement>('.prc-scope-menu [role="menuitemradio"]'));
  assert.deepEqual(items.map(item=>item.textContent?.replace('✓','').trim()),['All changes2 commits','Finish the widgetoctoaaa1111','Start the widgetoctoaaa0000'],'newest commit first under All changes');
  click(items[2]!);
  await until(()=>count('github.pr.commitFiles')===1&&host.querySelectorAll('.prc-file').length===1,'the commit’s files');
  assert.deepEqual(calls.find(call=>call.command==='github.pr.commitFiles')!.input,{folderId:'f',number:7,sha:'aaa0000',refresh:false});
  assert.equal(trigger().getAttribute('aria-label'),'Diff scope: Start the widget');
  assert.ok(!host.querySelector('.prc-viewed'),'Viewed boxes belong to the whole change');
  assert.ok(!plus('src/widget.ts',1),'line comments are written from the whole change');
  assert.ok(host.querySelector('[aria-label="Line comments are written from the whole change"]'));
  click(trigger());
  await until(()=>document.querySelector('.prc-scope-menu'),'the scope menu');
  click(document.querySelector('.prc-scope-menu [role="menuitemradio"]')!);
  await until(()=>host.querySelectorAll('.prc-file').length===2,'all changes again');
  assert.ok(plus('src/widget.ts',3),'line comments are back');
  root.unmount();
});

// Spec: MUS-SPEC-08-1342H (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342h)
await check('#1331 Viewed ticks count, fold the file, mark a Shift range, persist through the runtime and show Changed after a push', async () => {
  reset();
  let root=await mountCode();
  const viewedCount=()=>host.querySelector('[data-testid="prc-viewed-count"]')!.textContent??'';
  assert.match(viewedCount(),/0 \/ 2 viewed/);
  const box=(path:string)=>host.querySelector<HTMLInputElement>(`.prc-file[aria-label="${path}"] .prc-viewed input`)!;
  click(box('src/widget.ts'));
  await until(()=>count('github.pr.setViewed')===1,'the Viewed mark');
  assert.deepEqual(calls.find(call=>call.command==='github.pr.setViewed')!.input,{folderId:'f',number:7,headSha:'aaa1111',files:[{path:'src/widget.ts',viewed:true}]});
  await until(()=>/1 \/ 2 viewed/.test(viewedCount()),'the counter');
  assert.equal(box('src/widget.ts').checked,true);
  await until(()=>!fileSection('src/widget.ts')!.querySelector('.fde'),'a viewed file to fold');
  click(box('src/widget.ts'));
  await until(()=>/0 \/ 2 viewed/.test(viewedCount())&&fileSection('src/widget.ts')!.querySelector('.fde'),'unmarked and open again');
  // Shift-click marks every file from the last one pressed to this one.
  click(box('src/widget.ts'));
  await until(()=>/1 \/ 2 viewed/.test(viewedCount()),'one viewed');
  click(box('README.md'),{shiftKey:true});
  await until(()=>/2 \/ 2 viewed/.test(viewedCount()),'the Shift range');
  assert.deepEqual(calls.filter(call=>call.command==='github.pr.setViewed').at(-1)!.input.files,[{path:'src/widget.ts',viewed:true},{path:'README.md',viewed:true}]);
  root.unmount();
  // A reload reads the marks back from the runtime; a push that changed src/widget.ts shows it as Changed.
  blobs['src/widget.ts']='blob-b2';
  root=await mountCode();
  await until(()=>/1 \/ 2 viewed/.test(viewedCount()),'the marks read back');
  const changed=fileSection('src/widget.ts')!.querySelector('.prc-viewed')!;
  assert.equal(changed.getAttribute('data-changed'),'true');
  assert.match(changed.textContent??'',/Changed/);
  assert.equal(box('src/widget.ts').getAttribute('aria-label'),'Changed: src/widget.ts');
  assert.equal(box('src/widget.ts').checked,false,'a changed file is not viewed');
  await until(()=>!fileSection('README.md')!.querySelector('.fde'),'a file still viewed to start folded');
  assert.ok(host.querySelector('[aria-label="These ticks are kept in Muster, not on GitHub"]'));
  root.unmount();
});

// Spec: MUS-SPEC-08-1342I (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342i)
await check('#1331 line comments and Shift ranges go into one pending review with a count, and survive switching tabs', async () => {
  reset();
  let root=await mountCode();
  click(plus('src/widget.ts',3)!);
  await until(()=>host.querySelector('form[aria-label="Comment on line 3"]'),'the line comment form');
  let box=host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Line comment"]')!;
  await type(box,'Why three?');
  click(byText('form[aria-label="Comment on line 3"] button','Add to review')!);
  await until(()=>host.querySelector('[data-testid="prc-pending-bar"]'),'the pending review bar');
  assert.deepEqual(calls.find(call=>call.command==='github.pr.pendingReview.add')!.input,{folderId:'f',number:7,headSha:'aaa1111',path:'src/widget.ts',line:3,side:'RIGHT',body:'Why three?'});
  assert.equal(host.querySelector('.prc-pending-count')!.textContent,'1 pending comment');
  assert.match(host.querySelector('[data-testid="prc-pending-comment"]')!.textContent??'',/Pending\. Sent when you submit the reviewWhy three\?/);
  assert.equal(count('github.pr.reviewComment'),0,'nothing is posted to GitHub yet');
  // A range: the + of line 2, then Shift and the + of line 4.
  click(plus('src/widget.ts',2)!);
  await until(()=>host.querySelector('form[aria-label="Comment on line 2"]'),'the second form');
  click(plus('src/widget.ts',4)!,{shiftKey:true});
  await until(()=>host.querySelector('form[aria-label="Comment on lines 2–4"]'),'the range');
  box=host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Line comment"]')!;
  await type(box,'These lines read oddly.');
  assert.ok(!byText('form[aria-label="Comment on lines 2–4"] button','Comment now'),'a range goes to the review only');
  click(byText('form[aria-label="Comment on lines 2–4"] button','Add to review')!);
  await until(()=>host.querySelector('.prc-pending-count')?.textContent==='2 pending comments','two pending');
  assert.deepEqual(calls.filter(call=>call.command==='github.pr.pendingReview.add').at(-1)!.input,{folderId:'f',number:7,headSha:'aaa1111',path:'src/widget.ts',line:4,side:'RIGHT',startLine:2,startSide:'RIGHT',body:'These lines read oddly.'});
  // Switch to Summary and back: the pending review is read from the runtime again.
  click(host.querySelector('.prd-tabbar [data-tab="summary"]')!);
  await until(()=>!host.querySelector('.prc'),'the Summary tab');
  click(host.querySelector('.prd-tabbar [data-tab="code"]')!);
  await until(()=>host.querySelector('.prc-pending-count')?.textContent==='2 pending comments','the pending review after switching tabs');
  root.unmount();
  root=await mountCode();
  await until(()=>host.querySelectorAll('[data-testid="prc-pending-comment"]').length===2,'the pending comments after a remount');
  assert.match(host.querySelectorAll('[data-testid="prc-pending-comment"]')[1]!.textContent??'',/^Lines 2–4 · Pending/);
  click(host.querySelector('[data-testid="prc-pending-comment"] button[aria-label="Discard this comment"]')!);
  await until(()=>host.querySelector('.prc-pending-count')?.textContent==='1 pending comment','one discarded');
  click(host.querySelector('button[aria-label="Discard pending line comments"]')!);
  await until(()=>!host.querySelector('[data-testid="prc-pending-bar"]'),'all discarded');
  assert.equal(count('github.pr.pendingReview.discard'),1);
  root.unmount();
});

// Spec: MUS-SPEC-08-1342J (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342j)
await check('#1331 the submit menu sends the pending review with Comment, Approve or Request changes; your own PR gets Comment only', async () => {
  reset();
  pending={headSha:'aaa1111',comments:[{id:'p1',path:'src/widget.ts',line:3,side:'RIGHT',body:'Why three?',createdAt:'2027-01-02T00:00:00Z'}]};
  let root=await mountCode();
  await until(()=>host.querySelector('[data-testid="prc-submit"]'),'Submit review');
  click(host.querySelector('[data-testid="prc-submit"]')!);
  await until(()=>document.querySelector('.prc-submit-popover'),'the submit menu');
  const popover=()=>document.querySelector<HTMLElement>('.prc-submit-popover')!;
  assert.deepEqual(Array.from(popover().querySelectorAll('.prc-verdict')).map(node=>node.querySelector('.prd-menu-two > span')!.textContent),['Comment','Approve','Request changes']);
  assert.equal(popover().querySelector('textarea')!.getAttribute('placeholder'),'Summarize your review (optional)');
  click(popover().querySelectorAll<HTMLInputElement>('.prc-verdict input')[2]!);
  await type(popover().querySelector('textarea')!,'Please fix.');
  submitFail='Validation Failed';
  click(byText('.prc-submit-popover button','Submit review')!);
  await until(()=>host.querySelector('[data-testid="pr-toast"]'),'the refusal toast');
  assert.equal(host.querySelector('.prd-toast-title')!.textContent,'The review could not be submitted');
  assert.equal(host.querySelector('.prc-pending-count')!.textContent,'1 pending comment','a refused review keeps the comments');
  assert.equal(popover().querySelector('textarea')!.value,'Please fix.','and the summary');
  submitFail='';
  click(byText('.prc-submit-popover button','Submit review')!);
  await until(()=>!host.querySelector('[data-testid="prc-pending-bar"]'),'the review sent');
  assert.deepEqual(calls.filter(call=>call.command==='github.pr.pendingReview.submit').at(-1)!.input,{folderId:'f',number:7,event:'REQUEST_CHANGES',body:'Please fix.',expectedHeadSha:'aaa1111'});
  root.unmount();
  // Your own pull request: GitHub takes only a comment from you.
  author='rev';
  pending={headSha:'aaa1111',comments:[{id:'p2',path:'README.md',line:2,side:'RIGHT',body:'Typo.',createdAt:'2027-01-02T00:00:00Z'}]};
  root=await mountCode();
  await until(()=>host.querySelector('[data-testid="prc-submit"]'),'Submit review');
  click(host.querySelector('[data-testid="prc-submit"]')!);
  await until(()=>document.querySelector('.prc-submit-popover'),'the submit menu');
  assert.deepEqual(Array.from(popover().querySelectorAll('.prc-verdict')).map(node=>node.querySelector('.prd-menu-two > span')!.textContent),['Comment']);
  assert.match(popover().textContent??'',/You opened this pull request, so GitHub only takes a comment from you\./);
  click(byText('.prc-submit-popover button','Submit review')!);
  await until(()=>count('github.pr.pendingReview.submit')===3,'the comment review');
  assert.equal(calls.filter(call=>call.command==='github.pr.pendingReview.submit').at(-1)!.input.event,'COMMENT');
  root.unmount();
});

// Spec: MUS-SPEC-08-1342K (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342k)
await check('#1331 a push blocks the pending review until the new commits are loaded and the comments are moved to them', async () => {
  reset();
  pending={headSha:'aaa1111',comments:[{id:'p1',path:'src/widget.ts',line:3,side:'RIGHT',body:'Why three?',createdAt:'2027-01-02T00:00:00Z'}]};
  const root=await mountCode();
  await until(()=>host.querySelector('[data-testid="prc-submit"]'),'Submit review');
  latest='bbb2222';
  click(host.querySelector('button[aria-label="More pull request actions"]')!);
  await until(()=>document.querySelector('[role="menuitem"]'),'the ⋯ menu');
  click(byText('[role="menuitem"]','Refresh')!);
  await until(()=>host.querySelector('[data-testid="prc-stale"]'),'the stale state');
  assert.match(host.querySelector('[data-testid="prc-stale"]')!.textContent??'',/Your review waits: new commits were pushed after aaa1111\. Load them and check your comments before you submit\./);
  // The checks follow the reviewed head again, though the refresh first read them before the push was pinned.
  await until(()=>host.querySelector('.prd-checks-trigger')?.getAttribute('aria-label')==='Open checks: No checks reported','the reviewed head’s checks');
  assert.equal(calls.filter(call=>call.command==='github.pr.checks').at(-1)!.input.headSha,'aaa1111');
  const submit=()=>host.querySelector<HTMLButtonElement>('[data-testid="prc-submit"]')!;
  assert.equal(submit().getAttribute('aria-disabled'),'true');
  assert.equal(submit().getAttribute('aria-description'),'Load the new commits first');
  click(submit());
  await delay(40);
  assert.ok(!document.querySelector('.prc-submit-popover'),'a blocked review never opens');
  assert.equal(count('github.pr.pendingReview.submit'),0);
  click(byText('[data-testid="prc-stale"] button','Load new commits')!);
  await until(()=>/written on aaa1111/.test(host.querySelector('[data-testid="prc-stale"]')?.textContent??''),'the moved state');
  assert.equal(submit().getAttribute('aria-description'),'Move your comments to these commits first');
  click(byText('[data-testid="prc-stale"] button','Move to bbb2222')!);
  await until(()=>!host.querySelector('[data-testid="prc-stale"]'),'the comments moved');
  assert.deepEqual(calls.find(call=>call.command==='github.pr.pendingReview.repin')!.input,{folderId:'f',number:7,headSha:'bbb2222'});
  assert.equal(submit().getAttribute('aria-disabled'),null,'Submit works again');
  root.unmount();
});

// Spec: MUS-SPEC-08-1342L (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342l)
await check('#1331 a failed read of the changes says so with Retry and Open on GitHub, and Retry recovers', async () => {
  reset();
  filesFail='GitHub is having trouble right now. Try again shortly.';
  const root=createRoot(host);root.render(<PullRequestDetail folderId="f" number={7} jump={{section:'files',n:1}}/>);
  await until(()=>host.querySelector('.prc .resource-state-error'),'the error state');
  const state=host.querySelector('.prc .resource-state-error')!;
  assert.match(state.textContent??'',/Couldn’t load the changes/);
  assert.match(state.textContent??'',/GitHub is having trouble right now\. Try again shortly\./);
  assert.ok(byText('.prc .resource-state-error button','Open on GitHub'));
  filesFail='';
  click(byText('.prc .resource-state-error button','Retry')!);
  await until(()=>fileSection('README.md'),'the files after Retry');
  root.unmount();
});
process.exit(0);
