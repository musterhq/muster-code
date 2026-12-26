// The plan a project's lead writes, before anything is drawn (13-1310): which state it is in, what a person reads before applying, what it handed in, what comes next.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handedIn, nextStep, planRows, planState, planSummary, planTickets } from '../src/renderer/leadPlan.ts';
import { coordinatorBlockIndex, parseCoordinatorBlocks, type CoordinatorOp } from '../src/shared/domains/projects-protocol.ts';

const ops: CoordinatorOp[] = [
  { op: 'create', ref: 'a', title: 'Check invoices 1 to 25', acceptance: 'Every invoice matched', assignee: 'finance-runner-1', stage: 'Parallel checks' },
  { op: 'create', ref: 'b', title: 'Check invoices 26 to 50', stage: 'Parallel checks', priority: 1 },
  { op: 'create', title: 'Is the difference real?', review: true, dependsOn: ['a', 'b'] },
];
const name = (ref: string) => ref === '#7' ? '#7 “Collect the receipts”' : null;
const ticket = (n: number, state: string, over: object = {}) => ({ id: `t${n}`, title: `Ticket ${n}`, state, evidence: [], request: { id: 'coordinator:m1:0', position: n, total: 3, role: 'part' }, ...over }) as any;

// Spec: MUS-SPEC-13-1310L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310l)
test('A plan reads as who does what, in which order and what is checked, and its state is the server’s, with the tickets as the proof that it was applied', () => {
  const rows = planRows(ops, { hosted: true, mine: true, name });
  assert.deepEqual(rows.map(r => r.who), ['finance-runner-1', 'The worker with the least waiting', 'Someone who did none of the parts']);
  assert.deepEqual(rows.map(r => r.after), [null, null, 'Starts when every part above is approved']);
  assert.deepEqual([rows[1]!.urgent, rows[2]!.check, rows[0]!.check], ['High priority', true, false]);
  assert.equal(planSummary(rows, 0, 'ticket'), '3 tickets, 2 can start at the same time, 1 independent check');
  const chain = planRows([{ op: 'create', ref: 'x', title: 'First', dependsOn: ['#7'] }, { op: 'create', title: 'Second', owner: 'user', dependsOn: ['x', 'deadbeef99'] }], { hosted: true, mine: false, name });
  assert.equal(chain[0]!.after, 'Starts when #7 “Collect the receipts” is approved');
  assert.equal(chain[1]!.after, 'Starts when “First” and deadbeef99 are approved');
  assert.equal(chain[1]!.who, 'Whoever applies the plan'); assert.equal(planRows([{ op: 'create', title: 'T', owner: 'user' }], { hosted: true, mine: true, name })[0]!.who, 'You');
  // The desktop has no workers and no independent checker: an agent does it.
  assert.deepEqual(planRows(ops, { hosted: false, mine: true, name }).map(r => [r.who, r.check]), [['An agent', false], ['An agent', false], ['An agent', false]]);

  const at = (over: object) => planState({ closed: true, running: false, tickets: 0, reread: true, ...over });
  assert.equal(at({ closed: false, running: true }), 'writing'); assert.equal(at({ closed: false }), 'cut');
  assert.equal(at({ running: true }), 'waiting'); assert.equal(at({ reread: false }), 'waiting', 'it is not called old before the server was asked again');
  assert.equal(at({}), 'old'); assert.equal(at({ proposal: { state: 'pending' } }), 'pending'); assert.equal(at({ proposal: { state: 'invalid' } }), 'invalid');
  assert.equal(at({ proposal: { state: 'pending' }, tickets: 2 }), 'applied', 'tickets carrying the plan mean it was applied, whatever the conversation recorded');
  assert.deepEqual(planTickets([ticket(2, 'todo'), ticket(1, 'todo'), ticket(3, 'todo', { request: { id: 'coordinator:m1:1', position: 1, total: 1, role: 'part' } })], 'm1:0').map(t => t.id), ['t1', 't2'], 'a second plan in the same message has its own tickets');

  // The card and the server count the blocks of a message the same way, also around one that cannot be read.
  const message = 'First:\n```muster-tasks\n[{"op":"create","title":"A"}]\n```\nor\n```muster-tasks\nnot json\n```\nor\n```muster-tasks\n[{"op":"create","title":"C"}]\n```\n';
  const starts = message.split('```muster-tasks').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('```muster-tasks').length);
  assert.deepEqual(starts.map(s => coordinatorBlockIndex(message, s)), [0, 1, 2]);
  const blocks = parseCoordinatorBlocks(message); assert.equal(blocks.length, 3); assert.ok(blocks[1]!.error); assert.equal((blocks[2]!.ops[0] as { title: string }).title, 'C');
});

// Spec: MUS-SPEC-13-1310M (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310m)
test('What a ticket handed in is its findings, shortest useful form, and the next step names what a person has to do first', () => {
  assert.deepEqual(handedIn({ evidence: ['The command exited normally.', 'Finding: receipts.csv | received = 46', 'Finding: invoices.csv | billed = 50', 'long log'] }), { lines: ['receipts.csv: received 46', 'invoices.csv: billed 50'], more: 0 });
  assert.deepEqual(handedIn({ evidence: ['The command exited normally.', 'Matched 25 of 25', 'and a log'] }), { lines: ['Matched 25 of 25'], more: 0 });
  assert.deepEqual(handedIn({ evidence: ['Finding: a | b = 1', 'Changes requested: check again', 'Finding: a | b = 2'] }).lines, ['a: b 2'], 'what was sent back is not shown as the result');
  assert.equal(handedIn({ evidence: [1, 2, 3, 4, 5].map(i => `Finding: f | k${i} = ${i}`) }).more, 2);
  assert.ok(handedIn({ evidence: ['x'.repeat(2000)] }).lines[0]!.length <= 220);

  const free = { runPaused: false, budget: { limitUsd: 5, usedUsd: 1, reached: false, since: '' } }, label = (t: { id: string }) => t.id, broke = (t: { evidence: string[] }) => t.evidence.includes('broke');
  const next = (list: any[], c: object = {}) => nextStep(list, broke, { ...free, ...c }, label);
  assert.equal(next([ticket(1, 'running'), ticket(2, 'todo')]), null, 'nothing to do while work goes on');
  assert.match(next([ticket(1, 'review'), ticket(2, 'todo')])!.text, /^t1 is waiting for a person to check and approve/);
  assert.match(next([ticket(1, 'review'), ticket(2, 'review', { evidence: ['broke'] })])!.text, /^t2 did not finish/, 'work that broke comes before work to approve');
  const torn = next([ticket(1, 'review', { evidence: ['broke'] }), ticket(2, 'review', { conflicts: [{}] })])!; assert.match(torn.text, /^t2 has findings that disagree/); assert.equal(torn.ticket!.id, 't2');
  assert.match(next([ticket(1, 'todo')], { budget: { ...free.budget, reached: true } })!.text, /budget is used up/); assert.match(next([ticket(1, 'todo')], { runPaused: true })!.text, /paused/);
  assert.equal(next([ticket(1, 'verified'), ticket(2, 'cancelled')], { runPaused: true }), null, 'a plan that is done asks for nothing');
});
