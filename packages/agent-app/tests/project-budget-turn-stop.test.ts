/** #1226: the project budget stop reaches a run that is already going, not only the next start. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wave1, until } from './wave1-harness.ts';

// Spec: MUS-SPEC-12-1226A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1226a)
test('a running project task stops mid-run once its reported spend reaches the project budget', async t => {
  const h = await wave1(t);
  const cto = await h.member('CTO');
  await h.s.invoke('project.team.settings.set', { projectId: h.project.id, monthlyBudgetTokens: 1000 });
  // W1-SLOW reports 1,500 tokens at once, then keeps working for 20 s unless it is stopped.
  const a = await h.addTask('Long build W1-SLOW', { kind: 'agent', id: cto.id });
  const run = await h.start(a.id);
  const started = Date.now();
  const state = await h.settled(a.id);
  assert.ok(Date.now() - started < 8000, 'the run was stopped, not left to finish');
  assert.equal(state, 'blocked');
  const reason = 'Stopped: this project reached its monthly budget (1,500 tokens of 1,000 tokens) while this run was working. The work so far is kept. Raise the budget in the project’s Budget tab, then run it again.';
  assert.equal((await h.task(a.id)).runError, reason, 'the task says why it stopped');
  const notice = await until(async () => (await h.s.invoke('chat.timeline', { id: run.chatId! })).items.find(i => i.kind === 'notice' && i.data?.kind === 'budget-stop'), 'the chat notice');
  assert.equal(notice.text, reason, 'the run’s chat shows the same words');
  assert.ok((await h.activity('task.budget-exceeded')).some(x => /Long build W1-SLOW/.test(x.summary) && /monthly budget/.test(x.summary)), 'the activity log says why');
  assert.equal((await h.gov()).breakers.filter(b => b.kind === 'budget' && b.state === 'open').length, 1, 'one budget incident');
  await h.idle(400);
  assert.equal(h.calls.filter(c => c.chatId === run.chatId).length, 1, 'no continuation or retry starts after the stop');
  const b = await h.addTask('Second', { kind: 'agent', id: cto.id }); const cur = await h.task(b.id);
  await assert.rejects(h.s.invoke('project.tasks.dispatch', { projectId: h.project.id, id: b.id, revision: cur.revision }), /reached its monthly budget/);
});
