/** The first-run checklist's "New ticket" and "Add someone" open their form once the project's page is on screen, without a timer:
 *  a request made before the page mounts is taken at mount, one made while it is up is taken on the event, and another project's
 *  request is left alone. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Event:window.Event,localStorage:{getItem(){return null},setItem(){}},requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout});
(window.HTMLElement.prototype as any).attachEvent=function(){};(window.HTMLElement.prototype as any).detachEvent=function(){};
const member={id:'local',projectId:'p',name:'You',kind:'person',role:'owner',maxPermission:null,folderIds:null,secrets:[],revokedAt:null,local:true,createdAt:'',updatedAt:''};
(window as any).muster={subscribe(){return()=>{};},async invoke(command:string){
  if(command==='project.members.list')return {members:[member],access:{local:{memberIds:['local'],active:true,canEdit:true,canDispatch:true,canAdmin:true,permissionMode:'workspace',folderIds:['f1'],secrets:[],reason:null}},policy:{permissionMode:'workspace',folderIds:['f1']}};
  throw new Error(`unexpected ${command}`);
}};
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const {ProjectMembersSection}=await import('../src/renderer/components/ProjectMembers');
const {requestProjectAction,peekProjectAction,takeProjectAction}=await import('../src/renderer/projectActionIntent');
const root=createRoot(document.getElementById('root')!);
const project={id:'p',name:'Target',goal:'',folderIds:['f1'],primaryFolderId:'f1',archived:false,archivedAt:null} as any;
const folders=[{id:'f1',name:'app',path:'/tmp/app'}] as any;
const form=()=>document.querySelector('form[aria-label="Add member"]');

// Spec: MUS-SPEC-13-1420C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1420c)
await check("the checklist buttons Add someone and New ticket open their form when the project page is on screen, with no timer",async()=>{
  // Asked before the page exists: opening the project is all that happens now; the list takes the request when it mounts.
  let opened=0;
  requestProjectAction('p','add-member',()=>{opened++;});
  assert.equal(opened,1,'the project is opened at once');
  assert.equal(peekProjectAction('p'),'add-member','the request waits for the page');
  root.render(<ProjectMembersSection project={project} folders={folders}/>);await delay(80);
  assert.ok(form(),'the Add form is open as soon as the members list is drawn');
  assert.equal(peekProjectAction('p'),null,'the request is used once');

  // Asked while the page is already up: the event opens it, no remount needed.
  root.render(<div/>);await delay(30);
  root.render(<ProjectMembersSection project={project} folders={folders}/>);await delay(80);
  assert.equal(form(),null,'a fresh list with no request opens no form');
  requestProjectAction('p','add-member',()=>{});await delay(30);
  assert.ok(form(),'a request made while the list is on screen opens the form');

  // Another project's request, or another action, is not taken by this page.
  requestProjectAction('q','add-member',()=>{});
  assert.equal(takeProjectAction('p','add-member'),false);assert.equal(peekProjectAction('p'),null);
  assert.equal(takeProjectAction('q','new-task'),false,'a different action is not taken');
  assert.equal(takeProjectAction('q','add-member'),true);assert.equal(takeProjectAction('q','add-member'),false,'once only');

  // The checklist no longer waits on a fixed delay for either form.
  const {readFileSync}=require('node:fs');
  const source=readFileSync(require('node:path').join(process.cwd(),'src/renderer/components/WelcomeChecklist.tsx'),'utf8');
  assert.doesNotMatch(source,/setTimeout\(openNewTask/,'"New ticket" is not timed');
  assert.match(source,/requestProjectAction\(model\.projectId, 'new-task'/);
  assert.match(source,/requestProjectAction\(model\.projectId, 'add-member'/);
});
root.unmount();
process.exit(0);
