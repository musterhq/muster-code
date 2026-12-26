// The hosted project's Dashboard strip and Tasks board (13-1255): progress, worker slots, cost, what is happening, why a ticket waits, receipts.
// linkedom DOM, stubbed bridge; the data is the shape `project.work` returns. No network, no Electron.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';

const {parseHTML} = createRequire(import.meta.url)('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element,
  CustomEvent: window.CustomEvent, Event: window.Event, localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout});
Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {platform: 'MacIntel', userAgent: 'linkedom'}});
const React = await import('react');
const {createRoot} = await import('react-dom/client');
const {act} = await import('react');
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const settle = async (ms = 60) => { await act(async () => { await delay(ms); }); };

const iso = (ago: number) => new Date(Date.now() - ago).toISOString();
const WORKER = 'svc-worker-1', PERSON = 'u-olivia';
const task = (n: number, title: string, state: string, over: object = {}) => ({id: `t${n}`, projectId: 'p-fin', title, state, status: state, seq: n, dependencies: [] as string[], acceptance: '', evidence: [] as string[],
  revision: 1, owner: {kind: 'agent', id: WORKER, name: 'finance-runner-1'}, priority: 'normal', artifacts: [], attempts: [], verification: null, ready: state === 'todo', verificationStale: false, waitingChatId: null, createdAt: iso(9e5), updatedAt: iso(6e5), ...over});
const tasks = [
  task(1, 'Collect the invoices', 'verified', {revision: 4, evidence: ['npm test: 12 passed', 'invoices.csv written']}),
  task(2, 'Match payments', 'verified', {dependencies: ['t1'], revision: 3}),
  task(3, 'Draft the summary', 'running', {dependencies: ['t2']}),
  task(4, 'Review the ledger', 'review', {dependencies: ['t2'], revision: 2, evidence: ['ledger.pdf']}),
  task(5, 'Publish the report', 'todo', {dependencies: ['t3', 't4'], ready: false}),
  task(6, 'Archive the inputs', 'running', {dependencies: ['t1']}),
];
const activity = [
  {id: 'a1', actor: 'finance-runner-1', summary: 'Completed by finance-runner-1: Collect the invoices · cost $0.0420', createdAt: iso(5e5), refId: 't1'},
  {id: 'a2', actor: 'user:665be036-5d9c-4a2b-be63-e691a53d50f9', summary: 'Approved by Olivia Owner (independent reviewer): Collect the invoices', createdAt: iso(4e5), refId: 't1'},
  {id: 'a3', actor: 'finance-runner-1', summary: 'Worker lost, lease expired, completed work kept: finance-runner-1 stopped reporting; it is retried automatically up to 3 attempts, then it needs a person: Archive the inputs', createdAt: iso(1e5), refId: 't6'},
];
const capacity = {limit: 2, projectLimit: 2, workerSlots: 2, inUse: 1, paused: false, waiting: 1, waitingFor: 'capacity' as const,
  workers: [{id: 'w1', serviceUserId: WORKER, name: 'finance-runner-1', paused: false, maxActive: 2, lastSeen: iso(1e3)}],
  running: [{taskId: 't3', title: 'Draft the summary', worker: 'finance-runner-1', accepted: true, expiresAt: new Date(Date.now() + 6e4).toISOString()}],
  lost: [{taskId: 't6', title: 'Archive the inputs', worker: 'finance-runner-1', expiredAt: iso(1e5)}],
  cost: {usd: 0.12, synthetic: false}};
const work = (over: object = {}) => ({tasks: {items: tasks, truncated: false}, decisions: {items: [], truncated: false}, activity: {items: activity, truncated: false},
  scheduler: {}, instructions: {}, context: {}, coordinator: {}, dispatching: [], capacity, ...over}) as any;
(window as any).muster = {host: 'web', subscribe: () => () => {}, async invoke(command: string) { if (command === 'project.team.settings') return {requireHireApproval: false, keyPrefix: 'FIN', monthlyBudgetUsd: 50, monthlyBudgetTokens: null}; return undefined; }};

const {HostedWorkStrip, HostedBoard, isHosted} = await import('../src/renderer/components/ProjectHostedWork');
const mount = async (node: React.ReactElement) => { const root = createRoot(document.getElementById('root')!); await act(async () => { root.render(node); }); await settle(); return {host: document.getElementById('root')!, unmount: async () => { await act(async () => root.unmount()); }}; };
const noop = () => undefined;

// Spec: MUS-SPEC-13-1255A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1255a)
await check('Dashboard strip: verified x of n, worker slots, cost against budget and what is happening', async () => {
  const m = await mount(<HostedWorkStrip work={work()} projectId="p-fin" name="Finance" onShowTasks={noop} onChanged={noop}/>);
  const tiles = Object.fromEntries([...m.host.querySelectorAll('.hw-tile')].map(t => [text(t.querySelector('.hw-tile-label')), text(t)]));
  assert.match(tiles['Verified'], /2 of 6/); assert.match(tiles['Verified'], /33% done/);
  assert.match(tiles['Worker slots'], /1 of 2 in use/); assert.match(tiles['Worker slots'], /1 active worker/);
  assert.match(tiles['Cost so far'], /\$0\.12/); assert.match(tiles['Cost so far'], /monthly budget \$50/);
  const happening = text(m.host.querySelector('[aria-label="What is happening"]'));
  assert.match(happening, /finance-runner-1 is working on Draft the summary/);
  assert.match(happening, /Worker lost, lease expired, completed work kept\. finance-runner-1 stopped reporting on Archive the inputs.*retried automatically up to 3 attempts, then it needs a person/);
  assert.match(happening, /1 ticket waiting for capacity: 1 of 2 worker slots are in use/);
  assert.match(happening, /1 ticket waiting for an independent review/);
  const latest = text(m.host);
  assert.match(latest, /Completed by finance-runner-1: Collect the invoices · cost \$0\.0420/);
  assert.match(latest, /Worker lost, lease expired, completed work kept/);
  assert.equal(/user:[0-9a-f]{6}/.test(latest), false, 'a raw account id is never shown beside a receipt');
  await m.unmount();
});

// Spec: MUS-SPEC-13-1255B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1255b)
await check('Board: dependency stages, blocked-on reasons, owner, revision, evidence and receipts per ticket', async () => {
  const m = await mount(<HostedBoard work={work()} projectId="p-fin" name="Finance"/>);
  const stageOf = (title: string) => text(([...m.host.querySelectorAll('.hw-stage')].find(s => text(s).includes(title)))?.querySelector('h3')).split(' ').slice(0, 2).join(' ');
  assert.equal(stageOf('Collect the invoices'), 'Stage 1');
  assert.equal(stageOf('Match payments'), 'Stage 2');
  assert.equal(stageOf('Draft the summary'), 'Stage 3');
  assert.equal(stageOf('Publish the report'), 'Stage 4', 'a ticket sits one stage after its latest dependency');
  const row = (title: string) => [...m.host.querySelectorAll('.hw-ticket')].find(r => text(r.querySelector('summary')).includes(title))!;
  assert.ok(row('Publish the report'), 'every ticket is on the board');
  assert.match(text(row('Publish the report').querySelector('summary')), /FIN-5/);
  assert.match(text(row('Publish the report')), /Blocked on FIN-3 Draft the summary \(running\)/);
  assert.match(text(row('Publish the report')), /Blocked on FIN-4 Review the ledger \(in review\)/);
  assert.match(text(row('Collect the invoices')), /Revision 4 · 2 evidence entries/);
  assert.match(text(row('Collect the invoices')), /npm test: 12 passed/);
  assert.match(text(row('Collect the invoices')), /Approved by Olivia Owner \(independent reviewer\)/, 'its own receipts are shown on the ticket');
  assert.equal(text(row('Collect the invoices')).includes('Lease expired'), false, 'another ticket\'s receipts are not');
  assert.match(text(row('Collect the invoices').querySelector('summary')), /finance-runner-1/, 'the owner is named');
  const lost = row('Archive the inputs');
  assert.match(text(lost.querySelector('summary')), /Needs input/, 'a ticket whose worker went silent asks for a person');
  assert.match(text(lost), /Worker lost, lease expired, completed work kept\. .*stopped reporting; it is retried automatically up to 3 attempts, then it needs a person/);
  await m.unmount();
});

// Spec: MUS-SPEC-13-1255C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1255c)
await check('Hosted work views stay out of other projects, carry no engine name and agree with each other', async () => {
  assert.equal(isHosted(work({capacity: undefined})), false, 'a project without server-stored tickets has no hosted views');
  assert.equal(isHosted(work()), true);
  const w = work();
  const m = await mount(<div><HostedWorkStrip work={w} projectId="p-fin" name="Finance" onShowTasks={noop} onChanged={noop}/><HostedBoard work={w} projectId="p-fin" name="Finance"/></div>);
  const all = text(m.host);
  assert.equal(/agensh/i.test(all), false, 'the engine is not named');
  assert.equal(/\bruns?\b/i.test(all.replace(/\bRunning\b/g, '')), false, 'there is no Runs surface or label');
  assert.equal(m.host.querySelectorAll('.hw-ticket').length, 6, 'the board lists every ticket');
  assert.match(text(m.host.querySelector('.hw-tile')), /2 of 6/, 'the strip counts the same tickets');
  assert.equal(m.host.querySelectorAll('button').length, 1, 'the only control is the link to the board: nothing without a backend');
  await m.unmount();
});

// Spec: MUS-SPEC-13-1310J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310j)
await check('Work that broke reads as not finished, says why and what to do, and is not counted as waiting for a review', async () => {
  const broke = (n: number, evidence: string[]) => task(n, `Broken ${n}`, 'review', {evidence});
  const w = work({tasks: {items: [...tasks, broke(7, ['Execution failed: Your credit balance is too low to access the API.']), broke(8, ['Execution failed: exit 1', 'Changes requested: Try again.', 'Execution failed: 429 rate limited']),
    broke(9, ['Aborted.']), broke(10, ['Execution refused: the sandbox could not start']), broke(11, ['Execution failed: exit 1', 'Changes requested: Try again.', 'Finding: a | b = 1'])], truncated: false}});
  const m = await mount(<div><HostedWorkStrip work={w} projectId="p-fin" name="Finance" onShowTasks={noop} onChanged={noop}/><HostedBoard work={w} projectId="p-fin" name="Finance"/></div>);
  const happening = text(m.host.querySelector('[aria-label="What is happening"]'));
  assert.match(happening, /Broken 7 did not finish: Your credit balance is too low to access the API\. A person has to choose Try again/);
  assert.match(happening, /Broken 8 did not finish: 429 rate limited\. A person/, 'only the latest attempt is quoted');
  assert.match(happening, /1 more ticket did not finish/); assert.match(happening, /2 tickets waiting for an independent review/, 'the ledger review and the ticket that worked the second time');
  const row = (title: string) => [...m.host.querySelectorAll('.hw-ticket')].find(r => text(r.querySelector('.hw-title')) === title)!;
  assert.match(text(row('Broken 9').querySelector('summary')), /Did not finish/); assert.match(text(row('Broken 9')), /It was stopped before it finished\. Open the ticket and choose Try again\./);
  assert.match(text(row('Broken 11').querySelector('summary')), /In review/i); assert.doesNotMatch(text(row('Broken 11')), /choose Try again/);
  assert.equal(/\bruns?\b/i.test(text(m.host)), false, 'still no run label');
  await m.unmount();
});
