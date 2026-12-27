// Stage templates in the split form (13-1460D): apply asks before replacing typed lines, can be undone, creates nothing; a refused save shows the server's reason and keeps the lines. linkedom DOM, stubbed bridge.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';

const {parseHTML} = createRequire(import.meta.url)('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  CustomEvent: window.CustomEvent, Event: window.Event, localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout});
(window.document as any).oninput = null;
Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {platform: 'MacIntel', userAgent: 'linkedom'}});
const React = await import('react');
const {createRoot} = await import('react-dom/client');
const {act} = await import('react');
const settle = async (ms = 40) => { await act(async () => { await delay(ms); }); };

const team = {id: '11111111-1111-1111-1111-111111111111', name: 'Month close', scope: 'team', author: 'Admin', mine: false, updatedAt: '2026-12-26T10:00:00.000Z',
  stages: [{name: 'Plan', tickets: ['List checks']}, {name: 'Checks', tickets: ['Invoices', 'Receipts']}]};
const calls: string[] = [];
(window as any).muster = {host: 'web', subscribe: () => () => {}, async invoke(command: string) {
  calls.push(command);
  if (command === 'project.templates.list') return {templates: [team]};
  if (command === 'project.templates.save') { const e: any = new Error('Only an administrator can publish or change a team template.'); e.status = 403; throw e; }
  throw new Error(`unexpected ${command}`);
}};
const {StageTemplates} = await import('../src/renderer/components/ProjectHostedWork');
let lines = 'Mine: my own line';
function Host() { const [v, setV] = React.useState(lines); lines = v; return <><textarea aria-label="lines" value={v} readOnly/><StageTemplates lines={v} setLines={setV} busy={false}/></>; }
const root = createRoot(document.getElementById('root')!);
await act(async () => { root.render(<Host/>); }); await settle();
const host = document.getElementById('root')!;
const button = (label: string) => [...host.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined;
const choose = async (el: Element, value: string) => {
  await act(async () => {
    if (el.tagName === 'SELECT') {
      for (const o of Array.from((el as HTMLSelectElement).options)) o.selected = o.value === value;
      Object.defineProperty(el, 'value', {configurable: true, get: () => value});
      el.dispatchEvent(new window.Event('change', {bubbles: true}));
    } else {
      let proto = Object.getPrototypeOf(el), d: PropertyDescriptor | undefined;
      while (proto && !(d = Object.getOwnPropertyDescriptor(proto, 'value'))) proto = Object.getPrototypeOf(proto);
      d!.set!.call(el, value);
      el.dispatchEvent(new window.Event('input', {bubbles: true}));
    }
    await delay(30);
  });
  await settle();
};

// Spec: MUS-SPEC-13-1461E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1461e)
await check('Applying a stage template over typed lines asks first; Keep mine keeps them, Replace fills them, Undo puts them back, and no ticket is created until Create tickets', async () => {
  await choose(host.querySelector('select')!, team.id);
  assert.match(host.textContent ?? '', /Stage 2, Checks: 2 tickets side by side/);
  await act(async () => { button('Use this template')!.click(); }); await settle();
  assert.ok(host.querySelector('[role="alertdialog"]'));
  await act(async () => { button('Keep mine')!.click(); }); await settle();
  assert.equal(lines, 'Mine: my own line');
  await act(async () => { button('Use this template')!.click(); }); await settle();
  await act(async () => { button('Replace')!.click(); }); await settle();
  assert.equal(lines, 'Plan: List checks\nChecks: Invoices\nChecks: Receipts');
  await act(async () => { button('Undo')!.click(); }); await settle();
  assert.equal(lines, 'Mine: my own line');
  assert.equal(button('Undo'), undefined);
  assert.deepEqual(calls.filter(c => c !== 'project.templates.list'), []);
});

// Spec: MUS-SPEC-13-1461F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1461f)
await check('A refused team template save shows the server\'s reason and keeps the typed lines, and someone else\'s template offers no Delete', async () => {
  assert.equal(button('Delete'), undefined);
  const name = host.querySelector('input[placeholder="Template name"]')!;
  await choose(name, 'Shared');
  await choose(host.querySelectorAll('select')[1]!, 'team');
  await act(async () => { button('Save template')!.click(); }); await settle();
  assert.match(host.querySelector('[role="alert"]')?.textContent ?? '', /Only an administrator/);
  assert.equal(lines, 'Mine: my own line');
});
await act(async () => root.unmount());
process.exit(0);
