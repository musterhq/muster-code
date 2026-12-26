// Settings › Server › Tool rules: Replay before rollout (13-1440E). linkedom DOM, a stubbed server bridge; no network, no Electron.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';

const {parseHTML} = createRequire(import.meta.url)('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
(window.document as any).oninput = null;
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  CustomEvent: window.CustomEvent, Event: window.Event, localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout});
Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {platform: 'MacIntel', userAgent: 'linkedom'}});
const React = await import('react');
const {createRoot} = await import('react-dom/client');
const {act} = await import('react');
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const settle = async (ms = 60) => { await act(async () => { await delay(ms); }); };
const click = async (el: Element | null | undefined) => { assert.ok(el, 'click target'); await act(async () => { (el as HTMLElement).click(); await delay(30); }); };
const byText = (root: Element | Document, selector: string, t: string) => [...root.querySelectorAll(selector)].find(e => text(e).includes(t));
const typeInto = async (el: Element | null | undefined, value: string) => {
  assert.ok(el, 'input');
  let proto = Object.getPrototypeOf(el), descriptor: PropertyDescriptor | undefined;
  while (proto && !(descriptor = Object.getOwnPropertyDescriptor(proto, 'value'))) proto = Object.getPrototypeOf(proto);
  await act(async () => { descriptor!.set!.call(el, value); el!.dispatchEvent(new window.Event('input', {bubbles: true})); el!.dispatchEvent(new window.Event('change', {bubbles: true})); await delay(10); });
};

const rpc: {command: string; input: any}[] = [];
const view = {status: 'ok', mode: 'enforce', rules: [], defaults: [{id: 'default:unattended-no-dangerous', text: 'A run nobody is watching may not send.'}], facts: ['initiator.kind', 'mcp.server'], actions: ['read', 'send']};
const replayed = {replayed: 6, mode: 'enforce', draft: true, allowed: 1, refused: 5, noted: 0, changed: 4, examples: [
  {tool: 'crm/list_deals', initiator: 'connector', action: 'read', before: 'allowed', after: 'refused', rule: 'no-crm-for-bots', at: new Date().toISOString()},
  {tool: 'crm/update_deal', initiator: 'worker', action: 'write', before: 'allowed', after: 'refused', rule: 'workers-read-only', at: new Date().toISOString()}]};
const server = {ready: Promise.resolve(), info: () => ({user: null, server: null}), signOut: async () => {}, async invoke(command: string, input: any = {}) {
  rpc.push({command, input});
  if (command === 'server.policy.get') return JSON.parse(JSON.stringify(view));
  if (command === 'server.policy.replay') return replayed;
  throw new Error(`unexpected ${command}`);
}} as any;

const {ToolRulesPanel} = await import('../src/renderer/components/settings/ToolRulesPanel');

// Spec: MUS-SPEC-13-1440E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1440e)
await check('Settings › Server › Tool rules has Replay before rollout: it replays the draft in the box and shows the counts and examples without saving', async () => {
  const host = document.getElementById('root')!, root = createRoot(host);
  await act(async () => { root.render(<ToolRulesPanel server={server}/>); }); await settle();
  const editor = () => host.querySelector('textarea[aria-label="Rules (JSON)"]') as HTMLTextAreaElement;
  const draft = [{id: 'no-crm-for-bots', effect: 'forbid', action: 'read', when: {'initiator.kind': 'connector', 'mcp.server': 'crm'}}];
  await typeInto(editor(), JSON.stringify(draft));
  await click(byText(host, 'button', 'Replay before rollout')); await settle();
  assert.deepEqual(rpc.filter(c => c.command === 'server.policy.replay').map(c => c.input), [{rules: draft}], 'the draft in the box is what is replayed');
  assert.equal(rpc.filter(c => c.command === 'server.policy.set').length, 0, 'replaying never saves');
  const result = host.querySelector('[aria-label="Replay result"]');
  assert.ok(result, 'the result is shown');
  assert.match(text(result), /Of the last 6 calls the rules decided, this draft would allow 1, refuse 5\. 4 calls would be decided differently from what happened\. Nothing was saved\./);
  assert.deepEqual([...result!.querySelectorAll('[data-replay-example]')].map(li => text(li)), [
    'crm/list_deals by a connector (read): allowed, would be refused · no-crm-for-bots', 'crm/update_deal by a worker (write): allowed, would be refused · workers-read-only']);
  // Editing the draft clears the old result so it is never read as being about the new text.
  await typeInto(editor(), 'not json');
  assert.equal(host.querySelector('[aria-label="Replay result"]'), null);
  await click(byText(host, 'button', 'Replay before rollout')); await settle();
  assert.match(text(host.querySelector('[role="alert"]')), /not valid JSON\. Nothing was replayed\./);
  assert.equal(rpc.filter(c => c.command === 'server.policy.replay').length, 1, 'text that is not JSON never reaches the server');
  await act(async () => { root.unmount(); });
});
