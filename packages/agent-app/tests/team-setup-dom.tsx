// #1077 (DOM): hosted setup checklist and role-aware model and personal-agent controls.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
(globalThis as any).require=require;
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
window.getSelection=()=>({anchorNode:null,anchorOffset:0,focusNode:null,focusOffset:0,rangeCount:0});
window.HTMLElement.prototype.getBoundingClientRect=()=>({height:200,width:600,top:0,left:0,right:600,bottom:200,x:0,y:0});
window.HTMLElement.prototype.getClientRects=function(){return [this.getBoundingClientRect()];};
window.HTMLTextAreaElement.prototype.setSelectionRange=function(start:number,end:number){this.selectionStart=start;this.selectionEnd=end;};
const style={minHeight:'26px',maxHeight:'200px',borderTopWidth:'0px',borderBottomWidth:'0px',lineHeight:'20px',paddingTop:'3px',paddingBottom:'3px',getPropertyValue:()=>'',display:'block',visibility:'visible',position:'static',overflow:'visible',animationName:'none',transitionDuration:'0s',transitionDelay:'0s',transitionProperty:'none',animationDuration:'0s',direction:'ltr',overflowX:'visible',overflowY:'visible',paddingLeft:'0px',paddingRight:'0px'};
window.getComputedStyle=()=>style;window.innerWidth=1200;window.innerHeight=800;
const memory=new Map<string,string>();
const localStorage={getItem:(key:string)=>memory.has(key)?memory.get(key)!:null,setItem:(key:string,value:string)=>{memory.set(key,String(value));},removeItem:(key:string)=>{memory.delete(key);}};
Object.assign(window,{localStorage});
Object.assign(globalThis,{window,document:window.document,Node:window.Node,HTMLElement:window.HTMLElement,HTMLButtonElement:window.HTMLButtonElement,Element:window.Element,ShadowRoot:window.ShadowRoot,MutationObserver:window.MutationObserver,ResizeObserver:class{observe(){}disconnect(){}},localStorage,CustomEvent:window.CustomEvent,Event:window.Event,requestAnimationFrame:(callback:any)=>setTimeout(callback,0),cancelAnimationFrame:clearTimeout,getComputedStyle:()=>style});

let actor='u1',reads=0,denySet=false,failProjects=false,projectCalls=0,gate:Promise<void>|null=null;
const listeners=new Set<(e:any)=>void>(),emit=(e:any)=>listeners.forEach(l=>l(e));
let role:'admin'|'member'='admin',policy:any|undefined={personalAgents:false,showModelControls:false,canManage:true},projects:any[]=[{id:'p1',name:'Finance',role:'owner',canManage:true,members:[{userId:'u1',username:'ana',displayName:'Ana',role:'owner',status:'active'},{userId:'u2',username:'raj',displayName:'Raj',role:'editor',status:'active'}],invites:[]}];
const writes:any[]=[],local:string[]=[];
const chat:any={id:'chat',title:'New',folderId:'folder',draft:'',pinned:false,archived:false,status:'completed',updatedAt:'',mode:'agent',permissionMode:'workspace',providerId:'terra',model:'terra-1'};
(window as any).muster={host:'web',subscribe:(l:any)=>{listeners.add(l);return()=>listeners.delete(l);},async invoke(command:string,input:any){
  local.push(command);
  if(command==='app.snapshot')return {chats:[chat],folders:[{id:'folder',name:'Workspace',path:'/workspace'}],projects:[],version:1,activeChatId:'chat'};
  if(command==='providers.list')return [{id:'terra',name:'Terra',available:true,models:[{id:'terra-1',name:'Terra One'}]}];
  if(command==='chat.defaults')return {providerId:'terra',model:'terra-1',source:'builtin'};
  if(command==='chat.create')return {...chat,id:'new'};
  if(command==='chat.send')return {runId:'run'};
  if(command==='chat.timeline')return {items:[],revision:1};
  if(['attachments.list','providers.usage','files.list','plugins.list','mcp.servers.list','terminal.list'].includes(command))return [];
  if(command==='settings.get')return {values:{}};
  return undefined;
}};
(window as any).musterServer={ready:Promise.resolve(),info:()=>({user:{id:actor,username:'ana',displayName:'Ana',role,status:'active'},server:{version:'1',name:'Acme'}}),
  async invoke(command:string,input:any){
    if(command==='server.me')return {...(window as any).musterServer.info(),via:'session'};
    if(command==='server.mcp.status')return {enabled:false,canManage:role==='admin'};
    if(command==='server.teamPolicy.get'){reads++;if(gate)await gate;if(!policy)throw new Error('Unknown command');return {...policy};}
    if(command==='server.teamPolicy.set'){if(denySet)throw new Error('Forbidden');writes.push(input);policy={...policy,...input};return policy;}
    if(command==='server.projects.mine'){projectCalls++;if(failProjects)throw new Error('Offline');return projects;}
    if(command==='server.memory.get')return {engine:'local',locked:false,account:null,effective:'local'};
    if(command==='server.users.list')return [{id:'u1',username:'ana',displayName:'Ana',role:'admin',status:'active',activeSessions:1,projects:[]},{id:'u2',username:'raj',displayName:'Raj',role:'member',status:'active',activeSessions:0,projects:[]}];
    if(command==='server.access.list')return {projects:[],access:[]};
    if(command==='server.cost')return null;
    return [];
  },signOut:async()=>{}};
const {createRoot}=await import('react-dom/client');
const store=await import('../src/renderer/store');
const {ServerSettings}=await import('../src/renderer/components/settings/ServerSettings');
const {NewChatScreen}=await import('../src/renderer/components/NewChatScreen');
const {openNewChat,setNewChatText}=await import('../src/renderer/newChatDraft');
const errors:unknown[]=[],root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
await store.boot();
const q=(selector:string)=>document.querySelector(selector) as HTMLElement|null;
const until=async(ready:()=>unknown,why:string)=>{for(let i=0;i<150&&!ready();i++)await delay(20);assert.ok(ready(),why);};
const step=(id:string)=>q(`[data-setup-step="${id}"]`);

// Spec: MUS-SPEC-13-1077A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1077a)
await check('admins review setup and change optional team controls',async()=>{
  root.render(<ServerSettings/>);
  await until(()=>step('memory')?.getAttribute('data-state')==='done','the checklist loads');
  assert.deepEqual(['teams','provider','access','memory'].map(id=>step(id)?.getAttribute('data-state')),['done','done','done','done'],'steps come from real teams, provider, access and memory');
  const personal=q('[aria-label="Personal agents"]')!,models=q('[aria-label="Show model controls to employees"]')!;
  assert.equal(personal.getAttribute('aria-checked'),'false');
  personal.click();await delay(60);
  assert.deepEqual(writes,[{personalAgents:true,showModelControls:false}],'one write, both flags');
  assert.equal(q('[aria-label="Personal agents"]')!.getAttribute('aria-checked'),'true');
  models.click();await delay(60);
  assert.deepEqual(writes[1],{personalAgents:true,showModelControls:true});
  assert.doesNotMatch(document.body.textContent!.replaceAll('MUSTER_WORKER_TOKEN',''),/sk-[a-z0-9]|apiKey|mst_[A-Za-z0-9_-]{8,}/i);// the page names API tokens now (an admin section) but never shows a token value or provider key
  projects=[];policy=undefined;root.unmount();
  const next=createRoot(document.getElementById('root')!);next.render(<ServerSettings/>);
  await until(()=>step('teams')?.getAttribute('data-state')==='todo','an empty team is a to-do');
  await until(()=>q('[aria-label="Personal agents"]')?.hasAttribute('disabled'),'a missing policy disables editing');
  assert.equal(writes.length,2);
  next.unmount();
});

// Spec: MUS-SPEC-13-1077B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1077b)
await check('members send with the default when policy is unavailable',async()=>{
  role='member';policy=undefined;local.length=0;
  const host=document.createElement('div');document.body.appendChild(host);
  const view=createRoot(host);
  view.render(<NewChatScreen/>);openNewChat();
  await until(()=>q('textarea'),'composer renders');
  await delay(100);
  assert.ok(!q('.composer-model-button'),'no model picker for employees');
  setNewChatText('Draft the weekly note');await delay(60);
  (q('.composer-send')||q('[data-testid="composer-primary"]'))!.click();await delay(150);
  assert.ok(local.includes('chat.send'),'the message was sent');
  assert.ok(!local.includes('chat.selectProvider'),'with the existing default model');
  view.unmount();
  assert.deepEqual(errors,[]);
});

// Spec: MUS-SPEC-13-1077C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1077c)
await check('policy follows server events, focus and the signed-in person without polling',async()=>{
  role='member';actor='u2';policy={personalAgents:false,showModelControls:false,canManage:false};reads=0;
  const host=document.createElement('div');document.body.appendChild(host);
  const view=createRoot(host);
  view.render(<NewChatScreen/>);openNewChat();
  await until(()=>q('textarea')&&reads>0,'composer and one policy read');
  await delay(80);
  assert.equal(reads,1,'one read, no polling');
  assert.ok(!q('.composer-model-button'));
  policy={personalAgents:false,showModelControls:true,canManage:false};
  let release!:()=>void;gate=new Promise<void>(r=>{release=r;});
  const before=reads;
  emit({type:'snapshot',snapshot:{chats:[],folders:[],projects:[],version:2}});
  await delay(20);
  assert.equal(reads,before,'ordinary snapshots must not cause policy requests');
  window.dispatchEvent(new window.Event('muster:team-access'));
  window.dispatchEvent(new window.Event('muster:team-access'));
  window.dispatchEvent(new window.Event('focus'));await delay(30);
  assert.equal(reads,before+1,'refreshes while one read runs collapse');
  release();gate=null;
  await until(()=>q('.composer-model-button'),'the picker appears when an admin turns controls on');
  assert.equal(reads,before+2,'exactly one follow-up read');
  policy={personalAgents:false,showModelControls:false,canManage:false};
  window.dispatchEvent(new window.Event('muster:team-access'));
  await until(()=>!q('.composer-model-button'),'and disappears when they turn it off');
  // another person on the same page: the first person's policy is not shown while the new read runs
  policy={personalAgents:false,showModelControls:true,canManage:false};
  actor='u3';
  gate=new Promise<void>(r=>{release=r;});
  window.dispatchEvent(new window.Event('muster:team-access'));await delay(30);
  assert.ok(!q('.composer-model-button'),'unknown until the new person policy arrives');
  release();gate=null;
  await until(()=>q('.composer-model-button'),'the new person gets their own policy');
  view.unmount();
});

// Spec: MUS-SPEC-13-1077D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1077d)
await check('setup shows unavailable projects with Retry, explains disabled switches and survives a denied save',async()=>{
  role='admin';actor='u1';policy={personalAgents:false,showModelControls:false,canManage:true};failProjects=true;projectCalls=0;projects=[{id:'p1',name:'Finance',role:'owner',canManage:true,members:[{userId:'u1',username:'ana',displayName:'Ana',role:'owner',status:'active'},{userId:'u2',username:'raj',displayName:'Raj',role:'editor',status:'active'}],invites:[]}];
  const host=document.createElement('div');document.body.appendChild(host);
  const view=createRoot(host);
  view.render(<ServerSettings/>);
  await until(()=>step('teams')?.getAttribute('data-state')==='unavailable','unavailable, not empty');
  const names=Array.from(step('teams')!.querySelectorAll('button')).map(b=>b.textContent);
  assert.deepEqual(names,['Retry'],'no Create while the list is unknown');
  assert.equal(step('access')!.getAttribute('data-state'),'unavailable');
  failProjects=false;step('teams')!.querySelector('button')!.click();
  await until(()=>step('teams')?.getAttribute('data-state')==='done','retry recovers');
  denySet=true;
  q('[aria-label="Personal agents"]')!.click();
  await until(()=>document.querySelector('[role="alert"]'),'a denied save is reported');
  assert.equal(q('[aria-label="Personal agents"]')!.getAttribute('aria-checked'),'false','the switch keeps the server value');
  assert.doesNotMatch(document.querySelector('[role="alert"]')!.textContent!,/Forbidden/,'no raw server text');
  denySet=false;
  policy={personalAgents:true,showModelControls:false,canManage:false};
  window.dispatchEvent(new window.Event('muster:team-access'));
  await until(()=>q('[aria-label="Personal agents"]')?.hasAttribute('disabled'),'rights lost mid-session disable the switches');
  await until(()=>Array.from(document.querySelectorAll('[role="status"]')).some(n=>n.textContent?.includes('Only team managers')),'with a stated reason')// other sections of the page may carry their own status regions
  assert.equal(q('[aria-label="Personal agents"]')!.getAttribute('aria-describedby')!.split(' ').every(id=>document.getElementById(id)),true,'described by existing nodes');
  view.unmount();
  assert.deepEqual(errors,[]);
});

// Spec: MUS-SPEC-13-1077E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1077e)
await check('project leads can narrow access without seeing prohibited options',async()=>{
  const {ProjectPeopleView}=await import('../src/renderer/components/settings/ServerWork');
  const host=document.createElement('div');document.body.appendChild(host);
  const view=createRoot(host);
  const members=[
    {userId:'a',username:'alex',displayName:'Alex',role:'owner',allowedRoles:[],canRemove:false},
    {userId:'b',username:'bo',displayName:'Bo',role:'editor',allowedRoles:['viewer'],canRemove:true}
  ];
  const list={value:[{id:'p',name:'Ops',canManage:true,permissions:{invite:false},members,invites:[]}]};
  view.render(<ProjectPeopleView server={(window as any).musterServer} me={{id:'lead',role:'member'} as any} list={list as any}/>);
  await until(()=>host.querySelector('select'),'role controls');
  assert.ok(!host.textContent?.includes('Invite to this project'));
  assert.equal(host.querySelectorAll('select').length,1);
  assert.deepEqual(Array.from(host.querySelectorAll('option')).map(el=>el.textContent),['editor','viewer']);
  assert.equal(host.querySelectorAll('button').length,1);
  view.unmount();
});
let enabled=true,connected=false,definitions:any[]=[],redirect='',blocked=false;
const calls:any[]=[],bridge=(window as any).musterServer,invoke=bridge.invoke;
window.location={search:'',pathname:'/',assign:(url:string)=>{redirect=url;}};
window.history={replaceState:()=>{window.location.search='';}};
bridge.invoke=async(command:string,input:any)=>{
  if(command==='server.me')return {...bridge.info(),via:'session'};
  if(!command.startsWith('server.mcp.'))return invoke(command,input);
  calls.push([command,input]);
  switch(command.slice('server.mcp.'.length)){
    case 'status':return {enabled,canManage:role==='admin'};
    case 'definitions':return definitions;
    case 'define':definitions=[input];return input;
    case 'remove':definitions=[];return {ok:true};
    case 'enable':enabled=input.enabled;return {enabled};
    case 'connections':if(blocked)throw Error('private.invalid');return [{id:'docs',name:'Docs',connected,issuer:'private.invalid'}];
    case 'connect':return {url:'https://private.invalid/login'};
    case 'disconnect':connected=false;return {ok:true};
    default:throw Error(command);
  }
};
const apps=()=>q('[aria-label="Connected apps"]');
const button=(label:string)=>Array.from(apps()?.querySelectorAll('button')??[]).find(b=>b.textContent?.trim()===label);
async function press(label:string){
  await until(()=>button(label)&&!button(label)?.disabled,label);
  button(label)!.click();await delay(30);
}
function mountApps(){
  const host=document.createElement('div');document.body.appendChild(host);
  const view=createRoot(host);view.render(<ServerSettings/>);return view;
}
// Spec: MUS-SPEC-13-1082J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1082j)
await check('connected apps settings keeps workspace scope and provider details private',async()=>{
  role='member';projects=[{id:'p',name:'Work',role:'editor',members:[]},{id:'r',name:'Read only',role:'viewer',members:[]}];
  let view=mountApps();
  await until(()=>apps()?.querySelector('select'),'Connected apps workspace');
  assert.doesNotMatch(apps()!.innerHTML,/Read only|private.invalid/);
  const select=apps()!.querySelector('select')!;
  Object.defineProperty(select,'value',{value:'p',configurable:true});
  select.dispatchEvent(new window.Event('change',{bubbles:true}));
  await press('Connect');
  assert.equal(redirect,'https://private.invalid/login');
  assert.deepEqual(calls.at(-1),['server.mcp.connect',{workspace:'p',connection:'docs'}]);
  assert.ok(!calls.some(([c])=>c.endsWith('definitions')));
  view.unmount();window.location.search='?mcp=error&code=private.invalid';view=mountApps();
  await until(()=>apps()?.querySelector('[role="alert"]'),'failed callback');
  assert.doesNotMatch(apps()!.innerHTML,/private.invalid/);
  view.unmount();connected=true;window.location.search='?mcp=connected&workspace=p';view=mountApps();
  await press('Disconnect');assert.ok(connected);await press('Confirm disconnect');assert.ok(!connected);
  blocked=true;window.dispatchEvent(new window.Event('focus'));await delay(60);
  assert.doesNotMatch(apps()?.innerHTML??'',/Docs|private.invalid/);
  blocked=false;view.unmount();
  window.location.search='?mcp=connected&workspace=p';
  redirect='';
  const normal=bridge.invoke;
  let finish:((result:unknown)=>void)|undefined;
  bridge.invoke=(command:string,input:any)=>command==='server.mcp.connect'
    ?new Promise(resolve=>{finish=resolve;}):normal(command,input);
  view=mountApps();
  await press('Connect');
  assert.ok(finish);
  actor='different';projects=[];
  window.dispatchEvent(new window.Event('muster:team-access'));
  finish({url:'https://private.invalid/login'});
  await delay(60);
  assert.equal(redirect,'');
  assert.doesNotMatch(apps()?.innerHTML??'',/Docs|private.invalid/);
  view.unmount();bridge.invoke=normal;actor='u1';
});
// Spec: MUS-SPEC-13-1082K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1082k)
await check('admins scope connected apps and confirm grant loss',async()=>{
  role='admin';projects=[{id:'p',name:'Work',role:'owner',members:[]}];
  enabled=false;policy={canManage:true};const view=mountApps();
  await press('Enable');await press('Add app');
  const fields=apps()!.querySelectorAll('input');
  for(const [i,value] of ['Docs','http://docs.invalid/mcp','https://auth.invalid'].entries())fields[i].value=value;
  const submit=()=>apps()!.querySelector('form')!.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  submit();await delay(20);assert.equal(definitions.length,0);
  fields[1].value='https://docs.invalid/mcp';
  submit();await delay(20);assert.equal(definitions.length,0);
  fields[3].checked=true;
  window.dispatchEvent(new window.Event('focus'));await delay(50);
  assert.equal(apps()?.querySelector('input')?.value,'Docs','copying the URL in another window preserves the form');
  submit();
  await until(()=>definitions.length,'scoped definition');
  assert.deepEqual(definitions[0].workspaces,['p']);assert.equal(definitions[0].issuer,'https://auth.invalid');
  await press('Remove');assert.equal(definitions.length,1);await press('Confirm removal');assert.equal(definitions.length,0);
  await press('Disable for everyone');assert.ok(enabled);await press('Confirm disable');assert.ok(!enabled);
  view.unmount();
});
process.exit(0);
