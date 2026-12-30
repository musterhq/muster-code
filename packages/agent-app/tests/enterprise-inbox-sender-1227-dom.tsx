// Enterprise Inbox sender attribution (#1227): the permitted sender and origin from the organisation's server show
// on each Inbox row, older servers fall back to the source label, and a revoked grant or a workspace switch never
// leaves another scope's sender on screen. linkedom DOM with a stubbed window.entry; no bridge, no network.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { check } from './dom-check.ts';
const require = createRequire(import.meta.url);
const { parseHTML } = require('linkedom');
const { window } = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  MutationObserver: window.MutationObserver,
  CustomEvent: window.CustomEvent,
  Event: window.Event,
  requestAnimationFrame: (cb: any) => setTimeout(cb, 0),
  cancelAnimationFrame: clearTimeout,
});
Object.defineProperty(window.document, 'visibilityState', { value: 'visible', configurable: true });
type Reply = { resolve: (v: unknown) => void; reject: (e: unknown) => void; method: string; args: any };
const replies: Reply[] = [];
(window as any).entry = {
  run: (method: string, args: any) => new Promise((resolve, reject) => replies.push({ resolve, reject, method, args })),
};
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { Inbox } = await import('../src/enterprise/Inbox.tsx');
const settle = async () => act(async () => void (await delay(10)));
const text = () => (document.getElementById('root')!.textContent ?? '').replace(/\s+/g, ' ').trim();
const space = (id: string, name: string) =>
  ({ id, name, record_types: [], agent_avatar: 'robot', inbox: true }) as any;
const row = (extra: Record<string, string>) => ({
  id: 'n1',
  title: 'Check stock levels',
  detail: 'Count the pallets',
  creation: '2026-12-27 10:00:00',
  read: '0',
  source: 'ToDo',
  record_id: '',
  record_type: '',
  origin: '',
  sender: '',
  ...extra,
});
const root = createRoot(document.getElementById('root')!);
const show = async (s: any) => {
  await act(async () => root.render(<Inbox space={s} open={() => {}} observe={() => {}} />));
  await settle();
};
const answer = async (value: unknown, which = replies.length - 1) => {
  await act(async () => {
    replies[which].resolve(value);
    await delay(10);
  });
};

await check('the permitted sender and origin show on the Inbox row', async () => {
  await show(space('a', 'Purchasing'));
  assert.equal(replies.at(-1)!.args.workspace, 'a');
  await answer({ site_id: 'north', rows: [row({ origin: 'Task assignment', sender: 'Mira Shah' })] });
  assert.match(text(), /Task assignment · From Mira Shah · 2026-12-27 10:00/);
  assert.equal(document.querySelector('.inbox-sender')?.textContent, ' · From Mira Shah');
});

await check('rows from a server without sender metadata fall back to the source label without a From line', async () => {
  await act(async () => (document.querySelector('[aria-label="Check inbox"]') as HTMLElement).click());
  await answer({ site_id: 'north', rows: [row({})] });
  assert.match(text(), /ToDo · 2026-12-27 10:00/);
  assert.doesNotMatch(text(), /From|Mira/);
  assert.equal(document.querySelector('.inbox-sender'), null);
});

await check('a revoked grant clears every sender and shows only the access error', async () => {
  await act(async () => (document.querySelector('[aria-label="Check inbox"]') as HTMLElement).click());
  await answer({ site_id: 'north', rows: [row({ origin: 'Notification', sender: 'Mira Shah', source: 'Notification Log' })] });
  assert.match(text(), /From Mira Shah/);
  await act(async () => (document.querySelector('[aria-label="Check inbox"]') as HTMLElement).click());
  await act(async () => {
    replies.at(-1)!.reject(new Error('Your organisation could not verify this request.'));
    await delay(10);
  });
  assert.ok(document.querySelector('[role=alert]'));
  assert.doesNotMatch(text(), /Mira|Notification ·|Check stock/);
});

await check('a late reply for the previous workspace never shows its sender after a switch', async () => {
  await act(async () => (document.querySelector('[aria-label="Check inbox"]') as HTMLElement).click());
  const late = replies.length - 1;
  assert.equal(replies[late].args.workspace, 'a');
  await show(space('b', 'Finance'));
  const current = replies.length - 1;
  assert.equal(replies[current].args.workspace, 'b');
  await answer({ site_id: 'north', rows: [row({ id: 'n2', title: 'Old', origin: 'Agent reply', sender: 'Mira Shah' })] }, late);
  assert.doesNotMatch(text(), /Mira|Agent reply/);
  await answer({ site_id: 'north', rows: [row({ id: 'n3', origin: 'Notification', sender: 'Ravi Iyer' })] }, current);
  assert.match(text(), /Notification · From Ravi Iyer/);
  assert.doesNotMatch(text(), /Mira/);
});

// Spec: MUS-SPEC-15-1191A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1191a)
await check('Opening an unread message updates the badge before navigating', async () => {
  const events: string[] = [];
  const message = row({ source: 'Agent', conversation: 'thread' });
  const seen = { ...message, read: '1' };
  await act(async () => root.render(<Inbox canReview={false} space={{...space('c','Sales'), agent:true}} open={()=>{}}
    observe={items=>events.push('badge '+items.filter(i=>i.read==='0').length)}
    go={(workspace,id)=>events.push(workspace+' '+id)} />));
  await answer({rows:[message]});
  const click = async (query:string) => act(async () => document.querySelector<HTMLElement>(query)!.click());
  await click('.inbox-open');
  const pending = replies.length;
  assert.equal(replies.at(-1)!.method,'mark');
  assert.deepEqual(replies.at(-1)!.args,{workspace:'c',item:'n1',read:'1'});
  await act(async()=>{window.dispatchEvent(new window.Event('focus'));});
  assert.equal(replies.length,pending);
  assert.deepEqual(events,['badge 1']);
  await answer({rows:[seen]});
  assert.deepEqual(events,['badge 1','badge 0','c thread']);
  await click('.inbox-open');
  assert.equal(replies.length,pending);
  await click('[aria-label="Mark unread"]');
  assert.equal(replies.at(-1)!.args.read,'0');
  await answer({rows:[message]});
  assert.equal(events.at(-1),'badge 1');
});

await act(async () => root.unmount());
process.exit(0);
