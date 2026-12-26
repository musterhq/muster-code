/** An idle app shows when the machine has lost its network or the runtime cannot be reached, and clears it when the connection returns. */
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {check} from './dom-check.ts';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,Event:window.Event,
  requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout});
const React=await import('react');
const {createRoot}=await import('react-dom/client');
const {NetworkBanner}=await import('../src/renderer/components/NetworkBanner');
const health=await import('../src/renderer/connectionHealth');
const banner=()=>document.querySelector<HTMLElement>('.network-banner');
const root=createRoot(document.getElementById('root')!);
// Spec: MUS-SPEC-16-1245A (docs/spec/clauses/16-notifications-and-attention.md#mus-spec-16-1245a)
await check('an idle app says it is offline when the network is lost and clears the line when it returns', async () => {
  root.render(<NetworkBanner/>);
  await delay(30);
  assert.equal(banner(),null,'nothing while connected');
  window.dispatchEvent(new window.Event('offline'));
  await delay(30);
  assert.ok(banner(),'the banner appears');
  assert.equal(banner()!.getAttribute('role'),'status');
  assert.match(banner()!.textContent??'',/offline/i);
  assert.match(banner()!.textContent??'',/local work continues/i);
  window.dispatchEvent(new window.Event('online'));
  await delay(30);
  assert.equal(banner(),null,'it clears itself');
});
// Spec: MUS-SPEC-16-1245B (docs/spec/clauses/16-notifications-and-attention.md#mus-spec-16-1245b)
await check('an unreachable runtime is said plainly, apart from the network', async () => {
  health.markTransportOffline('IPC channel closed');
  await delay(30);
  assert.ok(banner(),'shown');
  assert.match(banner()!.textContent??'',/runtime/i);
  assert.equal(banner()!.getAttribute('data-kind'),'runtime');
  health.recordTransport({ok:true});
  await delay(30);
  assert.equal(banner(),null);
});
console.log('network-banner-dom ok');
process.exit(0);
