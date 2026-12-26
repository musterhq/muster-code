import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comparePlans, parseSplitLines, stageSizes } from '../src/shared/plan-compare.ts';

// Compare execution plans (concept: comparePlans()): what a split would take with one agent, with the team as written and with every slot the
// project allows, from the project's own measured run time and cost. An estimate from medians, never presented as a forecast.

const history = (tickets: number, medianRunMs: number | null = 60_000, medianRunUsd: number | null = 0.25) => ({ tickets, medianRunMs, medianRunUsd });

// Spec: MUS-SPEC-13-1440B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1440b)
test("Compare execution plans estimates a single agent, the split as written and an adaptive team from the project's measured run time and cost and its worker slots, and says when there is not enough history", () => {
  // The split form's own lines: a stage name before a colon; the same stage runs side by side, each stage after the one above it.
  const parts = parseSplitLines('Plan: List the checks\nChecks: Invoices 1 to 25\nChecks: Invoices 26 to 50\nChecks: Receipts\nDraft: Write the reconciliation\n\n');
  assert.deepEqual(parts.map(p => [p.title, p.stage ?? null, p.after ?? []]), [
    ['List the checks', 'Plan', []], ['Invoices 1 to 25', 'Checks', [0]], ['Invoices 26 to 50', 'Checks', [0]], ['Receipts', 'Checks', [0]], ['Write the reconciliation', 'Draft', [1, 2, 3]]]);
  assert.deepEqual(stageSizes(parts), [1, 3, 1]);
  // Lines without a stage each wait for the one above, like the form has always done.
  assert.deepEqual(stageSizes(parseSplitLines('One\nTwo\nThree')), [1, 1, 1]);

  // 5 tickets + the challenge, 1 slot of 2 in use: one agent takes 6 runs; the team takes 1 + 3 + 1 + 1 = 6 runs; all 2 slots: 1 + 2 + 1 + 1 = 5.
  const r = comparePlans({ stages: [1, 3, 1], challenge: true, slots: 1, projectSlots: 2, history: history(12) });
  assert.ok(r.ok);
  assert.equal(r.tickets, 6); assert.equal(r.basis, 12);
  assert.deepEqual(r.plans.map(p => [p.key, p.wallMs, p.costUsd, p.same ?? false]), [
    ['single', 6 * 60_000, 1.5, false], ['fixed', 6 * 60_000, 1.5, false], ['adaptive', 5 * 60_000, 1.5, false]]);
  assert.match(r.plans[0]!.how, /one after another/);
  assert.match(r.plans[2]!.how, /2 worker slots/);

  // Already at every slot the project allows: the adaptive team is the same and says so.
  const atCap = comparePlans({ stages: [1, 3, 1], challenge: false, slots: 2, projectSlots: 2, history: history(5) });
  assert.ok(atCap.ok);
  assert.deepEqual(atCap.plans.map(p => [p.key, p.wallMs]), [['single', 5 * 60_000], ['fixed', 4 * 60_000], ['adaptive', 4 * 60_000]]);
  assert.equal(atCap.plans[2]!.same, true);
  assert.match(atCap.plans[2]!.how, /already uses all 2/);

  // No worker on the project yet: the team still estimates with one slot rather than dividing by zero.
  const none = comparePlans({ stages: [2], challenge: false, slots: 0, projectSlots: 2, history: history(3) });
  assert.ok(none.ok); assert.deepEqual(none.plans.map(p => p.wallMs), [120_000, 120_000, 60_000]);

  // Workers that reported time but no cost: the time is estimated, the cost is not invented.
  const noCost = comparePlans({ stages: [2], challenge: false, slots: 2, projectSlots: 2, history: history(4, 30_000, null) });
  assert.ok(noCost.ok); assert.deepEqual(noCost.plans.map(p => p.costUsd), [null, null, null]);

  // Fewer than 3 finished tickets: no estimate, only how many more are needed.
  assert.deepEqual(comparePlans({ stages: [1, 3, 1], challenge: true, slots: 1, projectSlots: 2, history: history(2) }), { ok: false, tickets: 6, basis: 2, need: 1 });
  // Nothing typed yet: nothing to compare.
  assert.deepEqual(comparePlans({ stages: [], challenge: true, slots: 1, projectSlots: 2, history: history(12) }), { ok: false, tickets: 0, basis: 12, need: 0 });
});
