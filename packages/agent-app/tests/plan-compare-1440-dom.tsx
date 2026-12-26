// Compare execution plans in the split form (13-1440C). linkedom DOM, stubbed bridge; the data is the shape `project.work` returns.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';

const {parseHTML} = createRequire(import.meta.url)('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  CustomEvent: window.CustomEvent, Event: window.Event, localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout});
// linkedom has no `oninput`, which makes React fall back to its old-browser change handling; declaring it makes typing reach onChange.
(window.document as any).oninput = null;
Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {platform: 'MacIntel', userAgent: 'linkedom'}});
const React = await import('react');
const {createRoot} = await import('react-dom/client');
const {act} = await import('react');
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const settle = async (ms = 60) => { await act(async () => { await delay(ms); }); };
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();

const LEAD = 'erin', W1 = 'svc-w1', W2 = 'svc-w2';
const REQ = (n: number, role: 'part' | 'challenge', stage: string) => ({id: 'req1', title: 'Close March: 50 invoices against 46 receipts', by: LEAD, position: n, total: 5, role, stage});
const task = (n: number, title: string, state: string, owner: string, stage: string, deps: string[], over: object = {}) => ({id: `t${n}`, projectId: 'p-fin', title, state, status: state, seq: n, dependencies: deps,
  acceptance: '', evidence: [] as string[], revision: 2, owner: {kind: 'agent', id: owner}, priority: 'normal', artifacts: [], attempts: [], verification: null, ready: state === 'todo', verificationStale: false,
  waitingChatId: null, createdAt: iso(9e5), updatedAt: iso(1e5), request: REQ(n, n === 5 ? 'challenge' : 'part', stage), ...over});
const tasks = [
  task(1, 'Plan the checks', 'verified', W1, 'Plan', []),
  task(2, 'Check invoices 1 to 25', 'verified', W1, 'Parallel checks', ['t1']),
  task(3, 'Check invoices 26 to 50', 'running', W2, 'Parallel checks', ['t1']),
  task(4, 'Draft the reconciliation', 'todo', W1, 'Draft', ['t2', 't3'], {ready: false}),
  task(5, 'Challenge the draft: which 4 are missing?', 'todo', W2, 'Independent challenge', ['t1', 't2', 't3', 't4'], {ready: false}),
];
const capacity = (over: object = {}) => ({limit: 2, projectLimit: 2, workerSlots: 2, inUse: 1, paused: false, runPaused: false, waiting: 0, waitingFor: null,
  workers: [{id: 'w1', serviceUserId: W1, name: 'finance-runner-1', paused: false, maxActive: 1, lastSeen: iso(1e3)}, {id: 'w2', serviceUserId: W2, name: 'finance-checker-2', paused: false, maxActive: 1, lastSeen: iso(1e3)}],
  running: [{taskId: 't3', title: 'Check invoices 26 to 50', worker: 'finance-checker-2', accepted: true, expiresAt: new Date(Date.now() + 6e4).toISOString()}], lost: [],
  cost: {usd: 0.18, synthetic: true}, budget: {limitUsd: 5, usedUsd: 0.18, reached: false, since: iso(1e8)},
  outcome: {accepted: 2, costPerAcceptedUsd: 0.06, loadedCostPerAcceptedUsd: 0.09, wastedUsd: 0.03, pendingUsd: 0.04, sentBackTickets: 1, crashedTickets: 0}, you: {canControl: true, canEdit: true}, ...over});
const work = (cap: object = {}, taskList: object[] = tasks, activity: object[] = []) => ({tasks: {items: taskList, truncated: false}, decisions: {items: [], truncated: false}, activity: {items: activity, truncated: false},
  scheduler: {}, instructions: {}, context: {}, coordinator: {}, dispatching: [], capacity: capacity(cap)}) as any;

const calls: {command: string; input: any}[] = [];
let failWith = '';
(window as any).muster = {host: 'web', subscribe: () => () => {}, async invoke(command: string, input: any) {
  if (command === 'project.team.settings') return {requireHireApproval: false, keyPrefix: 'FIN', monthlyBudgetUsd: 5, monthlyBudgetTokens: null};
  calls.push({command, input});
  if (failWith) throw new Error(failWith);
  if (command === 'project.tasks.fanOut') return {tickets: new Array(input.parts.length + (input.review ? 1 : 0)).fill({}), replayed: false};
  if (command === 'project.tasks.cancel') return {state: 'paused', changed: true, cancelled: 2, inFlight: 1, restarted: 0};
  if (command === 'project.tasks.restart') return {state: 'running', changed: true, cancelled: 0, inFlight: 0, restarted: 2};
  return {state: command === 'project.tasks.pause' ? 'paused' : 'running', changed: true, cancelled: 0, inFlight: 0, restarted: 0};
}};

const {HostedWorkStrip, HostedBoard} = await import('../src/renderer/components/ProjectHostedWork');
const mount = async (node: React.ReactElement) => { const root = createRoot(document.getElementById('root')!); await act(async () => { root.render(node); }); await settle(); return {host: document.getElementById('root')!, unmount: async () => { await act(async () => root.unmount()); }}; };
const noop = () => undefined;
const strip = (w: any, onChanged: () => void = noop) => <HostedWorkStrip work={w} projectId="p-fin" name="Finance" onShowTasks={noop} onChanged={onChanged}/>;
const button = (host: Element, label: RegExp) => [...host.querySelectorAll('button')].find(b => label.test(text(b))) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined | null) => { assert.ok(el, 'the button is there'); await act(async () => { el!.dispatchEvent(new window.Event('click', {bubbles: true})); await delay(30); }); };
const submit = async (form: Element) => { await act(async () => { form.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true})); await delay(30); }); };
const type = async (el: Element, value: string) => { await act(async () => { let proto = Object.getPrototypeOf(el), d: PropertyDescriptor | undefined; while (proto && !(d = Object.getOwnPropertyDescriptor(proto, 'value'))) proto = Object.getPrototypeOf(proto);
  if (d?.set) d.set.call(el, value); else (el as any).value = value; el.dispatchEvent(new window.Event('input', {bubbles: true})); el.dispatchEvent(new window.Event('change', {bubbles: true})); await delay(20); }); };
const choose = async (el: Element, value: string) => { await act(async () => { for (const o of Array.from((el as HTMLSelectElement).options)) o.selected = o.value === value; Object.defineProperty(el, 'value', {configurable: true, get: () => value});
  el.dispatchEvent(new window.Event('change', {bubbles: true})); await delay(20); }); };

// Spec: MUS-SPEC-13-1440C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1440c)
await check("The split form shows Compare execution plans for what is typed, labelled as an estimate from this project's last tickets, and Not enough history yet when there are too few", async () => {
  calls.length = 0;
  const lines = 'Plan: List the checks\nChecks: Invoices 1 to 25\nChecks: Invoices 26 to 50\nDraft: Write the reconciliation';
  const open = async (history: object) => {
    const m = await mount(<HostedBoard work={work({limit: 1, history})} projectId="p-fin" name="Finance" onChanged={noop}/>);
    await click(button(m.host, /^Split a request$/));
    const form = m.host.querySelector('form[aria-label="Split a request"]')!;
    assert.equal(form.querySelector('[aria-label="Compare execution plans"]'), null, 'nothing to compare before a ticket is typed');
    await type(form.querySelector('input')!, 'Reconcile 50 invoices against 46 receipts');
    await type(form.querySelector('textarea')!, lines);
    return {m, form, panel: form.querySelector('[aria-label="Compare execution plans"]')};
  };

  // 12 tickets of history at 2 minutes and $0.25 each; 4 tickets in 3 stages plus the challenge = 5 tickets; 1 of the 2 allowed slots in use.
  const a = await open({tickets: 12, medianRunMs: 120_000, medianRunUsd: 0.25});
  assert.ok(a.panel, 'the comparison is shown in the form');
  assert.match(text(a.panel!.querySelector('h4')), /^Compare execution plans$/);
  assert.match(text(a.panel), /Estimate from this project's last 12 tickets/);
  const plans = [...a.panel!.querySelectorAll('[data-plan]')].map(li => [li.getAttribute('data-plan'), text(li.querySelector('strong')), text(li.querySelector('.hw-plan-figures'))]);
  assert.deepEqual(plans, [['single', 'Single agent', 'about 10m 0s · $1.25'], ['fixed', 'Fixed team', 'about 10m 0s · $1.25'], ['adaptive', 'Adaptive team', 'about 8m 0s · $1.25']]);
  // Turning the challenge off is reflected at once: 4 tickets.
  const box = a.form.querySelector('input[type="checkbox"]') as HTMLInputElement;
  await act(async () => { box.checked = false; box.dispatchEvent(new window.Event('click', {bubbles: true})); box.dispatchEvent(new window.Event('change', {bubbles: true})); await delay(30); });
  assert.match(text(a.form.querySelector('[aria-label="Compare execution plans"]')), /for 4 tickets/);
  // Creating the tickets is unchanged by the comparison.
  await submit(a.form);
  const sent = calls.find(c => c.command === 'project.tasks.fanOut')!;
  assert.deepEqual(sent.input.parts.map((p: any) => [p.title, p.stage ?? null, p.after ?? null]), [
    ['List the checks', 'Plan', null], ['Invoices 1 to 25', 'Checks', [0]], ['Invoices 26 to 50', 'Checks', [0]], ['Write the reconciliation', 'Draft', [1, 2]]]);
  assert.equal(calls.filter(c => c.command !== 'project.tasks.fanOut').length, 0, 'the estimate asks the server for nothing');
  await a.m.unmount();

  // 2 tickets of history: no estimate yet, and it says how many more.
  const b = await open({tickets: 2, medianRunMs: 120_000, medianRunUsd: 0.25});
  assert.ok(b.panel);
  assert.match(text(b.panel), /Not enough history yet: this project has 2 finished tickets and an estimate needs 3, so 1 more to go\./);
  assert.equal(b.panel!.querySelectorAll('[data-plan]').length, 0);
  await b.m.unmount();
});
