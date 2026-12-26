// The plan in the lead's conversation, where it is written (13-1310): read it, apply or dismiss it by role, and follow its tickets there to the approved result.
// linkedom DOM, the real message renderer, store and role rules; the server is a stub that answers with the shapes `project.work` returns.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';

const {parseHTML} = createRequire(import.meta.url)('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true, window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node,
  CustomEvent: window.CustomEvent, Event: window.Event, localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0), cancelAnimationFrame: clearTimeout});
Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {platform: 'MacIntel', userAgent: 'linkedom'}});
const React = await import('react');
const {createRoot} = await import('react-dom/client');
const {act} = await import('react');
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const settle = async (ms = 60) => { await act(async () => { await delay(ms); }); };
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();

const W1 = 'svc-w1', W2 = 'svc-w2';
const PLAN = [{op: 'create', ref: 'a', title: 'Check invoices 1 to 25', acceptance: 'Every invoice has a receipt or is listed.', assignee: 'finance-runner-1', stage: 'Parallel checks'},
  {op: 'create', ref: 'b', title: 'Check invoices 26 to 50', assignee: 'finance-checker-2', stage: 'Parallel checks'}, {op: 'create', title: 'Is the gap of 4 real?', review: true}];
const block = (ops: unknown) => `\`\`\`muster-tasks\n${JSON.stringify(ops)}\n\`\`\``;
const MESSAGE = `Two checks at the same time, then someone else verifies.\n\n${block(PLAN)}\n`;
const listeners = new Set<(e: any) => void>();
const emit = async (e: any) => { await act(async () => { for (const l of [...listeners]) l(e); await delay(30); }); };
const proposal = (state: string, over: object = {}) => ({key: 'm1:0', itemId: 'm1', createdAt: iso(6e4), ops: PLAN, request: 'Why were 50 billed and 46 received?', state, ...over});
const ticket = (n: number, state: string, owner: string, over: object = {}) => ({id: `t${n}`, projectId: 'p-fin', title: (PLAN[n - 1] as any).title, state, status: state, seq: 10 + n, dependencies: n === 3 ? ['t1', 't2'] : [], acceptance: '', evidence: [] as string[],
  revision: 2, owner: {kind: 'agent', id: owner}, priority: 'normal', artifacts: [], attempts: [], verification: null, ready: n !== 3, verificationStale: false, waitingChatId: null, createdAt: iso(9e5), updatedAt: iso(1e5),
  request: {id: 'coordinator:m1:0', title: 'Why were 50 billed and 46 received?', by: 'erin', position: n, total: 3, role: n === 3 ? 'challenge' : 'part', stage: n === 3 ? 'Independent check' : 'Parallel checks'}, ...over});
const capacity = (over: object = {}) => ({limit: 2, projectLimit: 2, workerSlots: 2, inUse: 0, paused: false, runPaused: false, waiting: 0, waitingFor: null,
  workers: [{id: 'w1', serviceUserId: W1, name: 'finance-runner-1', paused: false, maxActive: 1, lastSeen: iso(1e3)}, {id: 'w2', serviceUserId: W2, name: 'finance-checker-2', paused: false, maxActive: 1, lastSeen: iso(1e3)}],
  running: [], lost: [], cost: {usd: 0, synthetic: true}, budget: {limitUsd: 5, usedUsd: 0, reached: false, since: iso(1e8)}, outcome: {}, you: {canControl: true, canEdit: true}, ...over});
const server = {role: 'admin' as string, project: 'owner' as string, tasks: [] as any[], proposals: [] as any[], cap: {} as object | null, chat: 'lead', seq: 1, status: 'idle', calls: [] as {command: string; input: any}[], fail: '', reads: 0};
const board = () => ({tasks: {items: server.tasks, truncated: false}, decisions: {items: [], truncated: false}, activity: {items: [], truncated: false}, scheduler: {}, instructions: {}, context: {}, dispatching: [],
  coordinator: {chatId: server.chat, proposals: server.proposals}, eventSeq: server.seq, ...(server.cap ? {capacity: capacity(server.cap)} : {})});
const snapshot = () => ({version: server.seq, folders: [], projects: [{id: 'p-fin', name: 'Finance', goal: '', folderIds: []}], chats: [{id: 'lead', title: 'Coordinator · Finance', projectId: 'p-fin', status: server.status, updatedAt: iso(0), createdAt: iso(1e6), folderId: null}, {id: 'plain', title: 'Notes', status: 'idle', updatedAt: iso(0), createdAt: iso(1e6), folderId: null}]});
(window as any).muster = {host: 'web', ready: Promise.resolve(), info: () => ({user: {id: 'me', role: server.role}}), subscribe: (l: (e: any) => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  async invoke(command: string, input: any) {
    if (command === 'app.snapshot') return snapshot();
    if (command === 'project.team.settings') return {requireHireApproval: false, keyPrefix: 'FIN', monthlyBudgetUsd: 5, monthlyBudgetTokens: null};
    if (command === 'server.projects.mine') return [{id: 'p-fin', role: server.project}];
    if (command === 'project.work') { server.reads++; return board(); }
    if (command === 'project.coordinator.apply' || command === 'project.coordinator.dismiss' || command === 'project.coordinator.start') {
      server.calls.push({command, input}); if (server.fail) throw new Error(server.fail);
      if (command.endsWith('apply')) { server.proposals = [proposal('applied')]; server.tasks = [ticket(1, 'todo', W1), ticket(2, 'todo', W2), ticket(3, 'todo', W2, {ready: false})]; }
      if (command.endsWith('dismiss')) server.proposals = [proposal('dismissed')];
      return command.endsWith('start') ? {chatId: 'lead'} : {applied: 3, projectId: 'p-fin'};
    }
    return undefined;
  }};
(window as any).musterServer = (window as any).muster;

const {boot} = await import('../src/renderer/store');
const {refreshServerRole, resetServerRole} = await import('../src/renderer/serverRole');
const {MessageBody} = await import('../src/renderer/components/MessageBody');
const {LeadPanel} = await import('../src/renderer/components/LeadPlan');
const {hubRoute} = await import('../src/renderer/hubStore');
await act(async () => { await boot(); });
const as = async (role: string, project: string) => { server.role = role; server.project = project; resetServerRole(); await act(async () => { await refreshServerRole(); }); };
const change = async () => { server.seq++; await emit({type: 'projectChanged', projectId: 'p-fin', taskId: '', seq: server.seq}); await settle(); };
const host = document.getElementById('root')!;
const mount = async (node: React.ReactElement) => { const root = createRoot(host); await act(async () => { root.render(node); }); await settle(150); return {draw: async (n: React.ReactElement) => { await act(async () => { root.render(n); }); await settle(); }, unmount: async () => { await act(async () => root.unmount()); }}; };
const say = (body: string, item = 'm1', chat = 'lead') => <MessageBody text={body} chatId={chat} itemId={item}/>;
const card = () => host.querySelector('.lead-plan'), rows = () => [...host.querySelectorAll('.lead-plan-list > li')];
const button = (label: RegExp) => [...host.querySelectorAll('button')].find(b => label.test(text(b)));
const click = async (el: Element | undefined | null) => { assert.ok(el, 'the button is there'); await act(async () => { el!.dispatchEvent(new window.Event('click', {bubbles: true})); await delay(40); }); await settle(); };
const reset = (over: Partial<typeof server> = {}) => Object.assign(server, {tasks: [], proposals: [proposal('pending')], cap: {}, chat: 'lead', status: 'idle', calls: [], fail: ''}, over);

// Spec: MUS-SPEC-13-1310N (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310n)
await check('The owner reads the plan in the conversation, applies it there and follows the same tickets to the approved result', async () => {
  reset(); await as('member', 'owner'); const m = await mount(say(MESSAGE));
  assert.ok(card(), 'the plan is a card'); assert.doesNotMatch(text(host), /"op"|muster-tasks/, 'no JSON is shown');
  assert.match(text(host), /Two checks at the same time, then someone else verifies/, 'what the lead said stays');
  assert.match(text(card()), /3 tickets, 2 can start at the same time, 1 independent check/); assert.match(text(card()), /Waiting for approval/);
  assert.deepEqual(rows().map(r => text(r.querySelector('.lead-plan-meta'))), ['finance-runner-1 · Parallel checks', 'finance-checker-2 · Parallel checks', 'Someone who did none of the parts · Starts when every part above is approved']);
  await click(button(/^Apply plan$/));
  assert.deepEqual(server.calls, [{command: 'project.coordinator.apply', input: {projectId: 'p-fin', key: 'm1:0'}}]);
  assert.equal(button(/Apply|Dismiss/), undefined, 'nothing is left to decide'); assert.match(text(card()), /0 of 3 approved/); assert.match(text(rows()[0]!), /FIN-11.*Check invoices 1 to 25/);
  assert.match(text(rows()[2]!), /Independent check/); assert.match(text(rows()[2]!), /FIN-11|FIN-12|blocked|waits/i, 'the check says what it waits for');

  server.tasks = [ticket(1, 'review', W1, {evidence: ['Finding: invoices.csv | billed = 50']}), ticket(2, 'running', W2), ticket(3, 'todo', W2, {ready: false})];
  server.cap = {running: [{taskId: 't2', title: 'x', worker: 'finance-checker-2', accepted: true, expiresAt: iso(-6e4)}]}; await change();
  assert.match(text(rows()[0]!), /Handed in, not approved yet.*invoices\.csv: billed 50/); assert.match(text(rows()[1]!), /working on it now/);
  assert.match(text(host.querySelector('.lead-plan-next')), /FIN-11 is waiting for a person to check and approve/);
  await click(button(/^Open FIN-11$/)); assert.deepEqual([hubRoute().page, hubRoute().arg], ['task', 't1'], 'the next step opens the ticket');

  server.cap = {}; server.tasks = [ticket(1, 'verified', W1, {evidence: ['Finding: invoices.csv | billed = 50']}), ticket(2, 'verified', W2, {evidence: ['Finding: receipts.csv | received = 46']}), ticket(3, 'verified', W2, {evidence: ['Finding: gap | missing = 4']})]; await change();
  assert.match(text(card()), /3 of 3 approved/); assert.match(text(rows()[2]!), /Result.*gap: missing 4/); assert.match(text(host.querySelector('.lead-plan-next')), /Done\. A person approved every ticket/);
  assert.doesNotMatch(text(card()), /\bruns?\b|agensh/i);
  await m.unmount();
});

// Spec: MUS-SPEC-13-1310O (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310o)
await check('An editor may dismiss but not apply, a viewer only reads, both are told why, and a refusal is said on the card', async () => {
  reset(); await as('member', 'editor'); let m = await mount(say(MESSAGE));
  assert.equal(button(/^Apply plan$/)!.getAttribute('aria-disabled'), 'true'); assert.match(text(card()), /Only the project's owner or an admin can apply a plan/);
  await click(button(/^Apply plan$/)); assert.equal(server.calls.length, 0, 'a control that is off sends nothing');
  await click(button(/^Dismiss$/)); assert.equal(server.calls[0]!.command, 'project.coordinator.dismiss'); assert.match(text(card()), /Dismissed.*Nothing was created/); await m.unmount();

  reset(); await as('member', 'viewer'); m = await mount(say(MESSAGE));
  assert.equal(button(/^Apply plan$/)!.getAttribute('aria-disabled'), 'true'); assert.equal(button(/^Dismiss$/)!.getAttribute('aria-disabled'), 'true');
  await click(button(/^Dismiss$/)); assert.deepEqual(server.calls, []); assert.match(text(card()), /view-only access/); assert.equal(rows().length, 3, 'a viewer still reads the plan'); await m.unmount();

  reset({fail: 'Nobody can check the parts: every worker does one of them. Add a worker, or name a person.'}); await as('admin', 'owner'); m = await mount(say(MESSAGE));
  await click(button(/^Apply plan$/)); assert.match(text(host.querySelector('[role="alert"]')), /Nobody can check the parts/); assert.ok(button(/^Apply plan$/), 'it can be tried again'); await m.unmount();

  reset({cap: {budget: {limitUsd: 5, usedUsd: 5, reached: true, since: iso(1e8)}}}); m = await mount(say(MESSAGE)); assert.match(text(card()), /budget is used up.*nothing starts until a person raises it/); await m.unmount();
});

// Spec: MUS-SPEC-13-1310P (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310p)
await check('A plan being written, cut off, unreadable or too old is said in words with nothing to press, and the same block outside the lead’s conversation stays code', async () => {
  reset({proposals: [], status: 'running'}); await as('admin', 'owner'); await emit({type: 'snapshot', snapshot: snapshot()});
  const half = MESSAGE.slice(0, MESSAGE.indexOf('finance-checker-2')); let m = await mount(say(half, 'm2'));
  assert.match(text(card()), /The lead is writing the plan/); assert.doesNotMatch(text(host), /"op"/); assert.equal(button(/Apply/), undefined);
  await m.draw(say(MESSAGE, 'm2')); assert.match(text(card()), /as soon as the lead has finished its message/); assert.equal(button(/Apply/), undefined, 'a person cannot apply what the server does not hold'); assert.equal(rows().length, 3);
  server.proposals = [proposal('pending', {key: 'm2:0', itemId: 'm2'})]; server.status = 'idle'; await emit({type: 'snapshot', snapshot: snapshot()}); await change(); assert.ok(button(/^Apply plan$/), 'it can be applied when the lead is done'); await m.unmount();

  server.proposals = []; m = await mount(say(half, 'm3')); assert.match(text(card()), /stopped in the middle of this plan, so there is nothing to apply/); await m.unmount();
  server.proposals = [proposal('invalid', {key: 'm4:0', itemId: 'm4', ops: [], error: 'The task list is not valid JSON.'})]; m = await mount(say(`${block([]).replace('[]', '[oops')}\n`, 'm4')); assert.match(text(card()), /not valid JSON\. Nothing was changed/); assert.equal(button(/Apply/), undefined); await m.unmount();

  server.proposals = []; const before = server.reads; m = await mount(say(MESSAGE, 'm5')); assert.match(text(card()), /no longer open for a decision/); const once = server.reads; await m.unmount();
  m = await mount(say(MESSAGE, 'm5')); await m.unmount(); assert.ok(once - before <= 2 && server.reads - once <= 1, `an old plan costs one extra read, not one each time (${once - before}, ${server.reads - once})`);

  m = await mount(say(MESSAGE, 'm6', 'plain')); assert.equal(card(), null); assert.match(text(host), /"op"/, 'a chat that is not the lead’s shows the code it holds'); await m.unmount();
  server.chat = 'another'; server.seq++; m = await mount(say(MESSAGE, 'm6')); await change(); assert.equal(card(), null, 'a chat of the project that is not its lead’s shows the code'); await m.unmount(); server.chat = 'lead'; server.seq++;
});

// Spec: MUS-SPEC-13-1310Q (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310q)
await check('The Dashboard opens the lead’s conversation by role and shows the newest plan that waits, and a desktop project’s applied plan says so', async () => {
  const opened: string[] = [], panel = () => <LeadPanel projectId="p-fin" name="Finance" work={board() as any} archived={false} onOpenChat={id => opened.push(id)} onChanged={() => undefined}/>;
  reset({proposals: [proposal('pending', {createdAt: iso(9e6), key: 'm0:0'}), proposal('pending')]}); await as('member', 'editor'); let m = await mount(panel());
  assert.match(text(host), /2 plans wait for a decision, newest 1m ago/); assert.match(text(card()), /For “Why were 50 billed and 46 received\?”/); assert.equal(host.querySelectorAll('.lead-plan').length, 1);
  await click(button(/^Talk to the lead$/)); assert.deepEqual(opened, ['lead']); assert.equal(server.calls[0]!.command, 'project.coordinator.start'); await m.unmount();

  reset({proposals: []}); await as('member', 'viewer'); m = await mount(panel()); await click(button(/^Read the conversation$/)); assert.deepEqual([opened.length, server.calls.length], [2, 0], 'a viewer opens it without starting anything'); await m.unmount();
  reset({proposals: [], chat: null as any}); m = await mount(panel()); assert.equal(button(/Read the conversation|Talk to the lead/)!.getAttribute('aria-disabled'), 'true'); assert.match(text(host), /view-only access to this project, so you cannot write to the lead/); await m.unmount();

  reset({cap: null, proposals: [proposal('applied')]}); server.seq++; await as('admin', 'owner'); m = await mount(say(MESSAGE)); await change(); assert.match(text(card()), /3 tasks/); assert.match(text(card()), /These changes were made/); await m.unmount();
});
process.exit(process.exitCode ?? 0);
