// Where a hosted project's work runs (13-1450): the project setting, offered only to someone who may change it; the dashboard's reason when a
// local-only project has no office computer online; and the worker's location in Settings › Server › Workers. linkedom DOM, stubbed bridges.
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
Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {platform: 'MacIntel', userAgent: 'linkedom', clipboard: {writeText: async () => undefined}}});
const React = await import('react');
const {createRoot} = await import('react-dom/client');
const {act} = await import('react');
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const settle = async (ms = 60) => { await act(async () => { await delay(ms); }); };
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();

const capacity = (over: object = {}) => ({limit: 1, projectLimit: 2, workerSlots: 1, inUse: 0, paused: false, runPaused: false, waiting: 0, waitingFor: null, route: 'hybrid',
  workers: [{id: 'w1', serviceUserId: 'svc-1', name: 'office-mac-1', paused: false, maxActive: 1, lastSeen: iso(9e5), location: 'local'}, {id: 'w2', serviceUserId: 'svc-2', name: 'cloud-runner-1', paused: false, maxActive: 1, lastSeen: iso(1e3), location: 'cloud'}],
  running: [], lost: [], cost: {usd: 0, synthetic: true}, budget: {limitUsd: null, usedUsd: 0, reached: false, since: iso(1e8)},
  outcome: {accepted: 0, costPerAcceptedUsd: null, loadedCostPerAcceptedUsd: null, wastedUsd: 0, pendingUsd: 0, sentBackTickets: 0, crashedTickets: 0}, you: {canControl: true, canEdit: true}, ...over});
const ticket = {id: 't1', projectId: 'p-fin', title: 'Match supplier invoices 50/46', state: 'todo', status: 'todo', seq: 1, dependencies: [], acceptance: '', evidence: [], revision: 0,
  owner: {kind: 'user', id: 'svc-2'}, priority: 2, artifacts: [], attempts: [], verification: null, ready: true, verificationStale: false, waitingChatId: null, createdAt: iso(1e5), updatedAt: iso(1e5)};
const work = (cap: object = {}) => ({tasks: {items: [ticket], truncated: false}, decisions: {items: [], truncated: false}, activity: {items: [], truncated: false},
  scheduler: {}, instructions: {}, context: {}, coordinator: {}, dispatching: [], capacity: capacity(cap)}) as any;

const calls: {command: string; input: any}[] = [];
(window as any).muster = {host: 'web', subscribe: () => () => {}, async invoke(command: string, input: any) {
  if (command === 'project.team.settings') return {requireHireApproval: false, keyPrefix: 'FIN', monthlyBudgetUsd: null, monthlyBudgetTokens: null};
  calls.push({command, input});
  return {state: 'running', changed: true, cancelled: 0, inFlight: 0, restarted: 0, route: input?.route};
}};

const {HostedWorkStrip, RouteField} = await import('../src/renderer/components/ProjectHostedWork');
const {WorkersPanel} = await import('../src/renderer/components/settings/WorkersPanel');
const mount = async (node: React.ReactElement) => { const root = createRoot(document.getElementById('root')!); await act(async () => { root.render(node); }); await settle(); return {host: document.getElementById('root')!, unmount: async () => { await act(async () => root.unmount()); }}; };
const noop = () => undefined;
// linkedom's select has no value setter: pick the option and report the value React reads; an input goes through the prototype's setter.
const change = async (el: HTMLSelectElement | HTMLInputElement, value: string) => {
  await act(async () => {
    if (el.tagName === 'SELECT') {
      for (const o of Array.from((el as HTMLSelectElement).options)) o.selected = o.value === value;
      try { Object.defineProperty(el, 'value', {configurable: true, get: () => value}); } catch { /* already defined */ }
      el.dispatchEvent(new window.Event('change', {bubbles: true}));
    } else {
      let proto = Object.getPrototypeOf(el), d: PropertyDescriptor | undefined;
      while (proto && !(d = Object.getOwnPropertyDescriptor(proto, 'value'))) proto = Object.getPrototypeOf(proto);
      d!.set!.call(el, value);
      el.dispatchEvent(new window.Event('input', {bubbles: true}));
    }
    await delay(30);
  });
};

// Spec: MUS-SPEC-13-1450F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1450f)
await check('Project settings offers Where work runs for a hosted project only to someone who may change it, and the dashboard says a local-only project is waiting for an office computer', async () => {
  let changed = 0;
  const field = await mount(<dl><RouteField projectId="p-fin" capacity={capacity() as any} onChanged={() => { changed++; }}/></dl>);
  const select = field.host.querySelector('select[aria-label="Where work runs"]') as HTMLSelectElement | null;
  assert.ok(select, 'someone who may change it gets a choice');
  assert.equal(text(field.host.querySelector('dt')), 'Where work runs');
  assert.deepEqual([...select!.querySelectorAll('option')].map(o => [o.getAttribute('value'), text(o)]),
    [['local-only', 'Office computers only'], ['hybrid', 'Office computers first, then the cloud'], ['cloud-only', 'Cloud computers only']]);
  assert.equal(select!.value, 'hybrid');
  await change(select!, 'local-only');
  await settle();
  const sent = calls.filter(c => c.command === 'project.tasks.route');
  assert.equal(sent.length, 1, 'one request');
  assert.equal(sent[0]!.input.projectId, 'p-fin');
  assert.equal(sent[0]!.input.route, 'local-only');
  assert.equal(typeof sent[0]!.input.requestId, 'string');
  assert.equal(changed, 1, 'the page reloads the project after the change');
  await field.unmount();

  calls.length = 0;
  const readOnly = await mount(<dl><RouteField projectId="p-fin" capacity={capacity({route: 'local-only', you: {canControl: false, canEdit: true}}) as any} onChanged={noop}/></dl>);
  assert.equal(readOnly.host.querySelector('select'), null, 'no choice without permission');
  assert.equal(text(readOnly.host.querySelector('dt')), 'Where work runs');
  assert.match(text(readOnly.host.querySelector('dd')), /^Office computers only/);
  assert.match(text(readOnly.host), /project owner or an administrator/);
  assert.equal(calls.length, 0);
  await readOnly.unmount();

  const strip = await mount(<HostedWorkStrip work={work({route: 'local-only', waiting: 1, waitingFor: 'local-machine'})} projectId="p-fin" name="Finance" onShowTasks={noop} onChanged={noop}/>);
  assert.match(text(strip.host), /1 ticket waiting for an office computer \(this project stays on local machines\)/);
  await strip.unmount();
  const cloudStrip = await mount(<HostedWorkStrip work={work({route: 'cloud-only', limit: 0, workerSlots: 0, waiting: 2, waitingFor: 'cloud-machine'})} projectId="p-fin" name="Finance" onShowTasks={noop} onChanged={noop}/>);
  assert.match(text(cloudStrip.host), /2 tickets waiting for a cloud computer \(this project runs on cloud computers only\)/);
  assert.match(text(cloudStrip.host), /none on a cloud computer as Where work runs asks/, 'the slot tile does not count an office computer the route keeps out');
  await cloudStrip.unmount();
});

// Spec: MUS-SPEC-13-1450G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1450g)
await check('Settings › Server › Workers creates a worker as an office computer or a cloud computer and lists where each one runs', async () => {
  const sent: {command: string; input: any}[] = [];
  const rows = [{id: 'w1', name: 'office-mac-1', status: 'active', projectIds: ['p-fin'], maxActive: 1, expiresAt: '2099-01-01T00:00:00Z', revokedAt: null, lastSeen: null, location: 'local'},
    {id: 'w2', name: 'cloud-runner-1', status: 'active', projectIds: ['p-fin'], maxActive: 1, expiresAt: '2099-01-01T00:00:00Z', revokedAt: null, lastSeen: null, location: 'cloud'}];
  const server = {async invoke(command: string, input?: any) {
    sent.push({command, input});
    if (command === 'server.workers.list') return rows;
    if (command === 'server.workers.create') return {token: 'mw_not_a_real_token_000000', worker: {...rows[1], id: 'w3', name: input.name, location: input.location}};
    return undefined;
  }} as any;
  const panel = await mount(<WorkersPanel server={server} projects={[{id: 'p-fin', name: 'Finance'}]}/>);
  const head = [...panel.host.querySelectorAll('.server-table th')].map(th => text(th));
  assert.ok(head.includes('Runs on'), JSON.stringify(head));
  const cells = [...panel.host.querySelectorAll('.server-table tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => text(td)));
  assert.ok(cells.find(r => r[0]!.startsWith('office-mac-1'))!.includes('Office computer'));
  assert.ok(cells.find(r => r[0]!.startsWith('cloud-runner-1'))!.includes('Cloud computer'));
  const where = panel.host.querySelector('select[aria-label="Where the worker runs"]') as HTMLSelectElement | null;
  assert.ok(where, 'the form asks where it runs');
  assert.equal(where!.value, 'local', 'an office computer by default');
  await change(panel.host.querySelector('input[aria-label="Worker name"]') as HTMLInputElement, 'cloud-runner-2');
  await act(async () => { (panel.host.querySelector('input[aria-label="Project Finance"]') as HTMLInputElement).click(); await delay(20); });
  await change(where!, 'cloud');
  const create = [...panel.host.querySelectorAll('button')].find(b => text(b) === 'Create worker') as HTMLButtonElement;
  await act(async () => { create.click(); await delay(60); });
  const made = sent.filter(c => c.command === 'server.workers.create');
  assert.equal(made.length, 1);
  assert.equal(made[0]!.input.location, 'cloud');
  assert.equal(made[0]!.input.name, 'cloud-runner-2');
  await panel.unmount();
});
process.exit(0);
