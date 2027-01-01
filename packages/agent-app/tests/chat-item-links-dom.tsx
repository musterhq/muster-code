/** Run with npm run test:renderer (suite chat-item-links-dom): #1331 part 4 against a fake bridge that keeps chat links like the
 *  runtime (chat.links.* plus chatLinksChanged). The Link to chat palette links a pull request and the header chip then
 *  counts it; Linked items lists the linked PR and issue and Unlink removes them; Link pull request validates its input and
 *  previews the pull request; the sidebar badges follow chatLinksChanged. */
import {check} from './dom-check.ts';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput=null;
for(const name of ['KeyboardEvent','MouseEvent','PointerEvent','FocusEvent'])if(!(window as any)[name])(window as any)[name]=class extends window.Event {constructor(type:string,init:any={}){super(type,init);Object.assign(this,init);}};
const saved=new Map<string,string>();
const storage={getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>{saved.set(key,value);},removeItem:(key:string)=>{saved.delete(key);}};
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true,window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,CustomEvent:window.CustomEvent,Event:window.Event,
  ResizeObserver:class{observe(){}disconnect(){}unobserve(){}},requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:storage,sessionStorage:storage});
const styles=()=>({getPropertyValue:()=>'',direction:'ltr',position:'static',overflow:'visible',overflowX:'visible',overflowY:'visible',display:'block',animationName:'none',transitionProperty:'none',transitionDuration:'0s',transitionDelay:'0s',animationDuration:'0s',paddingTop:'0px',paddingBottom:'0px',paddingLeft:'0px',paddingRight:'0px'});
Object.assign(globalThis,{getComputedStyle:styles});(window as any).getComputedStyle=styles;
(window.HTMLElement.prototype as any).getBoundingClientRect=function(){return {x:0,y:0,width:600,height:400,left:0,top:0,right:600,bottom:400};};
(window.HTMLElement.prototype as any).getClientRects=function(){return [this.getBoundingClientRect()];};
(window.HTMLElement.prototype as any).scrollIntoView=function(){};
(window.document as any).hasFocus=()=>true;
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{platform:'MacIntel',userAgent:'linkedom',clipboard:{writeText:async()=>undefined}}});

// --- Fake runtime: chats with links, one GitHub folder (acme/widgets) -----------------------------------------
const calls:{command:string;input:any}[]=[];
const listeners=new Set<(event:any)=>void>();
const emit=(event:any)=>{for(const listener of [...listeners])listener(event);};
const now=new Date().toISOString();
const chat=(id:string,title:string,links:any[]=[])=>({id,title,folderId:'f',status:'completed',updatedAt:now,pinned:false,archived:false,draft:'',model:'fixture',mode:'agent',...(links.length?{links}:{})});
let chats:any[]=[chat('review','Review the rate limiter change'),chat('docs','Write the config docs'),{...chat('old','Archived work'),archived:true}];
const key=(t:any)=>`${t.kind}:${t.host.toLowerCase()}/${t.repo.toLowerCase()}#${t.number}`;
const snapshot=()=>({version:Date.now(),chats,folders:[{id:'f',name:'widgets',path:'/widgets'}],projects:[],activeChatId:'review'});
const setLinks=(chatId:string,links:any[])=>{chats=chats.map(c=>{if(c.id!==chatId)return c;const {links:_old,...rest}=c;return links.length?{...rest,links}:rest;});emit({type:'chatLinksChanged',chatId,links});};
const linksOf=(chatId:string)=>chats.find(c=>c.id===chatId)?.links??[];
const pulls:Record<number,any>={
  1:{number:1,nodeId:'n1',title:'Add a token-bucket rate limiter to the API client',body:'',url:'https://github.com/acme/widgets/pull/1',state:'open',draft:false,author:'bench',headRef:'bench/feature',headSha:'a',baseRef:'main',mergeable:true,mergeableState:'clean',additions:640,deletions:640,changedFiles:40,commits:3,requestedReviewers:[],createdAt:now,updatedAt:now},
  3:{number:3,nodeId:'n3',title:'Refactor session cache eviction',body:'',url:'https://github.com/acme/widgets/pull/3',state:'open',draft:false,author:'bob',headRef:'cache',headSha:'b',baseRef:'main',mergeable:true,mergeableState:'clean',additions:80,deletions:80,changedFiles:4,commits:1,requestedReviewers:[],createdAt:now,updatedAt:now},
};
(window as any).muster={subscribe(fn:any){listeners.add(fn);return()=>{listeners.delete(fn);};},async invoke(command:string,input:any){
  calls.push({command,input});
  if(command==='app.snapshot')return snapshot();
  if(command==='github.repo')return {nameWithOwner:'acme/widgets',url:'https://github.com/acme/widgets',defaultBranch:'main',mergeMethods:['squash'],viewerCanPush:true};
  if(command==='github.pr.get'){const value=pulls[input.number];if(!value)throw new Error('github.pr.get: GitHubError: Not found on GitHub.');return value;}
  if(command==='github.pr.checks')return {headSha:'a',items:[],summary:{passed:4,failed:0,pending:1,skipped:0}};
  if(command==='github.issue.summary')return {number:input.number,title:'Rate limiter drops requests after the laptop wakes from sleep',url:`https://github.com/acme/widgets/issues/${input.number}`,state:'open',author:'alice',comments:3,updatedAt:now};
  if(command==='chat.links.list')return linksOf(input.chatId);
  if(command==='chat.links.add'){
    const target=input.target??(()=>{const m=/github\.com\/([\w.-]+\/[\w.-]+)\/(pull|issues)\/(\d+)/.exec(input.url);return {kind:m![2]==='pull'?'pr':'issue',host:'github.com',repo:m![1],number:Number(m![3])};})();
    const existing=linksOf(input.chatId).find((l:any)=>key(l)===key(target));
    if(existing)return {link:existing,added:false};
    const link={...target,source:input.source??'user',addedAt:new Date().toISOString()};
    setLinks(input.chatId,[...linksOf(input.chatId),link]);return {link,added:true};
  }
  if(command==='chat.links.remove'){const before=linksOf(input.chatId);const after=before.filter((l:any)=>key(l)!==key(input.target));setLinks(input.chatId,after);return {removed:after.length!==before.length};}
  if(command==='chat.links.byTarget')return chats.filter(c=>!c.archived&&(c.links??[]).some((l:any)=>key(l)===key(input))).map(c=>({chatId:c.id,title:c.title,folderId:c.folderId,source:c.links.find((l:any)=>key(l)===key(input)).source,addedAt:now}));
  if(command==='chat.links.migrate')return {added:0};
  if(command==='clipboard.write')return;
  if(command==='chat.timeline')return {items:[],revision:0};
  return undefined;
}};

const React=await import('react');
const {act}=React;
const {createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
const links=await import('../src/renderer/components/links');
const {useStoreSelector}=await import('../src/renderer/useStore');
await store.boot();
const host=document.getElementById('root')!;
const settle=async(ms=60)=>{await act(async()=>{await delay(ms);});};
const until=async(ok:()=>unknown,what:string,ms=4000)=>{for(const end=Date.now()+ms;Date.now()<end;await settle(20))if(ok())return;assert.fail(`timed out waiting for ${what}`);};
const text=(el:Element|null|undefined)=>(el?.textContent??'').replace(/\s+/g,' ').trim();
const click=async(el:Element|null|undefined,what:string)=>{assert.ok(el,`${what} exists`);await act(async()=>{(el as HTMLElement).click();await delay(30);});};
const type=async(el:Element|null,value:string)=>{assert.ok(el,'input');let proto=Object.getPrototypeOf(el),descriptor:PropertyDescriptor|undefined;while(proto&&!(descriptor=Object.getOwnPropertyDescriptor(proto,'value')))proto=Object.getPrototypeOf(proto);await act(async()=>{descriptor!.set!.call(el,value);el!.dispatchEvent(new window.Event('input',{bubbles:true}));await delay(20);});};
const press=async(el:Element,key:string)=>{await act(async()=>{el.dispatchEvent(new (window as any).KeyboardEvent('keydown',{bubbles:true,cancelable:true,key}));await delay(30);});};
const called=(command:string)=>calls.filter(c=>c.command===command);
const pr1={kind:'pr' as const,host:'github.com',repo:'acme/widgets',number:1};
const root=createRoot(host);

// Spec: MUS-SPEC-08-1331G (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331g)
await check('#1331 Link to chat searches chats, links the pull request, and the header chip then says Linked from 1 chat',async()=>{
  function Header(){const [open,setOpen]=React.useState(false);return <header><links.LinkedChatsChip target={pr1}/><button type="button" onClick={()=>setOpen(true)}>Link to chat</button><links.LinkToChatPalette target={pr1} open={open} onOpenChange={setOpen}/></header>;}
  await act(async()=>{root.render(<Header/>);});
  await settle();
  assert.equal(document.querySelector('[data-testid="linked-chats-chip"]'),null,'no chip while no chat links the pull request');
  await click([...host.querySelectorAll('button')].find(b=>text(b)==='Link to chat'),'Link to chat');
  await until(()=>document.querySelector('[data-testid="link-to-chat-palette"]'),'the palette');
  const rows=()=>[...document.querySelectorAll('[data-testid="link-to-chat-palette"] [role=option]')];
  assert.deepEqual(rows().map(text),['Review the rate limiter changewidgets','Write the config docswidgets'],'unarchived chats only');
  await type(document.querySelector('[data-testid="link-to-chat-palette"] input'),'rate limiter');
  assert.deepEqual(rows().map(text),['Review the rate limiter changewidgets'],'the search narrows to matching chats');
  await press(document.querySelector('[data-testid="link-to-chat-palette"] input')!,'Enter');
  await until(()=>!document.querySelector('[data-testid="link-to-chat-palette"]'),'the palette to close');
  assert.deepEqual(called('chat.links.add').at(-1)?.input,{chatId:'review',target:pr1,source:'user'});
  await until(()=>document.querySelector('[data-testid="linked-chats-chip"]'),'the chip');
  const chip=document.querySelector('[data-testid="linked-chats-chip"]')!;
  assert.equal(text(chip),'1');
  assert.equal(chip.getAttribute('aria-label'),'Linked from 1 chat');
  await click(chip,'the chip');
  await until(()=>document.querySelector('[data-testid="linked-chats-popover"]'),'the popover');
  assert.match(text(document.querySelector('[data-testid="linked-chats-popover"]')),/Linked from 1 chat.*Review the rate limiter change.*Linked by you.*Linked chat/);
  // Opening the palette again marks the linked chat.
  await press(document.querySelector('[data-testid="linked-chats-popover"]')!,'Escape');
  await click([...host.querySelectorAll('button')].find(b=>text(b)==='Link to chat'),'Link to chat again');
  await until(()=>rows().length===2,'the palette rows');
  assert.equal(rows()[0]!.getAttribute('aria-disabled'),'true');
  assert.match(text(rows()[0]),/Linked$/);
  await press(document.querySelector('[data-testid="link-to-chat-palette"] input')!,'Escape');
  await act(async()=>{root.render(<></>);});
});

// Spec: MUS-SPEC-08-1331H (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331h)
await check('#1331 Linked items lists the linked issue and pull request with their state, and Unlink removes each',async()=>{
  await act(async()=>{await (window as any).muster.invoke('chat.links.add',{chatId:'review',url:'https://github.com/acme/widgets/issues/11',source:'agent'});});
  await act(async()=>{root.render(<links.LinkedItemsPanel chatId="review"/>);});
  await until(()=>text(host).includes('Add a token-bucket rate limiter')&&text(host).includes('Rate limiter drops requests'),'both rows with host titles');
  assert.equal(text(host.querySelector('[aria-label="Linked issues"] h2')),'Issues');
  assert.match(text(host.querySelector('[data-testid="linked-issue-row"]')),/#11.*Rate limiter drops requests.*3.*alice.*acme\/widgets.*Open/);
  assert.match(text(host.querySelector('[data-testid="linked-pr-row"]')),/#1.*Add a token-bucket rate limiter to the API client.*\+640.*−640.*bench.*bench\/feature → main/);
  assert.ok(host.querySelector('[data-testid="linked-pr-row"] [aria-label="1 checks running"]'),'the checks glyph');
  assert.match(text(host.querySelector('.links-footer')),/1 linked.*1 open.*synced just now.*Link pull request/);
  const unlink=async(row:string)=>{
    await click(host.querySelector(`[data-testid="${row}"] [aria-label^="Actions for"]`),`${row} menu`);
    await until(()=>[...document.querySelectorAll('[role=menuitem]')].some(item=>text(item)==='Unlink from chat'),'the row menu');
    assert.deepEqual([...document.querySelectorAll('[role=menuitem]')].map(text),['Copy link','Open','Unlink from chat']);
    await click([...document.querySelectorAll('[role=menuitem]')].find(item=>text(item)==='Unlink from chat'),'Unlink from chat');
  };
  await unlink('linked-issue-row');
  await until(()=>!host.querySelector('[data-testid="linked-issue-row"]'),'the issue row to go');
  assert.deepEqual(called('chat.links.remove').at(-1)?.input,{chatId:'review',target:{kind:'issue',host:'github.com',repo:'acme/widgets',number:11}});
  await unlink('linked-pr-row');
  await until(()=>host.querySelector('[data-testid="linked-items-empty"]'),'the empty state');
  assert.match(text(host),/No linked pull requests.*Pull requests the agent opens from this chat land here.*Link pull request/);
});

// Spec: MUS-SPEC-08-1331I (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331i)
await check('#1331 Link pull request validates the input, previews who wants to merge into what, and links once',async()=>{
  await act(async()=>{root.render(<><links.LinkedItemsPanel chatId="review"/><links.LinkPullRequestDialogHost/></>);});
  await click([...host.querySelectorAll('button')].find(b=>text(b)==='Link pull request'),'Link pull request');
  await until(()=>document.querySelector('[data-testid="link-pull-request-dialog"]'),'the dialog');
  const dialog=()=>document.querySelector('[data-testid="link-pull-request-dialog"]')!;
  const input=()=>dialog().querySelector('input')!;
  const linkButton=()=>[...dialog().querySelectorAll('button')].find(b=>/^Link(ing\.\.\.)?$/.test(text(b))) as HTMLButtonElement;
  assert.match(text(dialog()),/Link pull request.*Paste a pull request URL or enter 123 \/ #123\./);
  await settle(40);
  await type(input(),'pull twelve');
  await until(()=>/Use a pull request URL, 123, or #123\./.test(text(dialog())),'the invalid-input sentence');
  assert.equal(linkButton().disabled,true);
  await type(input(),'https://github.com/someone/else/pull/4');
  assert.match(text(dialog()),/No folder in this chat can read github\.com\/someone\/else\./);
  await type(input(),'#3');
  assert.equal(linkButton().disabled,false);
  assert.match(text(dialog().querySelector('[data-testid="link-preview"]')),/github\.com\/acme\/widgets#3/,'the bare identity while the host is asked');
  await until(()=>/bob wants to merge into main/.test(text(dialog().querySelector('[data-testid="link-preview"]'))),'the debounced preview');
  assert.match(text(dialog().querySelector('[data-testid="link-preview"]')),/Refactor session cache eviction.*github\.com\/acme\/widgets#3.*bob wants to merge into main.*Open/);
  const adds=called('chat.links.add').length;
  await act(async()=>{const field=input();for(let i=0;i<2;i++)field.dispatchEvent(new (window as any).KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Enter'}));await delay(30);});
  await until(()=>!document.querySelector('[data-testid="link-pull-request-dialog"]'),'the dialog to close');
  assert.equal(called('chat.links.add').length,adds+1,'repeated Enter starts one request');
  assert.deepEqual(called('chat.links.add').at(-1)?.input,{chatId:'review',target:{kind:'pr',host:'github.com',repo:'acme/widgets',number:3},source:'user'});
  await until(()=>host.querySelector('[data-testid="linked-pr-row"]'),'the new row');
  await act(async()=>{root.render(<></>);});
});

// Spec: MUS-SPEC-08-1331J (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331j)
await check('#1331 the sidebar badges show the PR count and the issue number and follow chatLinksChanged',async()=>{
  function Row({id}:{id:string}){const value=useStoreSelector(state=>state.snapshot?.chats.find(c=>c.id===id));return value?<div data-row={id}><links.ChatLinkBadges chat={value} interactive={id==='docs'}/></div>:null;}
  await act(async()=>{root.render(<><Row id="docs"/><Row id="review"/></>);});
  await settle();
  assert.equal(host.querySelector('[data-row="docs"] [data-testid="chat-link-badges"]'),null,'no badges without links');
  await act(async()=>{await (window as any).muster.invoke('chat.links.add',{chatId:'docs',target:pr1,source:'user'});});
  await until(()=>host.querySelector('[data-row="docs"] .chat-link-badge[data-kind="pr"]'),'the PR badge');
  assert.equal(text(host.querySelector('[data-row="docs"] .chat-link-badge[data-kind="pr"]')),'1');
  await act(async()=>{await (window as any).muster.invoke('chat.links.add',{chatId:'docs',url:'https://github.com/acme/widgets/issues/11'});});
  await until(()=>host.querySelector('[data-row="docs"] .chat-link-badge[data-kind="issue"]'),'the issue badge');
  assert.equal(text(host.querySelector('[data-row="docs"] .chat-link-badge[data-kind="issue"]')),'11');
  await until(()=>/Issue #11: Rate limiter drops requests/.test(host.querySelector('[data-row="docs"] .chat-link-badge[data-kind="issue"]')?.getAttribute('aria-label')??''),'the issue label');
  await act(async()=>{await (window as any).muster.invoke('chat.links.add',{chatId:'docs',url:'https://github.com/acme/widgets/issues/12'});});
  await until(()=>text(host.querySelector('[data-row="docs"] .chat-link-badge[data-kind="issue"]'))==='+2','two issues read +2');
  await act(async()=>{await (window as any).muster.invoke('chat.links.remove',{chatId:'docs',target:pr1});});
  await until(()=>!host.querySelector('[data-row="docs"] .chat-link-badge[data-kind="pr"]'),'the PR badge to go');
  assert.ok(host.querySelector('[data-row="review"] .chat-link-badge[data-kind="pr"]'),'the other chat keeps its badge');
  await click(host.querySelector('[data-row="docs"] .chat-link-badge[data-kind="issue"]'),'the issue badge');
  await until(()=>store.getState().tabs.some(tab=>tab.id==='links:docs'),'Linked items to open');
  await act(async()=>{root.render(<></>);});
});
process.exit(0);
