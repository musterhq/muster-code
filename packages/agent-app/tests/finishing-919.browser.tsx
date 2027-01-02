import React from 'react';
import {createRoot} from 'react-dom/client';
import {check as domCheck} from './dom-check.ts';
import {applyThemeTokens, MUSTER_DARK, MUSTER_LIGHT} from '../src/shared/theme';
import '../src/renderer/styles.css';
import '../src/renderer/app-shell.css';
import '../src/renderer/components/summary-card.css';

const params = new URLSearchParams(location.search);
const capture = params.get('mode') === 'capture';
const html = document.documentElement;
html.dataset.theme = params.get('theme') ?? 'light';
applyThemeTokens(html, html.dataset.theme === 'dark' ? MUSTER_DARK : MUSTER_LIGHT);
const folder = {id:'demo', name:'Studio', path:'/fixture/studio'};
const chats = ['Review the browser flow', 'Release checklist', 'Keyboard navigation', 'Design notes'].map((title,i) => ({
  title, id:`chat-${i}`, folderId:i===3 ? undefined : folder.id, status:'completed', pinned:i===1,
  updatedAt:new Date(Date.now()-(i+1)*3600000).toISOString(), archived:false, draft:'', model:'fixture', mode:'agent',
}));
const chat = chats[0];
let contextMenuChat = '', pullState='open';
const reviewTask={id:'review-42',key:'OPS-42',title:'Check dispatch totals',source:'local',projectId:'dispatch',status:'todo',priority:'medium',blockedByIds:[],live:false,assigneeId:'member:editor',assigneeLabel:'Editor',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
const reviewProject={id:'dispatch',name:'Dispatch',source:'local',cwd:'/studio/dispatch',description:'Verify every batch before shipping.'};
const reviewAgents=['editor','reviewer'].map(id=>({id,projectId:'dispatch',kind:'agent',name:id==='editor'?'Editor':'Reviewer',title:'Quality engineer',role:'agent',runner:{providerId:'local',model:'review-model'}}));
let reviewRecord={...reviewTask,owner:{kind:'agent',id:'editor'},revision:7,dependencies:[],acceptance:'Confirm all three batches.',budgetMinutes:15,permissionMode:'read-only',ready:true};
const reviewWrites:string[]=[];
let withReports=false;
// #1355: the checkout question only comes up when this chat and the running one both edited the same uncommitted file.
let sharedEdit=false;
const reportExample={body:'```html-report\n<h1>Order counts</h1>\n```',createdAt:reviewTask.createdAt};
const listeners=new Set<(event:any)=>void>();
window.muster = {
  subscribe:listener=>{listeners.add(listener);return ()=>{listeners.delete(listener);};},
  invoke:(async (command:string,input:any) => {
    switch(command) {
      case 'paperclip.task': return {task:reviewTask,runs:withReports?[{id:'r1',chatId:'c1',status:'succeeded',source:'local',createdAt:reviewTask.createdAt}]:[],receipts:[],description:'',cards:[],comments:withReports?[
        {...reportExample,id:'user',author:{kind:'user',label:'You'}},
        {...reportExample,id:'run:r1:item',author:{kind:'agent',label:'Reviewer'},runChatId:'c1'},
      ]:[],mentionable:[],blocking:[],subtasks:[],addressee:null};
      case 'work.votes.list': return {votes:[]};
      case 'project.tasks.get': return reviewRecord;
      case 'project.members.list': return {members:reviewAgents,access:{editor:{active:true,canDispatch:true,permissionMode:'workspace'},reviewer:{active:true,canDispatch:true,permissionMode:'workspace'}}};
      case 'project.work': return {scheduler:{paused:false,permissionMode:'workspace',budgetMinutes:30}};
      case 'project.tasks.edit': reviewWrites.push('assign:'+input.patch.owner.id); return reviewRecord={...reviewRecord,owner:input.patch.owner,revision:8};
      case 'paperclip.task.start': reviewWrites.push('start:'+input.reviewedRevision);return {chatId:'run-1',branch:'muster/ops-42'};
      case 'github.pr.get': return {number:42,url:'https://github.com/example/studio/pull/42',state:pullState,draft:false};
      // #1331: the runtime keeps a chat's links and announces them (chat.links.add → chatLinksChanged); rows read the PR through the folder whose repository matches.
      case 'github.repo': return {nameWithOwner:'example/studio',url:'https://github.com/example/studio',defaultBranch:'main',mergeMethods:['merge'],viewerCanPush:true};
      case 'chat.links.add': {
        const target=input.target??{kind:'pr',host:'github.com',repo:'example/studio',number:Number(String(input.url).split('/').pop())};
        const owner=chats.find(item=>item.id===input.chatId) as any;
        const link={...target,source:input.source??'user',addedAt:new Date().toISOString()};
        owner.links=[...(owner.links??[]),link];
        for(const listener of listeners)listener({type:'chatLinksChanged',chatId:input.chatId,links:owner.links});
        return {link,added:true};
      }
      case 'chat.links.migrate': return {added:0};
      case 'automations.list': return [{id:'daily',name:'Daily report',target:{kind:'chat',chatId:'chat-1'},paused:false}];
      case 'chat.contextMenu': contextMenuChat=input.id; return null;
      case 'app.snapshot': return {version:1,chats,folders:[folder],projects:[],activeChatId:chat.id};
      case 'chat.timeline': return {items:[],revision:0};
      case 'chat.defaults': return {providerId:'fixture',model:'fixture',source:'runtime'};
      case 'chat.contextTelemetry': return {usedTokens:null,windowTokens:null,source:null,compacted:false,updatedAt:null};
      case 'providers.list': return [{id:'fixture',name:'Fixture',available:true,models:[{id:'fixture',name:'Fixture'}]}];
      case 'artifacts.sideChat.list': return {sideChats:[]};
      case 'chat.editOwners': return sharedEdit?chats.slice(0,3).map(row=>({path:'src/app.ts',chatId:row.id,title:row.title,status:row.status})):[];
      case 'git.changes': return sharedEdit?[{path:'src/app.ts',status:'M'}]:[];
      case 'checkout.leases': return {leases:[]};
      case 'processes.list': case 'processes.attach': return {sessions:[]};
      case 'browser.status': case 'browser.open': return {owner:input.owner,profileId:'personal',url:'about:blank',title:'Browser',loading:false};
      case 'files.list': return ['src','README.md','package.json'].map(name=>({name,path:name,kind:name==='src'?'directory':'file'}));
      case 'files.search': return {entries:[],truncated:false};
      case 'plugins.list': case 'plugins.inventory': case 'skills.list': return [];
    }
  }) as typeof window.muster.invoke,
};

const faults:string[] = [];
const nativeError = console.error.bind(console);
console.error = (...args:unknown[]) => { const text = args.map(String).join(' '); if (text.includes('render fault')) faults.push(text.slice(0, 400)); nativeError(...args); };
const frame = () => new Promise<void>(resolve => requestAnimationFrame(()=>resolve()));
async function settle() { await frame(); await frame(); }
/** Let running CSS transitions reach their end state, so a style is read at rest and not mid-fade. */
async function atRest() { await settle(); await Promise.all(document.getAnimations().filter(animation => 'transitionProperty' in animation).map(animation => animation.finished.catch(() => undefined))); await settle(); }
function el(selector:string) {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) throw new Error(`Missing ${selector}`);
  return node;
}
function expect(ok:unknown, message:string) { if (!ok) throw new Error(message); }
const near = (a:number, b:number, slack=0.6) => Math.abs(a - b) <= slack;
const inside = (inner:DOMRect, outer:DOMRect, slack=0.6) => inner.left >= outer.left - slack && inner.right <= outer.right + slack && inner.top >= outer.top - slack && inner.bottom <= outer.bottom + slack;
const alphaOf = (color:string) => { const match = /\/\s*([\d.]+)\s*\)$/.exec(color) ?? /rgba\([^)]*,\s*([\d.]+)\)$/.exec(color); return match ? Number(match[1]) : 1; };
/** A keyboard focus ring a person can actually see: matched by :focus-visible, drawn, and not a near-transparent hairline. */
function ringProblem(node:HTMLElement) {
  const style = getComputedStyle(node);
  if (!node.matches(':focus-visible')) return 'is not :focus-visible after focus()';
  if (style.outlineStyle === 'none' || parseFloat(style.outlineWidth) < 1) return `draws no outline (${style.outlineStyle} ${style.outlineWidth})`;
  if (alphaOf(style.outlineColor) < 0.4) return `draws an outline too faint to see (${style.outlineColor})`;
  return '';
}
const seconds = (list:string) => list.split(',').map(part => parseFloat(part) || 0);
const longest = (list:string) => Math.max(0, ...seconds(list));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce';
const failures:{name:string; error:string}[] = [];
const passed:string[] = [];
// A named check that records its failure instead of throwing, so one run reports every broken scenario.
const check = async (name:string, body:() => unknown | Promise<unknown>) => {
  // Where a previous check left the preview is kept for a reload of the window (MUS-SPEC-12-1245); every check starts from none.
  try{sessionStorage.removeItem('muster.pipPlacement');}catch{}
  await domCheck(name, body).then(() => { passed.push(name); }).catch(error => { failures.push({name, error:String(error?.message ?? error)}); });
};
async function run() {
  const store = await import('../src/renderer/store');
  const {Sidebar} = await import('../src/renderer/components/Sidebar');
  const {Workspace} = await import('../src/renderer/components/Workspace');
  const {ConnectModelPrompt} = await import('../src/renderer/components/SetupGuide');
  const {ResourcePane} = await import('../src/renderer/components/ResourcePane');
  const {WorkControls} = await import('../src/renderer/components/WorkControls');
  const {Composer} = await import('../src/renderer/components/Composer');
  const {Timeline, ChatView} = await import('../src/renderer/components/ChatView');
  const {ActivityGroup} = await import('../src/renderer/components/ActivityGroup');
  const {AppGlyph} = await import('../src/renderer/components/AppGlyph');
  const appMotion = params.get('appMotion');
  if (appMotion) html.setAttribute('data-motion', appMotion);
  await store.boot();
  await store.selectChat(chat.id);
  store.openTab({id:'browser:demo',kind:'browser',title:'Browser',pinned:true});
  store.openFilesTab(folder.id,folder.name);
  store.openTab({id:'processes:demo',kind:'processes',title:'Terminal'});
  store.activateTab('browser:demo');
  const step = (i:number, item:Record<string, unknown>, status = 'completed'):any => ({text:'', ...item, id:`step-${i}`, chatId:chat.id, status, createdAt:new Date(Date.now()-(6-i)*1000).toISOString()});
  const tools = [
    {kind:'tool',data:{type:'mcpToolCall',server:'muster_browser',tool:'browser_navigate',arguments:{url:'https://studio.test/preview'}}},
    {kind:'tool',data:{type:'mcpToolCall',server:'muster_computer',tool:'get_app_state',arguments:{app:'Mail'}}},
    {kind:'tool',data:{type:'commandExecution',command:'npm test -- navigation'}},
  ];
  const items:any[] = [
    {kind:'user',text:'Check the preview and run the navigation tests.'},
    {kind:'assistant',text:'I’ll check the page first, then verify keyboard navigation.'},
    ...tools,
    {kind:'assistant',text:'The preview opened. All 12 navigation tests passed, including moving between tabs and restoring focus after closing one.'},
  ].map((item, i) => step(i, item));
  const palette = params.get('shot') === 'palette';
  if (palette) {
    items[0].text = 'Review the new navigation in a narrow window. Check keyboard shortcuts and make sure switching tabs keeps my draft.';
    items[1].text = 'I’ll open the preview, check the focus order and run the navigation tests.';
    items[5].text = 'All **12 navigation tests passed**. Switching tabs kept the draft intact.\n\n| Check | Result |\n| --- | --- |\n| Keyboard navigation | Passed |\n| Restore focus | Passed |\n| Preserve draft | Passed |';
  }
  const wide = params.get('wide') === '1';
  function Page() {
    return <div className="app" style={{display:'flex',height:'100vh'}}>
      <nav className="nav" aria-label="Chats and folders" style={{width:260}}><div className="nav-content" style={{width:244}}><div className="nav-chats"><Sidebar/></div></div></nav>
      <main className="center" style={{display:'flex',flexDirection:'column',flex:1,minWidth:0}}>
        <header className="chat-head"><span className="chat-head-title">{chat.title}</span></header>
        <Timeline chatId={chat.id} items={items}/>
        <Composer chat={store.getState().snapshot!.chats[0]!}/>
        <div id="standalone-mark" style={{padding:8}}><AppGlyph app="Mail" target="computer"/></div>
        <div id="running-activity" style={{padding:8}}><ActivityGroup items={tools.map((tool, i) => step(10 + i, tool, i === 2 ? 'running' : 'completed'))}/></div>
      </main>
      <aside className="workspace" aria-label="Resources" style={{width:wide ? 440 : 280, flex:'none', display:'flex', flexDirection:'column'}}><div className="right-pane-content"><Workspace/></div></aside>
    </div>;
  }
  createRoot(document.getElementById('root')!).render(<Page/>);
  await settle(); await settle();
  const guard=await import('../src/renderer/components/ParallelRunGuard');
  const changeBlocker=(index:number)=>{
    const snapshot={...store.getState().snapshot!,chats:chats.map((row,i)=>({...row,status:i===index?'running':i===1?'interrupted':'completed'}))};
    for(const listener of listeners)listener({type:'snapshot',snapshot});
  };
  const mountGuard=()=>{
    // A chat with history that edited the same file as the running one (a new chat never asks, #1355).
    sharedEdit=true;
    for(const listener of listeners)listener({type:'timeline',chatId:chat.id,items:[{id:'asked',chatId:chat.id,kind:'user',text:'Edit src/app.ts',createdAt:new Date().toISOString()}]});
    const host=document.createElement('div');document.body.appendChild(host);
    const root=createRoot(host);root.render(<guard.ParallelRunHost/>);
    return ()=>{root.unmount();host.remove();sharedEdit=false;for(const listener of listeners)listener({type:'timeline',chatId:chat.id,items:[]});};
  };
  const mountTask=async()=>{
    const {TaskView}=await import('../src/renderer/components/HubTask');
    const host=document.createElement('div');document.body.appendChild(host);
    const root=createRoot(host);
    host.style.cssText='position:fixed;inset:0;display:flex;flex-direction:column;background:var(--bg);z-index:3';
    const snapshot={projects:[reviewProject],tasks:[reviewTask],goals:[],agents:[],runs:[],inbox:[]};
    root.render(<TaskView taskId={reviewTask.id} snapshot={snapshot as any} onOpenTask={()=>{}} onOpenAgent={()=>{}}/>);
    await atRest();
    return ()=>{root.unmount();host.remove();};
  };
  if (capture) {
    // Review captures (scripts pass mode=capture): one state per shot, no assertions.
    const shot = params.get('shot');
    if(shot==='delegate'){
      reviewAgents[1].name='Alexandra Fernández-Ramachandran';
      reviewAgents[1].title='Independent release and reliability engineering';
      reviewRecord.acceptance='Review site operations and recovery evidence. '.repeat(100);
      await mountTask();
      document.querySelector<HTMLButtonElement>('.ws-delegate')?.click();await atRest();
      document.querySelector<HTMLButtonElement>('.task-delegate .agent-choice-button')?.click();await atRest();
    }
    if(shot==='checkout'){
      mountGuard();changeBlocker(1);
      void guard.sendWithCheckoutGuard(chat.id,{hasAttachments:false},async()=>true);
      await atRest();await new Promise(resolve=>setTimeout(resolve,350));
    }
    if (shot === 'reading' || palette) {
      el('.center').style.flex = `0 0 ${params.get('width')}px`;
      el('.workspace').style.flex = '1';
      el('.workspace').style.maxWidth = 'none';
      el('.workspace').style.minWidth = '0';
      el('#standalone-mark').hidden = el('#running-activity').hidden = true;
      await atRest();
      if (palette) {
        const input = el('.composer-input');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(input,'Check the split view too');
        input.dispatchEvent(new Event('input',{bubbles:true}));
      }
      if (el('.turn-worked').getAttribute('aria-expanded') === 'false') el('.turn-worked').click();
    }
    if (shot === 'activity') el('.activity-group .activity-summary').click();
    if (shot === 'tabs') { store.activateTab(`files:${folder.id}`); await settle(); await settle(); el('#resource-tab-browser\\:demo').parentElement!.querySelector<HTMLElement>('.workspace-tab-close')!.focus(); }
    if (shot === 'sidebar') el('[data-folder-id="demo"] .nav-disclosure').focus();
    await atRest();
    (globalThis as any).testResult = {ok:true, capture:shot};
    return;
  }

  // Spec: MUS-SPEC-01-938A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-938a)
  await check('the chat and composer share a reading column as the workspace resizes', async () => {
    const group = el('#running-activity .activity-summary');
    if (group.getAttribute('aria-expanded') !== 'true') group.click();
    await atRest();
    const arrow = el('#running-activity .tool-row-head .tool-chevron');
    expect(Number(getComputedStyle(arrow).opacity) >= 0.6, 'tool disclosure is invisible until hover');
    group.click();
    await atRest();
    expect(Number(getComputedStyle(el('#running-activity .activity-summary .tool-chevron')).opacity) >= 0.6, 'group disclosure is invisible until hover');
    group.click();
    await atRest();
    const center = el('.center'), previous = center.style.flex;
    const input = el('.composer-input') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!;
    setter.call(input,'Keep this draft');
    input.dispatchEvent(new Event('input',{bubbles:true}));
    try {
      for (const width of [400,780,960]) {
        center.style.flex = `0 0 ${width}px`;
        await atRest();
        const inset = rect(el('.timeline-row .msg-assistant .md-body')).left - rect(input).left - parseFloat(getComputedStyle(input).paddingLeft);
        expect(near(inset,0), `reply inset at ${width}px was ${inset}px`);
        expect(input.value === 'Keep this draft' && !input.disabled && input.isConnected, 'draft lost on resize');
      }
    } finally {
      center.style.flex = previous;
      await atRest();
    }
  });

  // Spec: MUS-SPEC-01-978A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-978a)
  await check('a reserved scrollbar keeps the reply aligned with the draft',async()=>{
    const style=document.createElement('style');
    style.textContent='.timeline { overflow-y:scroll!important; scrollbar-width:auto!important; } .timeline::-webkit-scrollbar { width:15px!important; }';
    const center=el('.center'),previous=center.style.flex,input=el('.composer-input');
    document.head.appendChild(style);
    try{
      for(const width of [400,780,960]){
        center.style.flex='0 0 '+width+'px';await atRest();
        const inset=rect(el('.timeline-row .msg-assistant .md-body')).left-rect(input).left-parseFloat(getComputedStyle(input).paddingLeft);
        expect(near(inset,0),'scrollbar offset '+inset+' at '+width);
      }
    }finally{style.remove();center.style.flex=previous;await atRest();}
  });

  // Spec: MUS-SPEC-15-941A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-941a)
  await check('dark chat separates user bubbles, canvas, navigation and the composer', async () => {
    const original = html.dataset.theme;
    const bubble = '.timeline-row .msg-user';
    const background = (selector:string) => getComputedStyle(el(selector)).backgroundColor;
    const input = el('.composer-input') as HTMLTextAreaElement;
    const originalSize = html.dataset.chatText;
    const draft = 'Keep the design review draft';
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(input,draft);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    try {
      html.dataset.theme = 'dark';
      applyThemeTokens(html, MUSTER_DARK);
      await atRest();
      for (const [selector,colour] of [
        [bubble,'rgb(46, 46, 45)'], ['.center','rgb(17, 17, 17)'], ['div.composer','rgb(42, 42, 43)'],
        ['.composer-send','rgb(255, 255, 255)'],
      ] as const) expect(background(selector) === colour, `${selector} is ${background(selector)}, expected ${colour}`);
      expect(getComputedStyle(el('.nav')).getPropertyValue('--nav-solid').trim() === '#181818','wrong sidebar surface');
      expect(getComputedStyle(el(bubble)).color === 'rgb(255, 255, 255)','low emphasis user text');
      html.dataset.chatText = '16';
      expect(getComputedStyle(el(bubble)).fontSize === getComputedStyle(el('.msg-assistant .md-body')).fontSize, 'bubble ignores the chat text size');
      applyThemeTokens(html, {...MUSTER_DARK, id:'custom-test', tokens:{bg:'#142030',accent:'#33ccbb'}});
      await atRest();
      expect(background('.center') === 'rgb(20, 32, 48)' && background(bubble) !== 'rgb(46, 46, 45)', 'custom theme lost its colours');
      html.dataset.theme = 'light';
      applyThemeTokens(html, MUSTER_LIGHT);
      await atRest();
      expect(background(bubble) !== 'rgb(46, 46, 45)' && background('div.composer') !== 'rgb(42, 42, 43)', 'dark surfaces leaked into light');
      expect(draft && input.value === draft,'lost the draft on theme change');
    } finally {
      if (originalSize === undefined) delete html.dataset.chatText;
      else html.dataset.chatText = originalSize;
      html.dataset.theme = original;
      applyThemeTokens(html, original === 'dark' ? MUSTER_DARK : MUSTER_LIGHT);
      await atRest();
    }
  });

  // Spec: MUS-SPEC-09-942A (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-942a)
  await check('browser controls reflow without losing the website address', async () => {
    const pane = el('.workspace'), previous = pane.style.cssText;
    const input = el('.browser-address-form input') as HTMLInputElement;
    const disclosure=el('.browser-more') as HTMLButtonElement;
    expect(disclosure.getAttribute('aria-expanded')==='false' && rect(el('.browser-tools')).height===0,'tools visible before opening');
    disclosure.click();
    await atRest();
    const url = 'https://studio.test/review';
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,url);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    try {
      for (const width of [520,316,280,520]) {
        pane.style.width = width+'px';
        pane.style.minWidth = '0';
        await atRest();
        const bar = rect(el('.browser-toolbar')), tools = rect(el('.browser-tools')), address = rect(el('.browser-address-form'));
        expect(rect(input).width >= 72 && input.value === url && !input.disabled, `address field at ${width}px is ${rect(input).width}px wide or lost its value`);
        expect(tools.height>0 && inside(tools,bar) && inside(address,bar) && inside(rect(el('.browser-navigation')),bar), 'browser controls clipped');
        expect(tools.left >= address.right || tools.top >= address.bottom, 'page tools overlap address');
      }
    } finally {
      disclosure.click();
      pane.style.cssText = previous;
      input.blur();
      await atRest();
    }
  });

  // Spec: MUS-SPEC-15-943A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-943a)
  await check('model setup stays aligned while the summary opens and closes', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      root.render(<div className="center" style={{position:'fixed',top:0,left:225,height:500}}>
        <div className="chat"><ConnectModelPrompt/><div className="composer"/></div>
      </div>);
      await settle();
      const center = host.querySelector<HTMLElement>('.center')!;
      for (const [mode,width,reserve] of [['float',1215,324],['reserve',820,310],['overlay',360,0]] as const) {
        center.style.width = width+'px';
        center.style.setProperty('--summary-reserve',reserve+'px');
        center.dataset.summary = mode;
        await atRest();
        const prompt = center.querySelector('.connect-model-prompt')!, box = rect(prompt);
        const composer = rect(center.querySelector('.composer')!);
        expect(inside(box,rect(center)) && near(box.left,composer.left) && near(box.right,composer.right), `${mode}: setup starts at ${box.left}, composer at ${composer.left}`);
        const actions = [...prompt.querySelectorAll('button')];
        expect(actions.length === 3 && actions.every(button=>inside(rect(button),box) && !button.disabled), 'setup action inaccessible');
      }
    } finally { root.unmount(); host.remove(); }
  });

  // Spec: MUS-SPEC-15-946A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-946a)
  await check('sidebar identity and chat title stay legible when the workspace narrows', async () => {
    const brand = el('.nav-brand'), heading = el('.chat-head-title'), center = el('.center');
    const prior = center.style.flex;
    try {
      expect(parseFloat(getComputedStyle(el('.nav-brand-word')).fontSize) >= parseFloat(getComputedStyle(el('.nav-toolbar .tool-button')).fontSize)+3, 'brand reads as another navigation row');
      for (const width of [780,400]) {
        center.style.flex = `0 0 ${width}px`;
        await atRest();
        const style = getComputedStyle(heading);
        expect(parseFloat(style.fontSize) >= 14 && Number(style.fontWeight) >= 550, 'chat title lacks emphasis');
        expect(inside(rect(heading),rect(el('.chat-head'))) && rect(heading).width > 80,'chat title clipped');
        expect(getComputedStyle(el('.chat-head')).backgroundImage === 'none','header gradient still visible');
      }
      brand.focus();
      expect(!ringProblem(brand),'home focus ring missing');
    } finally { center.style.flex = prior; brand.blur(); await atRest(); }
  });

  // Spec: MUS-SPEC-01-950A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-950a)
  await check('compact headers prioritize the title while keeping the conversation menu', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      root.render(<div className="app" data-nav-hidden="true" style={{position:'fixed',inset:0}}>
        <main className="center" style={{flex:'none',width:480}}>
          <header className="chat-head"><span className="chat-head-title">Workflow · four stages</span><span className="chat-head-folder">Dispatch examples</span></header>
          <WorkControls/>
        </main>
      </div>);
      await atRest();
      const center = host.querySelector<HTMLElement>('.center')!;
      const title = rect(center.querySelector('.chat-head-title')!);
      const controls = rect(center.querySelector('.work-controls')!);
      expect(title.width >= 140 && title.right <= controls.left,`Only ${title.width}px for title`);
      for (const selector of ['.summary-toggle','[aria-label="Conversation actions"]','[aria-label$="resource pane"]']) {
        expect(rect(center.querySelector(selector)!).width >= 24, 'Missing '+selector);
      }
      center.style.width='820px';
      await atRest();
      for(const selector of ['.chat-head-folder','[aria-label="Fork conversation"]','[aria-label="Copy local chat link"]']) {
        expect(rect(center.querySelector(selector)!).width > 0,'Missing after widening: '+selector);
      }
    } finally { root.unmount(); host.remove(); }
  });

  // Spec: MUS-SPEC-15-919A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-919a)
  await check('expand mixed activity and inspect a browser step', async () => {
    // #1354: a finished turn folds into "Worked for"; open it to reach its activity.
    if (document.querySelector('.turn-worked[aria-expanded="false"]')) { el('.turn-worked').click(); await settle(); await settle(); }
    const group = el('.activity-group');
    const summary = group.querySelector<HTMLElement>('.activity-summary')!;
    if (summary.getAttribute('aria-expanded') !== 'true') summary.click();
    await settle(); await settle();
    expect(summary.getAttribute('aria-expanded') === 'true', 'the activity summary did not expand');
    const rows = [...group.querySelectorAll<HTMLElement>('.tool-row-card')];
    expect(rows.length === 3, `expected a browser step, a desktop step and a command, got ${rows.length} rows`);
    const marks = [summary, ...rows.map(row => row.querySelector<HTMLElement>('.tool-row-head')!)].map(head => head.querySelector<HTMLElement>('.app-glyph, .tool-glyph')!);
    const boxed = marks.filter(mark => { const style = getComputedStyle(mark); return style.backgroundImage !== 'none' || (style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent') || style.boxShadow !== 'none'; });
    expect(!boxed.length, `${boxed.length} activity mark(s) are still boxed, tinted tiles (${boxed.map(mark => mark.dataset.app ?? mark.className).join(', ')})`);
    const tinted = marks.map(mark => ({mark, channels: (getComputedStyle(mark).color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)})).filter(({channels}) => Math.max(...channels) - Math.min(...channels) > 12);
    expect(!tinted.length, `activity marks are not a restrained neutral: ${tinted.map(({mark}) => `${mark.dataset.app ?? mark.className} ${getComputedStyle(mark).color}`).join(', ')}`);
    const rowColours = new Set(rows.map(row => getComputedStyle(row.querySelector('.app-glyph, .tool-glyph')!).color));
    expect(rowColours.size === 1, `step marks do not share one colour: ${[...rowColours].join(' | ')}`);
    const shapes = rows.map(row => [...row.querySelector('.app-glyph, .tool-glyph')!.querySelectorAll('svg')].map(svg => [...svg.classList].find(name => name.startsWith('lucide-') && !name.includes('-', 7)) ?? svg.getAttribute('class')).join());
    expect(new Set(shapes).size === 3, `browser, app and terminal marks are not distinct: ${shapes.join(' / ')}`);
    const glyphBoxes = rows.map(row => rect(row.querySelector('.app-glyph, .tool-glyph')!));
    expect(glyphBoxes.every(box => near(box.left, glyphBoxes[0].left) && near(box.width, glyphBoxes[0].width)), 'row marks do not share one column and width');
    const iconSizes = rows.map(row => rect(row.querySelector('.app-glyph svg, .tool-glyph svg')!).width);
    expect(iconSizes.every(size => near(size, iconSizes[0], 1)), `row icons differ in size: ${iconSizes.join(', ')}`);
    const textLefts = rows.map(row => rect(row.querySelector('.tool-row-text')!).left);
    expect(textLefts.every(left => near(left, textLefts[0])), 'row text does not line up');
    const labels = rows.map(row => row.querySelector('.tool-row-hit')!.getAttribute('aria-label'));
    expect(labels.every((label, i) => label && label.startsWith(['Opened', 'Looked at', 'Ran'][i])), `step actions are not readable: ${labels.join(' / ')}`);
    const browserRow = rows[0];
    browserRow.querySelector<HTMLElement>('.tool-row-hit')!.click();
    await settle(); await settle();
    expect(browserRow.querySelector('.tool-row-hit')!.getAttribute('aria-expanded') === 'true', 'the browser step did not open');
    expect((browserRow.querySelector('.tool-row-body')?.textContent ?? '').includes('studio.test'), 'the opened browser step does not show its page');
    const standalone = getComputedStyle(el('#standalone-mark .app-glyph'));
    expect(standalone.backgroundImage.includes('gradient'), 'a standalone preview mark lost its tint');
  });

  // Spec: MUS-SPEC-15-919B (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-919b)
  await check('open folder files from the focused sidebar', async () => {
    const rows = [...document.querySelectorAll<HTMLElement>('.nav-toolbar .tool-button, .nav-footer-action')];
    expect(rows.length >= 8, `expected the toolbar and footer rows, got ${rows.length}`);
    const metrics = rows.map(row => ({name: row.textContent, icon: rect(row.querySelector('svg')!), label: rect(row.querySelector('span')!), box: rect(row)}));
    const bad = (pick:(m:typeof metrics[number]) => number, what:string) => { const values = metrics.map(pick); return values.every(value => near(value, values[0])) ? '' : `${what} differ: ${metrics.map((m, i) => `${m.name} ${values[i].toFixed(1)}`).join(', ')}`; };
    const misaligned = [bad(m => m.icon.left, 'icon left edges'), bad(m => m.label.left, 'label left edges'), bad(m => m.box.height, 'row heights')].filter(Boolean);
    expect(!misaligned.length, `toolbar and footer do not line up: ${misaligned.join('; ')}`);
    const head = el('[data-folder-id="demo"] .nav-section-head');
    const disclosure = head.querySelector<HTMLElement>('.nav-disclosure')!;
    disclosure.focus(); await settle();
    const controls = ['.nav-disclosure', '[aria-label="Browse files in Studio"]', '[aria-label="New chat in Studio"]', '[aria-label="Actions for folder Studio"]'];
    const faint = controls.map(selector => { const node = head.querySelector<HTMLElement>(selector)!; node.focus(); const problem = ringProblem(node); return problem ? `${selector} ${problem}` : ''; }).filter(Boolean);
    const chatMain = el('[data-folder-id="demo"] .chat-row.is-active .chat-row-main'); chatMain.focus();
    const chatProblem = ringProblem(chatMain);
    expect(!faint.length && !chatProblem, `keyboard focus is not visible in the folder row: ${[...faint, chatProblem && `chat row ${chatProblem}`].filter(Boolean).join('; ')}`);
    disclosure.focus(); await settle();
    const browse = head.querySelector<HTMLElement>('[aria-label="Browse files in Studio"]')!;
    const reachable = [...el('.nav').querySelectorAll<HTMLElement>('button, [tabindex]')].filter(node => node.tabIndex >= 0 && node.getClientRects().length > 0);
    expect(reachable.indexOf(browse) === reachable.indexOf(disclosure) + 1, 'Browse files is not the next tab stop after its folder');
    expect(inside(rect(browse), rect(el('.nav-content'))), 'Browse files is clipped by the sidebar');
    store.activateTab('browser:demo'); await settle();
    browse.focus(); browse.click(); await settle(); await settle();
    expect(store.getState().activeTabId === `files:${folder.id}`, `Browse files opened ${store.getState().activeTabId} instead of the folder's files`);
    expect(document.querySelector('#resource-tab-files\\:demo')?.getAttribute('aria-selected') === 'true', 'the folder files tab is not the selected tab');
  });

  // Spec: MUS-SPEC-15-969A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-969a)
  await check('sidebar and resource icons stay legible and inactive tabs share the available width',async()=>{
    const icons=[...document.querySelectorAll('.nav-toolbar .tool-button > svg, .nav-footer-action > svg')];
    expect(icons.length>=8 && icons.every(icon=>near(rect(icon).width,17) && near(rect(icon).height,17)), 'uneven or undersized navigation symbols');
    const strip=el('.workspace-tabs'), prior=strip.style.width;
    try {
      strip.style.width='360px';
      const active=el('.workspace-tab.is-active .workspace-tab-label');
      active.focus();await atRest();
      const glyphs=[...strip.querySelectorAll('.workspace-tab-label > svg:first-child')];
      expect(glyphs.length>=3 && glyphs.every(icon=>near(rect(icon).width,15)), 'resource glyphs are too small');
      expect(getComputedStyle(active.querySelector('svg')!).color===getComputedStyle(active).color,'selected icon has a separate tint');
      if(glyphs.length===3 && rect(strip).width>=350) expect(glyphs.every(icon=>inside(rect(icon),rect(strip))), 'three tab icons should fit');
    } finally {strip.style.width=prior;}
  });

  // Spec: MUS-SPEC-15-919C (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-919c)
  await check('navigate overflowing resources and close the last tab', async () => {
    const strip = el('.workspace-tabs');
    expect(strip.scrollWidth > strip.clientWidth, `the strip does not overflow (${strip.scrollWidth} in ${strip.clientWidth})`);
    store.activateTab(`files:${folder.id}`); await settle(); await settle();
    const pinnedClose = el('#resource-tab-browser\\:demo').parentElement!.querySelector<HTMLElement>('.workspace-tab-close')!;
    expect(!pinnedClose.closest('.workspace-tab')!.classList.contains('is-active'), 'the pinned tab is still active');
    pinnedClose.focus(); await atRest();
    expect(pinnedClose.matches(':focus-visible'), 'the pinned close did not take keyboard focus');
    expect(getComputedStyle(pinnedClose).opacity === '1', `the focused close button of an inactive pinned tab is invisible (opacity ${getComputedStyle(pinnedClose).opacity})`);
    const labels = [...strip.querySelectorAll<HTMLElement>('[role="tab"]')];
    labels[1].focus();
    labels[1].dispatchEvent(new KeyboardEvent('keydown', {key:'End', bubbles:true, cancelable:true}));
    await settle(); await settle();
    const lastId = labels[labels.length - 1].id;
    expect(document.activeElement?.id === lastId, `End moved focus to ${document.activeElement?.id}, not ${lastId}`);
    const last = labels[labels.length - 1].closest<HTMLElement>('.workspace-tab')!;
    expect(last.classList.contains('is-active'), 'the last tab is not selected');
    const bounds = rect(strip);
    expect(inside(rect(last.querySelector('.workspace-tab-title')!), bounds), 'the selected title is cut off by the strip');
    expect(inside(rect(last.querySelector('.workspace-tab-close')!), bounds), 'the selected close button is cut off by the strip');
    const add = el('.resource-add-trigger');
    const addBox = rect(add), head = rect(el('.workspace-head'));
    expect(inside(addBox, head) && document.elementFromPoint(addBox.left + addBox.width / 2, addBox.top + addBox.height / 2)?.closest('.resource-add-trigger'), 'the add button is covered or outside the header');
    expect(add.getAttribute('aria-label') || add.textContent, 'the add button has no name');
    const before = [...strip.querySelectorAll('[role="tab"]')].length;
    last.querySelector<HTMLElement>('.workspace-tab-close')!.click();
    await settle(); await settle();
    const after = [...strip.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(after.length === before - 1, `closing the last tab left ${after.length} of ${before} tabs`);
    const selected = after.find(tab => tab.getAttribute('aria-selected') === 'true');
    expect(selected && document.activeElement === selected, `focus is on ${document.activeElement?.id || document.activeElement?.tagName}, not the surviving selected tab ${selected?.id}`);
  });

  // Spec: MUS-SPEC-15-919D (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-919d)
  await check('respect system and app motion preferences', async () => {
    const on = reduced();
    const live = el('#running-activity');
    // #1354: a running step shimmers its label (the sweep) instead of pulsing a tool glyph; app marks still pulse.
    const pulsing = [...live.querySelectorAll<HTMLElement>('.app-glyph.is-active, .tool-glyph.is-active, .live-activity-focus')];
    expect(pulsing.length > 0, 'the running activity has no live glyph or shimmer');
    const pulse = (node:Element) => { const style = getComputedStyle(node); return style.animationName !== 'none' && (style.animationIterationCount === 'infinite' || longest(style.animationDuration) > 0.01); };
    const stillPulsing = pulsing.filter(pulse);
    const targets = ['.workspace-tab', '.workspace-tab-close', '.workspace-tab-label', '.workspace-tabs-shell', '.tool-chevron', '.tool-glyph', '.app-glyph', '.activity-summary', '.nav-chevron', '.nav-group-panel', '.turn-worked', '.icon-button', '.tool-button', '.nav-footer-action', '.chat-row', '.resource-add-trigger'];
    const moving:string[] = [];
    for (const selector of targets) for (const node of document.querySelectorAll(selector)) if (longest(getComputedStyle(node).transitionDuration) > 0.001) { moving.push(`${selector} ${getComputedStyle(node).transitionDuration}`); break; }
    for (const pseudo of ['::before', '::after']) if (longest(getComputedStyle(el('.workspace-tabs-shell'), pseudo).transitionDuration) > 0.001) moving.push(`.workspace-tabs-shell${pseudo} ${getComputedStyle(el('.workspace-tabs-shell'), pseudo).transitionDuration}`);
    if (on) {
      expect(!stillPulsing.length, `${stillPulsing.length} active glyph(s) still pulse under reduced motion`);
      expect(!moving.length, `these still animate under reduced motion: ${[...new Set(moving)].join('; ')}`);
    } else {
      // The control: with no preference the same glyphs pulse and the close button fades, so the reduced run above is not vacuous.
      expect(stillPulsing.length > 0, 'without a preference the active glyphs should pulse');
      expect(moving.some(entry => entry.startsWith('.workspace-tab-close')), 'without a preference the close button should fade');
    }
  });
  // Spec: MUS-SPEC-15-959A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-959a)
  await check('the resource toggle follows the outer edge and keeps the selected tab and draft',async()=>{
    const home=el('.nav-brand-row');
    expect(!!home.querySelector('[aria-label="Sort chats"]') && !!home.querySelector('[aria-label="Search chats"]'),'brand actions missing');
    const editor=el('.composer-input') as HTMLTextAreaElement;
    const draft=editor.value;
    const testHost=document.createElement('div'); document.body.appendChild(testHost);
    const root=createRoot(testHost);
    const original=store.getState().resourcesHidden, originalNav=store.getState().navHidden;
    try {
      store.setNavHidden(true,{persist:false});store.setResourcesHidden(false);
      store.activateTab('files:demo');
      root.render(<div className="app" style={{position:'fixed',inset:0,display:'flex'}}><main className="center"><WorkControls/></main><ResourcePane/></div>);
      await atRest();
      const find=(s:string)=>testHost.querySelector<HTMLButtonElement>(s)!;
      const close=find('.workspace-head [aria-label="Hide resource pane"]');
      expect(close && rect(close).width>=24 && rect(close).right>rect(find('.resource-maximize')).right,'outer toggle missing');
      close.click();await settle();await atRest();
      const show=find('.work-controls [aria-label="Show resource pane"]');
      expect(show && rect(show).width>=24,'open action not reachable');
      show.click();await settle();await atRest();
      expect(!store.getState().resourcesHidden && store.getState().activeTabId==='files:demo','tab lost');
      expect(editor.value===draft && !!draft,'draft lost');
    }finally{root.unmount();testHost.remove();store.setResourcesHidden(original);store.setNavHidden(originalNav,{persist:false});}
  });
  // Spec: MUS-SPEC-15-967A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-967a)
  await check('the environment row stays inside the composer edges as the summary resizes',async()=>{
    const host=document.createElement('div');document.body.appendChild(host);
    const root=createRoot(host);
    try {
      root.render(<main className="center" style={{position:'fixed',left:280,top:0,height:700}}><ChatView/></main>);
      await atRest();
      const center=host.querySelector<HTMLElement>('.center')!;
      for(const [mode,width,reserve] of [['float',1215,324],['reserve',930,310],['reserve',820,310],['overlay',360,0],['float',1170,324]] as const){
        center.style.width=width+'px';
        center.style.setProperty('--summary-reserve',reserve+'px');
        center.dataset.summary=mode;
        await atRest();
        const composer=rect(center.querySelector('.composer')!), footer=rect(center.querySelector('.env-footer')!);
        const trigger=rect(center.querySelector('.env-footer-trigger')!);
        expect(near(footer.left,composer.left) && near(footer.right,composer.right) && inside(trigger,footer) && trigger.left>=rect(center).left,
          mode+' at '+width+': footer starts at '+footer.left+', composer at '+composer.left);
      }
    } finally {root.unmount();host.remove();}
  });
  // Spec: MUS-SPEC-15-962A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-962a)
  await check('the conversation title opens its own menu and leaves primary tools visible',async()=>{
    const host=document.createElement('div');document.body.appendChild(host);
    const root=createRoot(host);
    try {
      root.render(<div className="app" style={{position:'fixed',inset:0}}><main style={{width:640,flex:'none'}} className="center"><ChatView/><WorkControls/></main></div>);
      await atRest();
      const trigger=host.querySelector<HTMLButtonElement>('.chat-head button[aria-haspopup="menu"]');
      if(!trigger)throw Error('Title has no menu');
      trigger.focus();trigger.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
      await settle();
      expect(contextMenuChat===chat.id,'menu opened for another chat');
      expect(rect(trigger).right<rect(host.querySelector('.work-controls')!).left,'title overlaps tools');
      expect(rect(host.querySelector('.summary-toggle')!).width>=24,'summary missing');
      expect(!host.querySelector<HTMLElement>('.work-controls [aria-label="Conversation actions"]')?.offsetWidth,'duplicate menu');
    } finally {root.unmount();host.remove();}
  });
  // Spec: MUS-SPEC-15-971A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-971a)
  await check('a linked chat follows pull request changes and scheduled work without marking its neighbors',async()=>{
    await store.loadAutomations(true);
    store.openPullResource(folder.id,42,'Review','https://github.com/example/studio/pull/42',chat.id);
    store.closeTab('pull:demo:42');
    await settle();
    const row=(id:number)=>el('[data-chat-id="chat-'+id+'"] .chat-row-trail');
    expect(!!row(1).querySelector('[aria-label*="Daily report"]'),'missing schedule');
    const colors=new Set<string>();
    for(const state of ['open','closed','merged']){
      pullState=state;
      window.dispatchEvent(new Event('focus'));await settle();
      const glyph=row(0).querySelector('[data-pr-state="'+state+'"]');
      expect(!!glyph?.getAttribute('aria-label'),'missing '+state+' label');
      colors.add(getComputedStyle(glyph!).color);
      expect(!row(2).querySelector('[data-pr-state]'),'unrelated chat marked');
    }
    expect(colors.size===3,'indistinguishable PR states');
  });
  // Spec: MUS-SPEC-09-972A (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-972a)
  await check('minimizing the agent browser keeps the complete live frame and reopens the same tab',async()=>{
    const ui=await import('../src/renderer/computerUse');
    const host=document.createElement('div');document.body.appendChild(host);
    const root=createRoot(host);
    const owner='browser:agent-'+chat.id;
    const send=(title:string)=>{
      const dataUrl='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="480"><text y="470">'+title+'</text></svg>');
      ui.applyComputerEvent({type:'computerFrame',frame:{chatId:chat.id,owner,profileId:'personal',dataUrl,width:200,height:480,url:'https://studio.test/',title,action:title,at:Date.now()}});
      return dataUrl;
    };
    try {
      store.setNavHidden(true,{persist:false});store.setResourcesHidden(true);
      root.render(<div className="app" style={{position:'fixed',inset:0,display:'flex'}}><main className="center"><WorkControls/></main><ResourcePane/></div>);
      send('Review');await atRest();
      const preview=()=>host.querySelector<HTMLButtonElement>('.pip-card.is-front .pip-card-main')!;
      const contained=getComputedStyle(preview().querySelector('img')!).objectFit==='contain';
      preview().click();await atRest();
      const minimize=host.querySelector<HTMLButtonElement>('[aria-label="Minimize to live preview"]');
      expect(!!minimize && contained,'missing minimize action or cropped live frame');
      minimize!.click();await atRest();
      const next=send('Verified');await atRest();
      expect(store.getState().resourcesHidden && preview().querySelector('img')?.getAttribute('src')===next,'preview stopped updating');
      preview().click();await atRest();
      expect(!store.getState().resourcesHidden && store.getState().activeTabId===owner && store.getState().tabs.filter(t=>t.id===owner).length===1,'lost live tab');
    } finally {root.unmount();host.remove();store.closeTab(owner);ui.floatSession();}
  });
  // Spec: MUS-SPEC-09-972B (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-972b)
  await check('the browser follows the reader out of the reply and returns inline on scroll back',async()=>{
    const ui=await import('../src/renderer/computerUse');
    const host=document.createElement('div');document.body.prepend(host);
    const root=createRoot(host);
    const example=Array.from({length:32},(_,i)=>step(i,{kind:'assistant',text:'Check the latest dispatch totals. '.repeat(6)}));
    const observe=async()=>{await settle();await new Promise(resolve=>setTimeout(resolve,220));};
    try {
      store.setResourcesHidden(true);
      root.render(<div className="app" style={{position:'fixed',inset:0,display:'flex'}}><main className="center"><div className="chat"><Timeline chatId={chat.id} items={example} running/></div></main><ResourcePane/></div>);
      ui.applyComputerEvent({type:'computerFrame',frame:{chatId:chat.id,owner:'browser:agent-'+chat.id,profileId:'personal',dataUrl:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"/>'),width:500,height:300,url:'https://studio.test/',title:'Orders',action:'Checking orders',at:Date.now()}});
      await observe();
      const timeline=host.querySelector<HTMLElement>('.timeline')!;
      timeline.scrollTop=timeline.scrollHeight;await observe();
      const inline=()=>host.querySelector('.timeline .inline-session img');
      const floating=()=>host.querySelector('.pip-stack:not(.is-empty) .pip-card.is-front');
      expect(!!inline()&&!floating(),'inline='+!!inline()+' floating='+!!floating()+' scroll='+[timeline.clientHeight,timeline.scrollHeight,timeline.scrollTop]+' bounds='+JSON.stringify(inline()?.getBoundingClientRect())+' state='+ui.computerUi().inlineSession);
      const preview=host.querySelector<HTMLElement>('.inline-session')!;
      expect(rect(preview).width<=420,'preview takes over the reading column');
      const actions=preview.querySelector<HTMLElement>('.inline-session-actions')!;
      if(matchMedia('(hover:hover)').matches&&!preview.matches(':hover'))expect(getComputedStyle(actions).opacity==='0','actions visible at rest');
      actions.querySelector('button')!.focus({preventScroll:true});await atRest();
      expect(getComputedStyle(actions).opacity==='1','keyboard focus did not reveal actions');
      actions.querySelector('button')!.blur();
      timeline.scrollTop=0;await observe();
      expect(!!floating(),'no floating frame while reading earlier messages');
      timeline.scrollTop=timeline.scrollHeight;await observe();
      expect(!!inline()&&!floating(),'session did not return to the reply');
      const surface=host.querySelector<HTMLButtonElement>('.inline-session-frame')!;
      const b=rect(surface);
      const fire=(type:string,x:number,y:number)=>surface.dispatchEvent(new PointerEvent(type,{clientX:x,clientY:y,bubbles:true}));
      fire('pointerdown',b.left+b.width/2,b.top+b.height/2);
      fire('pointermove',365,195);fire('pointerup',365,195);await observe();
      const box=rect(floating()!);
      expect(Math.abs((box.left+box.right)/2-365)<3 && Math.abs((box.top+box.bottom)/2-195)<3,'drag jumped '+JSON.stringify(box)+' center '+JSON.stringify(rect(el('main.center'))));
      ui.floatSession();
    }finally{root.unmount();host.remove();}
  });
  // Spec: MUS-SPEC-09-980A (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-980a)
  await check('a manually dragged preview stays at the release point beyond the chat column',async()=>{
    const ui=await import('../src/renderer/computerUse');
    const host=document.createElement('div');document.body.prepend(host);
    const root=createRoot(host);
    const {InlineSession}=await import('../src/renderer/components/ComputerPip');
    const frame=(title:string)=>ui.applyComputerEvent({type:'computerFrame',frame:{chatId:chat.id,owner:'browser:agent-'+chat.id,profileId:'personal',dataUrl:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"><title>'+title+'</title></svg>'),width:500,height:300,url:'https://studio.test/',title,at:Date.now()}});
    try{
      store.setResourcesHidden(true);frame('Dispatch');
      root.render(<div className="app" style={{position:'fixed',inset:0,display:'flex'}}><main className="center" style={{marginLeft:230}}><InlineSession chatId={chat.id}/><div className="composer"/></main><ResourcePane/></div>);
      await atRest();
      const surface=host.querySelector<HTMLButtonElement>('.inline-session-frame')!, b=rect(surface);
      const move=(type:string,x:number,y:number)=>surface.dispatchEvent(new PointerEvent(type,{clientX:x,clientY:y,bubbles:true}));
      const endY=innerHeight-64;
      move('pointerdown',b.left+b.width/4,b.top+b.height*.75);
      move('pointermove',b.left+b.width/4-10,b.top+b.height*.75);
      const lifted=el('.pip-drag-preview');
      const originalHidden=getComputedStyle(surface).opacity==='0'||getComputedStyle(surface).visibility==='hidden';
      const pickup=rect(lifted);
      move('pointermove',92,endY);
      const moving=rect(lifted);
      move('pointerup',92,endY);
      expect(originalHidden,'two copies of the same frame when lifting');
      if(!reduced())expect(near(pickup.width,b.width,2),'abrupt resize at pickup');
      expect(near(moving.left+moving.width/4,92,2)&&near(moving.top+moving.height*.75,endY,2),'grab point drifted');
      await settle();frame('Verified');await new Promise(resolve=>setTimeout(resolve,850));
      const box=rect(host.querySelector('.pip-card.is-front')!);
      expect(near(box.left+box.width/4,92,2)&&near(box.top+box.height*.75,endY,2),'drop shifted to '+JSON.stringify(box));
    }finally{root.unmount();host.remove();ui.floatSession();}
  });
  // Spec: MUS-SPEC-01-974A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-974a)
  await check('the checkout warning follows the current run and waits for confirmation when the checkout becomes free',async()=>{
    const cleanup=mountGuard();let sent=0;
    const dialog=()=>el('.parallel-run-dialog');
    try{
      changeBlocker(1);
      const result=guard.sendWithCheckoutGuard(chat.id,{hasAttachments:false},async()=>{sent++;return true;});
      await atRest();
      expect(dialog().innerText.includes(chats[1].title),'missing active sibling');
      changeBlocker(-1);await settle();
      expect(dialog().innerText.includes('Send now')&&!dialog().innerText.includes(chats[1].title)&&!sent,'stale run after interruption');
      changeBlocker(2);await settle();
      expect(dialog().innerText.includes(chats[2].title)&&!dialog().innerText.includes('Send now')&&!sent,'new blocker ignored');
      changeBlocker(-1);await settle();
      const send=[...dialog().querySelectorAll('button')].find(button=>button.innerText==='Send now');
      expect(!!send,'missing confirmation');send!.click();
      expect(await result && sent===1,'wrong send count');
    }finally{guard.answerParallelRun('cancel');cleanup();changeBlocker(-1);}
  });
  // Spec: MUS-SPEC-12-1141A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1141a)
  await check('find a long agent name by role without overflowing the delegation sheet',async()=>{
    const old={...reviewAgents[1]},previous=reviewRecord.acceptance;
    reviewAgents[1].name='Alexandra Fernández-Ramachandran';
    reviewAgents[1].title='Independent release and reliability engineering';
    reviewRecord.acceptance='Review site operations and recovery evidence. '.repeat(100);
    const cleanup=await mountTask();
    try{
      el('.ws-delegate').click();await atRest();
      const sheet=el('.task-delegate');
      expect(sheet.scrollWidth<=sheet.clientWidth+1,'sheet overflow');
      expect(el('.delegate-start').getBoundingClientRect().bottom<=innerHeight,'buried start action');
      const button=el('.agent-choice-button');button.click();await atRest();
      const input=el('.agent-choice-search input') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'reliability');
      input.dispatchEvent(new Event('input',{bubbles:true}));await settle();
      const option=el('.agent-choice-menu [role=option]');
      expect(option.innerText.includes('Fernández')&&option.getBoundingClientRect().right<=innerWidth,'hidden name');
      input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await settle();
      expect(button.innerText.includes('Alexandra')&&!reviewWrites.length,'wrong selection or side effect');
      button.click();await settle();
      el('.agent-choice-search input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await settle();
      expect(!!document.querySelector('.task-delegate')&&!document.querySelector('.agent-choice-menu'),'Escape closed the sheet');
    }finally{Object.assign(reviewAgents[1],old);reviewRecord.acceptance=previous;cleanup();}
  });
  // Spec: MUS-SPEC-12-982A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-982a)
  await check('a local task delegation separates draft, assignment and start',async()=>{
    const cleanup=await mountTask();
    try {
      const launch=document.querySelector<HTMLButtonElement>('.ws-delegate');
      expect(!!launch,'task has no delegation review');
      launch!.click();await atRest();
      const sheet=()=>el('[role=dialog].task-delegate');
      const action=(name:string)=>[...sheet().querySelectorAll('button')].find(button=>button.innerText===name)!;
      for(const label of ['Dispatch','Confirm all three batches.','review-model','15 min','Read only','/studio/dispatch'])expect(sheet().innerText.includes(label),'missing '+label);
      el('.agent-choice-button').click();await atRest();
      const reviewer=[...document.querySelectorAll<HTMLElement>('.agent-choice-menu [role=option]')].find(o=>o.innerText.includes('Reviewer'));
      expect(!!reviewer,'missing reviewer');reviewer!.click();await settle();
      expect(!action('Start')||action('Start').disabled,'unassigned owner can start');
      action('Save draft').click();await settle();
      expect(!document.querySelector('.task-delegate')&&!reviewWrites.length,'draft mutated task');
      launch!.click();await atRest();
      expect(el('.agent-choice-button').innerText.includes('Reviewer'),'lost owner draft');
      action('Assign').click();await settle();
      expect(reviewWrites.join()==='assign:reviewer','assignment dispatched work');
      action('Start').click();await settle();
      expect(reviewWrites.join()==='assign:reviewer,start:8'&&!document.querySelector('.task-delegate'),'wrong revision or duplicate start');
    }finally{cleanup();}
  });
  // Spec: MUS-SPEC-12-983A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-983a)
  await check('local agent reports render inside task replies while user examples stay source',async()=>{
    withReports=true;
    const cleanup=await mountTask();
    try {
      const deadline=performance.now()+3000;
      while(!document.querySelector('.ws-message-body [aria-label="Open in tab"]') && performance.now()<deadline)await frame();
      const messages=[...document.querySelectorAll('.ws-message-body')];
      expect(messages.length===2,'expected two task messages, saw '+messages.length);
      expect(!!messages[0].querySelector('pre')&&!messages[0].querySelector('[data-markdown-rich]'),'user example became a report');
      expect(!!messages[1].querySelector('[data-markdown-rich]'),'linked report rendered as source');
      const open=messages[1].querySelector<HTMLButtonElement>('[aria-label="Open in tab"]');
      expect(!!open,'no evidence action');open!.click();await atRest();
      expect(!!el('.ws-evidence .rich-block') && messages[1].isConnected,'missing adjacent evidence');
      el('.ws-evidence [aria-label="Close evidence"]').click();await atRest();
      expect(!document.querySelector('.ws-evidence')&&messages[1].isConnected,'task lost on return');
    }finally{cleanup();withReports=false;}
  });
  // Spec: MUS-SPEC-12-984B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-984b)
  await check('file approvals show the complete path and all decision controls in a narrow task',async()=>{
    const {ApprovalCard}=await import('../src/renderer/components/ApprovalCard');
    const host=document.createElement('div');document.body.appendChild(host);
    host.style.cssText='position:fixed;left:0;top:0;width:320px';
    const root=createRoot(host);
    const path='/workspace/dispatch/worktrees/'+ 'verification-'.repeat(7)+'report/dispatch-summary.md';
    try{
      root.render(<ApprovalCard item={{id:'review',chatId:chat.id,kind:'approval',status:'pending',text:'Approve output',createdAt:chat.updatedAt,data:{kind:'fileChange',diff:[{path,kind:'add'}]}}}/>);
      await atRest();
      const file=host.querySelector<HTMLElement>('.approval-diff-path')!;
      expect(file.textContent?.includes(path)&&file.scrollWidth<=file.clientWidth+1,'path is clipped');
      const choices=[...host.querySelectorAll('.approval-actions button')];
      expect(choices.length===3&&choices.every(choice=>inside(rect(choice),rect(host))),'inaccessible approval choice');
    }finally{root.unmount();host.remove();}
  });
  (globalThis as any).testResult = {ok:failures.length === 0 && faults.length === 0 && passed.length === 24, passed:passed.length, failures, faults, motion:reduced() ? (html.dataset.motion === 'reduce' ? 'app' : 'system') : 'normal', theme:html.dataset.theme};
}
const rect = (node:Element) => node.getBoundingClientRect();
run().catch(error => { (globalThis as any).testResult = {ok:false, failures, faults, error:String(error?.stack ?? error)}; });
