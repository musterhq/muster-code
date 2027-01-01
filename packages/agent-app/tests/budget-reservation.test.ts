/** F05 (c), #1241: a team request reserves its budget before parallel agents start, and no agent run spends past it. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { wave1, until, type Wave1 } from './wave1-harness.ts';
import { BudgetReservations } from '../src/runtime/governance/budget-reservation.ts';

/** One ordinary agent run so the project has a run history (the scripted turn spends 1,500 tokens), then a 5,000-token budget: 3,500 free, room for 2 runs, not 3. */
async function budgetForTwo(h: Wave1) {
  const projectId = h.project.id;
  const warm = await h.member('Warmup');
  const first = await h.addTask('Warm up', { kind: 'agent', id: warm.id });
  await h.start(first.id); await h.settled(first.id);
  await h.s.invoke('project.team.settings.set', { projectId, monthlyBudgetTokens: 5000 });
  const a = await h.member('Alex'), b = await h.member('Robin'), c = await h.member('Sam');
  const chat = await h.s.invoke('chat.create', { projectId, folderId: h.folder.id });
  return { projectId, chatId: chat.id, memberIds: [a.id, b.id, c.id], before: h.calls.length };
}
const spent = async (h: Wave1) => (await h.s.invoke('paperclip.dashboard', { projectId: h.project.id })).spend.tokens;
const teamCalls = (h: Wave1, before: number) => h.calls.slice(before).filter(c => c.turn === 1);
/** Every task of a request has left todo and running. */
const allSettled = (h: Wave1, ids: string[]) => until(async () => {
  const s = await Promise.all(ids.map(id => h.state(id)));
  return s.every(x => x && !['todo', 'running', 'needs-input'].includes(x)) ? s : false;
}, 'every task of the request to settle', 20_000);

// Spec: MUS-SPEC-12-1241A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1241a)
test('three parallel agents with a budget for two: the request asks first, and within budget the third waits and never overspends', async t => {
  const h = await wave1(t);
  const { projectId, chatId, memberIds, before } = await budgetForTwo(h);
  const msg = { projectId, chatId, requestId: 'three-agents', text: '@Alex @Robin @Sam Check totals', memberIds };
  // The estimate is shown before anything starts.
  const { ask } = await h.s.invoke('project.budget.check', { projectId, runs: 3 });
  assert.ok(ask, 'three runs do not fit');
  assert.equal(ask.unit, 'tokens'); assert.equal(ask.perRun, 1500); assert.equal(ask.need, 4500); assert.equal(ask.free, 3500); assert.equal(ask.fits, 2);
  // Sending without a choice starts nothing and says why, in the existing error notice.
  await assert.rejects(h.s.invoke('project.team.message', msg), /needs about 4,500 tokens[\s\S]*3,500 tokens of its budget free\. Send it to fewer agents, or raise the monthly budget/);
  assert.equal((await h.work()).tasks.items.length, 1, 'no task was made');
  assert.equal(h.calls.length, before, 'no agent ran');
  // Run within budget: two run, the third waits for what is left and is then blocked with the reason.
  const result = await h.s.invoke('project.team.message', { ...msg, budget: 'smaller' });
  assert.equal(result.tasks.length, 3);
  const states = await allSettled(h, result.tasks);
  assert.equal(teamCalls(h, before).length, 2, 'only two agents ran');
  assert.equal(states.filter(s => s === 'blocked').length, 1, 'the third did not start');
  const blocked = await h.task(result.tasks[states.indexOf('blocked')]!);
  assert.match(blocked.runError ?? '', /budget reserved for this team request ran out/);
  const total = await spent(h);
  assert.ok(total <= 5000, `no overspend: ${total} of 5,000 tokens`);
  // The reservation is released once the request is done: nothing is held for it any more.
  const after = await h.s.invoke('project.budget.check', { projectId, runs: 1 });
  assert.equal(after.ask?.held, 0, 'nothing is still held');
  assert.equal(after.ask?.free, 5000 - total, 'everything not spent is free again');
  assert.ok((await h.activity()).some(a => a.kind === 'task.budget-released'), 'the release is in the activity log');
});

// Spec: MUS-SPEC-12-1241B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1241b)
test('run anyway reserves for every agent, all of them run, and the choice is recorded', async t => {
  const h = await wave1(t);
  const { projectId, chatId, memberIds, before } = await budgetForTwo(h);
  const result = await h.s.invoke('project.team.message', { projectId, chatId, requestId: 'anyway', text: '@Alex @Robin @Sam Check totals', memberIds, budget: 'anyway' });
  await allSettled(h, result.tasks);
  assert.equal(teamCalls(h, before).length, 3, 'all three ran by choice');
  assert.ok((await h.activity()).some(a => /over its budget by choice|Reserved .* for 3 agent runs/i.test(a.summary)), 'the reservation is in the activity log');
});

// Spec: MUS-SPEC-12-1241C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1241c)
test('parallel draws on a reservation for two: two start, the third waits, and money held is not free for other starts', async () => {
  const db = new DatabaseSync(':memory:');
  const r = new BudgetReservations(db, () => 0);
  const spend = new Map<string, number>(), spendOf = (chatId: string) => spend.get(chatId) ?? 0;
  const res = r.create({ projectId: 'p', unit: 'usd', perRun: 5, amount: 10, override: false, taskIds: ['a', 'b', 'c'] })!;
  // Three starts race; each takes its share synchronously.
  const draws = await Promise.all(['a', 'b', 'c'].map(async id => { await null; return r.draw(id, spendOf); }));
  assert.deepEqual(draws.map(d => d.ok), [true, true, false]);
  assert.equal((draws[2] as { exhausted: boolean }).exhausted, false, 'the third waits while the others run');
  r.bind('a', 'chat-a'); r.bind('b', 'chat-b');
  assert.equal(r.held('p', spendOf), 10, 'the whole reservation is held while nothing is spent');
  spend.set('chat-a', 4.2); r.finish('chat-a');
  assert.equal(r.draw('c', spendOf).ok, false, 'A left $0.80 and B still holds $5: not enough for C');
  spend.set('chat-b', 4.6); r.finish('chat-b');
  const last = r.draw('c', spendOf);
  assert.equal(last.ok, false); assert.equal((last as { exhausted: boolean }).exhausted, true, 'nothing is running: C is out of budget, not waiting');
  assert.ok(Math.abs(r.held('p', spendOf) - 1.2) < 1e-9, 'only the unspent $1.20 is still held');
  assert.equal(r.sweep('p', id => id === 'c').length, 0, 'kept while a task can still start');
  assert.deepEqual(r.sweep('p', () => false).map(x => x.id), [res.id], 'released when the request is done');
  assert.equal(r.held('p', spendOf), 0);
  db.close();
});
