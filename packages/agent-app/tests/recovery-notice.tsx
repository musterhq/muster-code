/** Run with npm run test:renderer (suite recovery-notice); the store is imported after the DOM and bridge exist. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {check} from './dom-check.ts';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url),{parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Node:window.Node,MutationObserver:window.MutationObserver,requestAnimationFrame:(fn:any)=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout,localStorage:{getItem:()=>null,setItem(){}}});
Object.assign(window,{setTimeout,clearTimeout});
window.MouseEvent=class extends window.Event {};
const invoked:{command:string;input:any}[]=[];
let release:(()=>void)|undefined,fail=false;
(window as any).muster={subscribe(){return()=>{};},async invoke(command:string,input:any){invoked.push({command,input});if(command==='chat.send'){if(fail)throw new Error('503 Chat admission capacity is temporarily unavailable.');await new Promise<void>(resolve=>{release=resolve;});return {runId:'run-1'};}return {};}};
const React=await import('react'),{createRoot}=await import('react-dom/client');
const {RecoveryNotice}=await import('../src/renderer/components/RecoveryNotice');
const errors:unknown[]=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const base={id:'chat-1',title:'Chat',pinned:false,archived:false,draft:'Run the suite again',status:'failed' as const,updatedAt:'',model:'claude/claude-fable-5',mode:'agent' as const,error:'Provider admission is temporarily unavailable.'};
const rejected={...base,recovery:{kind:'admission-rejected' as const,retryable:true,reason:'Provider admission is temporarily unavailable. No turn was dispatched; retry manually later.'}};
const button=()=>document.querySelector('.chat-error-banner button') as HTMLButtonElement|null;
const text=()=>document.querySelector('.chat-error-banner')?.textContent??'';

root.render(<RecoveryNotice chat={rejected}/>);await delay(20);
assert.ok(text().includes('Provider admission is temporarily unavailable'),'reason text is shown');
assert.ok(text().includes('Your draft is retained.'));assert.ok(!/dispatched|admission/i.test(document.querySelector('.chat-error-banner p')?.textContent??''),'the banner adds no runtime jargon');
assert.equal(button()?.textContent,'Retry now');assert.equal(button()?.hasAttribute('disabled'),false);
button()!.click();await delay(30);
assert.equal(button()?.textContent,'Retrying…','busy label while the send is in flight');
assert.equal(button()?.hasAttribute('disabled'),true);assert.equal(button()?.getAttribute('aria-busy'),'true');
const send=invoked.find(call=>call.command==='chat.send');
assert.ok(send,'retry sends through the store');assert.equal(send!.input.id,'chat-1');assert.equal(send!.input.text,'Run the suite again');
assert.ok(typeof send!.input.requestId==='string'&&send!.input.requestId.length>0,'sends carry a request id for host dedupe');
button()!.click();await delay(10);assert.equal(invoked.filter(call=>call.command==='chat.send').length,1,'a busy retry cannot double-send');
release!();await delay(30);
// A sent draft is consumed by the store, so there is nothing left to retry.
assert.equal(button()?.textContent,'Retry now');assert.equal(button()?.hasAttribute('disabled'),true);
assert.ok(!text().includes('was not sent'));assert.ok(text().includes('Write a message to retry'));
const {setComposerDraft}=await import('../src/renderer/store');
setComposerDraft('chat-1','Run the suite again');await delay(20);
assert.equal(button()?.hasAttribute('disabled'),false);

// A rejected send surfaces the failure inline and keeps the draft.
fail=true;button()!.click();await delay(30);
assert.ok(text().includes('was not sent'),'failed retry is reported in the banner');assert.equal(button()?.hasAttribute('disabled'),false);
fail=false;

// Retry sends the composer's live draft, not the stale persisted chat.draft.
setComposerDraft('chat-1','Run only the failing test');await delay(20);
const before=invoked.filter(call=>call.command==='chat.send').length;
button()!.click();await delay(30);
const sends=invoked.filter(call=>call.command==='chat.send');
assert.equal(sends.length,before+1);assert.equal(sends.at(-1)!.input.text,'Run only the failing test','live composer text is retried');
release!();await delay(30);
setComposerDraft('chat-1','Run the suite again');await delay(20);

// Running or stopping chats and empty drafts cannot retry.
root.render(<RecoveryNotice chat={{...rejected,status:'running'}}/>);await delay(20);
assert.equal(button()?.hasAttribute('disabled'),true);
setComposerDraft('chat-1','   ');root.render(<RecoveryNotice chat={{...rejected,draft:'   '}}/>);await delay(20);
assert.equal(button()?.hasAttribute('disabled'),true);assert.ok(text().includes('Write a message to retry'));

// Non-retryable admission or uncertain attempts never offer Retry.
root.render(<RecoveryNotice chat={{...rejected,recovery:{...rejected.recovery,retryable:false}}}/>);await delay(20);
assert.ok(!button(),'a non-retryable rejection shows the reason only');assert.ok(text().includes('temporarily unavailable'));
root.render(<RecoveryNotice chat={{...base,recovery:{kind:'recovery-needed',retryable:false,reason:'The provider may have accepted this turn.'}}}/>);await delay(20);
assert.equal(button()?.textContent,'Check provider status');assert.equal(document.querySelectorAll('.chat-error-banner button').length,2);
// #381: an unresolvable check never traps the user; the override is always offered and goes through the runtime.
const proceed=document.querySelector<HTMLButtonElement>('[data-testid="recovery-continue-anyway"]');
assert.equal(proceed?.textContent,'Continue anyway');proceed!.click();await delay(20);
assert.ok(invoked.some(call=>call.command==='chat.continueAnyway'&&call.input.id==='chat-1'),'Continue anyway invokes the runtime override');
root.render(<RecoveryNotice chat={{...base,error:undefined}}/>);await delay(20);
assert.ok(!document.querySelector('.chat-error-banner'),'nothing to recover renders nothing');
// PER-08 (F42/F43): a user Stop is neutral: no red failure, no button to resolve before sending again.
root.render(<RecoveryNotice chat={{...base,status:'interrupted',error:'Stopped.',recovery:{kind:'cancelled',retryable:false,reason:'Stopped.'}}}/>);await delay(20);
assert.equal(document.querySelector('.chat-error-banner')?.className,'chat-error-banner is-interrupted');
assert.equal(document.querySelector('.chat-error-banner')?.getAttribute('data-recovery'),'cancelled');
assert.equal(text(),'Stopped.');assert.ok(!button(),'Stop never asks the user to check provider status');
// #207: rejected credentials are never retried; the banner links straight to Accounts & providers.
const authReason='Hybrowlabs rejected the request (401). Your API key or sign-in for this provider is missing or expired. Open Accounts & providers to fix it.';
root.render(<RecoveryNotice chat={{...base,error:authReason,recovery:{kind:'failed',retryable:false,reason:authReason,auth:{providerId:'custom_hybrow',status:401}}}}/>);await delay(20);
assert.ok(text().includes('Hybrowlabs rejected the request (401)'));
assert.equal(document.querySelectorAll('.chat-error-banner button').length,1,'no Retry for rejected credentials');
assert.equal(button()?.textContent,'Open Accounts & providers');
button()!.click();await delay(20);
const {getState}=await import('../src/renderer/store');
assert.equal(getState().screen,'settings');assert.equal(getState().settingsSection,'providers');
// A closed network transport offers manual Retry even after the draft was consumed.
// Spec: MUS-SPEC-02-608D (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-608d)
await check('a failed network turn offers Retry, which re-runs the turn and never sends the draft in its place',async()=>{
  setComposerDraft('chat-1','');
  let networkRetries=0,finishRetry!:()=>void;
  root.render(<RecoveryNotice chat={{...base,draft:'',error:'The HTTPS proxy failed.',recovery:{kind:'failed',retryable:true,reason:'The HTTPS proxy failed.'}}} onRetry={async()=>{networkRetries++;await new Promise<void>(resolve=>{finishRetry=resolve;});}}/>);await delay(20);
  assert.ok(text().includes('HTTPS proxy'));
  assert.equal(button()?.textContent,'Retry');assert.equal(button()?.hasAttribute('disabled'),false);
  button()!.click();await delay(20);
  assert.equal(networkRetries,1);assert.equal(button()?.textContent,'Retrying…');assert.equal(button()?.hasAttribute('disabled'),true);
  finishRetry();await delay(20);
  assert.equal(button()?.textContent,'Retry');
  // Retry re-runs the failed turn: a follow-up the user is typing is never sent in its place.
  setComposerDraft('chat-1','A follow-up I am still writing');await delay(20);
  const sendsBefore=invoked.filter(call=>call.command==='chat.send').length;
  button()!.click();await delay(20);
  assert.equal(networkRetries,2,'Retry uses the turn retry');assert.equal(invoked.filter(call=>call.command==='chat.send').length,sendsBefore,'the draft is not sent');
  finishRetry();await delay(20);
  setComposerDraft('chat-1','');
});
// #1324: a model the key cannot use says so plainly and opens the model picker instead of asking to sign in.
// Spec: MUS-SPEC-03-1324D (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1324d)
await check('a model-access failure offers the model picker, never Sign in or Retry',async()=>{
  const {MODEL_ACCESS_ACTION,MODEL_ACCESS_MESSAGE}=await import('../src/shared/model-access');
  const {OPEN_MODEL_PICKER_EVENT}=await import('../src/renderer/composerContext');
  const reason=`${MODEL_ACCESS_MESSAGE} Provider response: Router returned HTTP 403: model not allowed`;
  const opened:unknown[]=[];
  const listener=(event:Event)=>{opened.push((event as CustomEvent).detail);event.preventDefault();};
  window.addEventListener(OPEN_MODEL_PICKER_EVENT,listener);
  root.render(<RecoveryNotice chat={{...base,error:reason,recovery:{kind:'failed',retryable:false,reason,modelAccess:{providerId:'router',model:'gpt-5.6-terra'}}}}/>);await delay(20);
  assert.equal(document.querySelector('.recovery-heading')?.textContent,MODEL_ACCESS_MESSAGE);
  assert.ok(!/sign in/i.test(text()),'never asks to sign in');
  assert.equal(document.querySelectorAll('.chat-error-banner button').length,1,'no Retry and no Accounts & providers');
  assert.equal(button()?.textContent,MODEL_ACCESS_ACTION);assert.equal(button()?.dataset.testid,'recovery-pick-model');
  button()!.click();await delay(10);
  assert.deepEqual(opened,[{chatId:'chat-1'}],'the chat’s composer is asked to open its model picker');
  assert.equal(document.querySelector('[data-error-detail]')?.textContent,'Provider response: Router returned HTTP 403: model not allowed','only the provider’s words are under Details');
  window.removeEventListener(OPEN_MODEL_PICKER_EVENT,listener);
});
root.unmount();assert.deepEqual(errors,[]);
console.log('PASS: admission-rejected Retry now sends the retained draft with busy/disabled states; recovery-needed keeps the reconcile button');
