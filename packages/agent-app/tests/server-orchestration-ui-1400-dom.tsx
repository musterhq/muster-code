// What a person sees and may do with a hosted project's orchestration (13-1400): overall progress and stage progress, the budget and paused states, cost per accepted
// outcome, the delegation map, owner-only controls and the split-a-request form. linkedom DOM, stubbed bridge; the data is the shape `project.work` returns.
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
  if (command === 'project.templates.list') return {templates: []};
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

// Spec: MUS-SPEC-13-1400H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400h)
await check('Progress shows k of N verified as a bar and per named stage, and the project state in words', async () => {
  const m = await mount(strip(work()));
  const bar = m.host.querySelector('[role="progressbar"]')!;
  assert.deepEqual([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')], ['2', '5']);
  assert.match(text(m.host.querySelector('.hw-progress-head')), /Working.*2 of 5 verified/);
  const stages = [...m.host.querySelectorAll('[aria-label="Progress by stage"] li')].map(li => text(li));
  assert.deepEqual(stages, ['Stage 1 · Plan 1 of 1', 'Stage 2 · Parallel checks 1 of 2', 'Stage 3 · Draft 0 of 1', 'Stage 4 · Independent challenge 0 of 1']);
  await m.unmount();

  const paused = await mount(strip(work({runPaused: true})));
  assert.match(text(paused.host.querySelector('.hw-progress-head')), /Paused.*No new ticket starts; work a worker already holds finishes or its lease runs out/);
  await paused.unmount();
  const spent = await mount(strip(work({budget: {limitUsd: 0.1, usedUsd: 0.18, reached: true, since: iso(1e8)}, waiting: 2, waitingFor: 'budget'})));
  const head = text(spent.host.querySelector('.hw-progress-head'));
  assert.match(head, /Budget reached.*until a person raises the monthly budget/);
  assert.match(text(spent.host.querySelector('[aria-label="What is happening"]')), /2 tickets ready; the monthly budget is reached/);
  assert.match(text(spent.host), /monthly budget \$0\.10 · \$0\.18 used this month · budget reached/);
  await spent.unmount();
  const board = await mount(<HostedBoard work={work()} projectId="p-fin" name="Finance"/>);
  const heads = [...board.host.querySelectorAll('.hw-stage h3')].map(h => text(h));
  assert.deepEqual(heads, ['Stage 1 · Plan 1 of 1 ticket verified', 'Stage 2 · Parallel checks 1 of 2 tickets verified', 'Stage 3 · Draft 0 of 1 ticket verified', 'Stage 4 · Independent challenge 0 of 1 ticket verified']);
  assert.match(text(board.host), /Part 5 of 5 of “Close March: 50 invoices against 46 receipts”, split by erin · independent challenge/);
  await board.unmount();
  // A ticket that came from no request is staged on its own: it never joins the request's "Plan" or inflates its counts.
  const stray = {...task(9, 'Order new monitors', 'verified', W1, 'x', []), request: undefined};
  const mixed = await mount(<HostedBoard work={work({}, [...tasks, stray])} projectId="p-fin" name="Finance"/>);
  const mixedHeads = [...mixed.host.querySelectorAll('.hw-stage h3')].map(h => text(h));
  assert.deepEqual(mixedHeads, ['Stage 1 1 of 1 ticket verified',
    'Close March: 50 invoices against 46 receipts · Stage 1 · Plan 1 of 1 ticket verified', 'Close March: 50 invoices against 46 receipts · Stage 2 · Parallel checks 1 of 2 tickets verified',
    'Close March: 50 invoices against 46 receipts · Stage 3 · Draft 0 of 1 ticket verified', 'Close March: 50 invoices against 46 receipts · Stage 4 · Independent challenge 0 of 1 ticket verified']);
  await mixed.unmount();
  // The strip then shows one row per request, at the stage it has reached, and one row for the tickets that came from no request.
  const strayStrip = await mount(strip(work({}, [...tasks, stray, {...task(10, 'Pay the courier', 'todo', W1, 'x', []), request: undefined}])));
  assert.deepEqual([...strayStrip.host.querySelectorAll('[aria-label="Progress by request"] li')].map(li => text(li)),
    ['Tickets without a request 1 of 2 Now: 1 not yet verified', 'Close March: 50 invoices against 46 receipts 2 of 5 Now: Stage 2 · Parallel checks']);
  assert.equal(strayStrip.host.querySelector('[aria-label="Progress by stage"]'), null);
  await strayStrip.unmount();
});

// Spec: MUS-SPEC-13-1400I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400i)
await check('The cost tile shows what an accepted outcome cost and what was spent on work that was sent back, and says so when nothing is accepted', async () => {
  const m = await mount(strip(work()));
  const tile = (host: Element) => text([...host.querySelectorAll('.hw-tile')].find(t => /Cost per accepted outcome/.test(text(t))));
  assert.match(tile(m.host), /\$0\.06/);
  assert.match(tile(m.host), /2 tickets approved by a person · \$0\.09 counting all spend · \$0\.03 spent on work that was sent back/);
  await m.unmount();
  const none = await mount(strip(work({outcome: {accepted: 0, costPerAcceptedUsd: null, loadedCostPerAcceptedUsd: null, wastedUsd: 0, pendingUsd: 0.1, sentBackTickets: 0, crashedTickets: 0}})));
  assert.match(tile(none.host), /None yet.*no ticket approved by a person yet/);
  await none.unmount();
});

// Spec: MUS-SPEC-13-1400J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400j)
await check('The delegation map shows the request, its lead, each specialist, the independent challenge and the person\'s decision', async () => {
  const m = await mount(strip(work()));
  const map = text(m.host.querySelector('[aria-label="Delegation map"]'));
  assert.match(map, /Close March: 50 invoices against 46 receipts/);
  assert.match(map, /Lead erin split it into 5 tickets/);
  assert.match(map, /Specialists finance-runner-1 3 tickets, 2 verified/);
  assert.match(map, /finance-checker-2 1 ticket, 0 verified/);
  assert.match(map, /Independent challenge finance-checker-2 · to do/);
  assert.match(map, /Final decision Not yet: 2 tickets still open/);
  await m.unmount();
  const waiting = tasks.map(t => t.id === 't5' ? {...t, state: 'review'} : {...t, state: 'verified'});
  const w = await mount(strip(work({}, waiting)));
  assert.match(text(w.host.querySelector('[aria-label="Delegation map"]')), /Final decision Waiting for a person to decide/);
  await w.unmount();
  const done = tasks.map(t => ({...t, state: 'verified', verification: t.id === 't5' ? {kind: 'review', reviewer: 'Olivia Owner', notes: 'ok', verifiedAt: iso(1e3)} : null}));
  const d = await mount(strip(work({}, done)));
  assert.match(text(d.host.querySelector('[aria-label="Delegation map"]')), /Final decision Approved by Olivia Owner/);
  assert.match(text(d.host.querySelector('.hw-progress-head')), /5 of 5 verified/);
  await d.unmount();
  // The server records the approver's account id on the ticket and their name on the receipt line; the map never shows the id.
  const byId = done.map(t => t.id === 't5' ? {...t, verification: {...t.verification!, reviewer: '58a91516-77b6-4a97-a9ef-038028d385f1'}} : t);
  const named = await mount(strip(work({}, byId, [{id: 'a9', actor: 'x', summary: `Approved by Demo Owner (independent reviewer): ${byId[4]!.title}`, createdAt: iso(1e3), refId: 't5'}])));
  assert.match(text(named.host.querySelector('[aria-label="Delegation map"]')), /Final decision Approved by Demo Owner$/);
  await named.unmount();
  const unnamed = await mount(strip(work({}, byId)));
  assert.match(text(unnamed.host.querySelector('[aria-label="Delegation map"]')), /Final decision Approved$/, 'an account id is never shown as a name');
  await unnamed.unmount();
  const plain = await mount(strip(work({}, tasks.map(t => ({...t, request: undefined})))));
  assert.equal(plain.host.querySelector('[aria-label="Delegation map"]'), null, 'tickets that did not come from a request have no map');
  await plain.unmount();
});

// Spec: MUS-SPEC-13-1400K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400k)
await check('Pause, resume, cancel and restart appear only for a person who may use them, ask before cancelling, and say what happened', async () => {
  calls.length = 0;
  let reloads = 0;
  const m = await mount(strip(work(), () => { reloads++; }));
  assert.ok(button(m.host, /^Pause$/) && button(m.host, /^Cancel open tickets/));
  assert.equal(button(m.host, /^Restart/), undefined, 'nothing cancelled, nothing to restart');
  await click(button(m.host, /^Pause$/));
  assert.equal(calls.at(-1)!.command, 'project.tasks.pause');
  assert.equal(calls.at(-1)!.input.projectId, 'p-fin');
  assert.match(String(calls.at(-1)!.input.requestId), /.{8,}/, 'every press carries its own request id');
  assert.match(text(m.host.querySelector('.hw-said')), /^Paused\. No new ticket starts/);
  assert.ok(reloads >= 1, 'the project is read again after a change');
  await click(button(m.host, /^Cancel open tickets/));
  assert.equal(calls.filter(c => c.command === 'project.tasks.cancel').length, 0, 'the first press only asks');
  assert.ok(button(m.host, /^Cancel 2 open tickets$/) && button(m.host, /^Keep them$/));
  await click(button(m.host, /^Keep them$/));
  await click(button(m.host, /^Cancel open tickets/));
  await click(button(m.host, /^Cancel 2 open tickets$/));
  assert.equal(calls.at(-1)!.command, 'project.tasks.cancel');
  assert.match(text(m.host.querySelector('.hw-said')), /Cancelled 2 open tickets, 1 of them while a worker was running it; anything it sends now is refused\./);
  await m.unmount();

  const stopped = await mount(strip(work({runPaused: true}, tasks.map(t => t.id === 't4' || t.id === 't5' ? {...t, state: 'cancelled'} : t))));
  assert.ok(button(stopped.host, /^Resume$/) && !button(stopped.host, /^Pause$/));
  await click(button(stopped.host, /^Restart 2 cancelled tickets$/));
  assert.equal(calls.at(-1)!.command, 'project.tasks.restart');
  assert.match(text(stopped.host.querySelector('.hw-said')), /Restarted: 2 cancelled tickets back on the board\./);
  await click(button(stopped.host, /^Resume$/));
  assert.equal(calls.at(-1)!.command, 'project.tasks.resume');
  await stopped.unmount();

  const viewer = await mount(<div>{strip(work({you: {canControl: false, canEdit: false}}))}<HostedBoard work={work({you: {canControl: false, canEdit: false}})} projectId="p-fin" name="Finance" onChanged={noop}/></div>);
  assert.equal(button(viewer.host, /Pause|Resume|Cancel open|Restart|Split a request/), undefined, 'a viewer reads everything and changes nothing');
  assert.match(text(viewer.host.querySelector('.hw-progress-head')), /2 of 5 verified/);
  await viewer.unmount();
  const editor = await mount(<div>{strip(work({you: {canControl: false, canEdit: true}}))}<HostedBoard work={work({you: {canControl: false, canEdit: true}})} projectId="p-fin" name="Finance" onChanged={noop}/></div>);
  assert.equal(button(editor.host, /^Pause$|^Resume$|Cancel open|^Restart/), undefined, 'an editor cannot stop work');
  assert.ok(button(editor.host, /Split a request/), 'an editor can split a request');
  await editor.unmount();

  failWith = 'Only the project owner or an administrator can pause, resume, cancel or restart work.';
  const refused = await mount(strip(work()));
  await click(button(refused.host, /^Pause$/));
  assert.match(text(refused.host.querySelector('[role="alert"]')), /Only the project owner or an administrator/);
  failWith = '';
  await refused.unmount();
});

// Spec: MUS-SPEC-13-1400L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400l)
await check('Split a request turns lines into stages that wait for the stage above, with an independent challenge, and shows the server\'s refusal', async () => {
  calls.length = 0;
  let reloads = 0;
  const m = await mount(<HostedBoard work={work()} projectId="p-fin" name="Finance" onChanged={() => { reloads++; }}/>);
  await click(button(m.host, /^Split a request$/));
  const form = m.host.querySelector('form[aria-label="Split a request"]')!;
  await submit(form);
  assert.match(text(form.querySelector('[role="alert"]')), /Name the request\./);
  const [title, , review] = [...form.querySelectorAll('input')];
  await type(title!, 'Reconcile 50 invoices against 46 receipts');
  await submit(form);
  assert.match(text(form.querySelector('[role="alert"]')), /Add at least one ticket/);
  await type(form.querySelector('textarea')!, 'Plan: List the checks\nChecks: Invoices 1 to 25\nChecks: Invoices 26 to 50\nDraft: Write the reconciliation\nSend it to the owner');
  const owners = form.querySelectorAll('select');
  await choose(owners[0]!, W1);
  await choose(owners[1]!, W2);
  assert.ok(review);
  await submit(form);
  const sent = calls.find(c => c.command === 'project.tasks.fanOut')!;
  assert.equal(sent.input.title, 'Reconcile 50 invoices against 46 receipts');
  assert.deepEqual(sent.input.parts.map((p: any) => [p.title, p.stage ?? null, p.after ?? null, p.owner?.id]), [
    ['List the checks', 'Plan', null, W1], ['Invoices 1 to 25', 'Checks', [0], W1], ['Invoices 26 to 50', 'Checks', [0], W1],
    ['Write the reconciliation', 'Draft', [1, 2], W1], ['Send it to the owner', null, [3], W1]]);
  assert.equal(sent.input.review.owner.id, W2, 'the challenge goes to a different owner when one is chosen');
  assert.match(String(sent.input.requestId), /.{8,}/);
  assert.equal(reloads, 1);
  assert.match(text(m.host.querySelector('.hw-said')), /Created 6 tickets from the request\./);
  assert.equal(m.host.querySelector('form'), null, 'the form closes when it worked');

  await click(button(m.host, /^Split a request$/));
  const again = m.host.querySelector('form')!;
  await type(again.querySelector('input')!, 'Too big');
  await type(again.querySelector('textarea')!, 'One ticket');
  failWith = 'A request splits into at most 50 tickets.';
  await submit(again);
  assert.match(text(again.querySelector('[role="alert"]')), /at most 50 tickets/);
  failWith = '';
  await m.unmount();
});

// Spec: MUS-SPEC-13-1400M (docs/spec/clauses/13-muster-server.md#mus-spec-13-1400m)
await check('The orchestration views never name the engine and have no Runs label', async () => {
  const w = work({}, tasks, [{id: 'a1', actor: 'finance-runner-1', summary: 'Duplicate request ignored: Check invoices 1 to 25 · same request ID as one already recorded · $0 extra', createdAt: iso(1e3), refId: 't2'}]);
  const m = await mount(<div>{strip(w)}<HostedBoard work={w} projectId="p-fin" name="Finance" onChanged={noop}/></div>);
  const all = text(m.host);
  assert.equal(/agensh/i.test(all), false);
  assert.equal(/\bruns?\b/i.test(all.replace(/\bRunning\b/g, '')), false);
  assert.match(all, /Duplicate request ignored: Check invoices 1 to 25 · same request ID as one already recorded · \$0 extra/);
  await m.unmount();
});

// Spec: MUS-SPEC-13-1130A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1130a)
await check('Templates load only on request and preserve assigned workers when opened', async () => {
  calls.length = 0;
  const m = await mount(<HostedBoard work={work()} projectId="p-fin" name="Finance" onChanged={() => {}}/>);
  await click(button(m.host, /^Split a request$/));
  const form = m.host.querySelector('form[aria-label="Split a request"]')!;
  await type(form.querySelector('input')!, 'Verify delivery');
  await type(form.querySelector('textarea')!, 'Review: Check evidence');
  const [author, reviewer] = form.querySelectorAll('select');
  await choose(author!, W1);
  await choose(reviewer!, W2);
  assert.equal(calls.length, 0);
  await click(button(m.host, /^Stage templates$/));
  await settle();
  assert.deepEqual(calls.map(c => c.command), ['project.templates.list']);
  await submit(form);
  const sent = calls.find(c => c.command === 'project.tasks.fanOut')!;
  assert.equal(sent.input.parts[0].owner.id, W1);
  assert.equal(sent.input.review.owner.id, W2);
  await m.unmount();
});
