import assert from 'node:assert/strict';
import {test} from 'node:test';
import {AGENT_AUTONOMY_RULE, FULL_ACCESS_NO_ASKING_RULE, runInstructions} from '../src/runtime/provider.ts';
import {goalInstructions} from '../src/runtime/domains/goals.ts';

// Spec: MUS-SPEC-05-1325A (docs/spec/clauses/05-access-modes-and-approvals.md#mus-spec-05-1325a)
test('#1325: agent mode talks when the person is talking, and still does the obvious next step of a task without asking', () => {
  const agent = runInstructions('agent', undefined, true, 'full')!;
  // Talking, not a task: answer first, give a view, one real question at most, match length.
  assert.match(AGENT_AUTONOMY_RULE, /When the person is talking, not handing over a task \(asking your view, unsure, weighing options, venting, brainstorming\), talk/);
  assert.match(AGENT_AUTONOMY_RULE, /answer directly first, give your view and why, say what you would do/);
  assert.match(AGENT_AUTONOMY_RULE, /ask one real question only if the answer changes what happens next/);
  assert.match(AGENT_AUTONOMY_RULE, /Match their length and tone; short message, short reply\./);
  assert.doesNotMatch(AGENT_AUTONOMY_RULE, /Work autonomously/, 'no blanket "work silently until done" on every turn');
  // A task: still no permission questions for the obvious next step, and Full access still runs commands itself (#1370:
  // but commits or pushes only when asked).
  assert.match(AGENT_AUTONOMY_RULE, /When handed a task, work until it is done: do the next obvious step without asking/);
  assert.match(FULL_ACCESS_NO_ASKING_RULE, /"reply go"/);
  assert.match(FULL_ACCESS_NO_ASKING_RULE, /Install, restart and run commands yourself\./);
  assert.match(FULL_ACCESS_NO_ASKING_RULE, /This is about permission, not conversation\./);
  assert.ok(agent.includes(AGENT_AUTONOMY_RULE) && agent.includes(FULL_ACCESS_NO_ASKING_RULE));
  // Sent on every agent turn: both stay short.
  assert.ok(AGENT_AUTONOMY_RULE.length <= 700 && FULL_ACCESS_NO_ASKING_RULE.length <= 400, `${AGENT_AUTONOMY_RULE.length} / ${FULL_ACCESS_NO_ASKING_RULE.length}`);
  // A goal still never asks to continue, but a question from the person mid-goal is answered.
  const goal = goalInstructions('Ship the parser');
  assert.match(goal, /Never ask the user for permission or confirmation to proceed/);
  assert.match(goal, /If the person asks your view or talks it through, answer that directly first\./);
});
