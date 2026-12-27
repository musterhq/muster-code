import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyTemplate, previewTemplate, templateLines, validateTemplate } from '../src/shared/stage-templates.ts';

// Reusable stage templates: a named sequence of stages a person saves once and applies to the split form of their own projects.

// Spec: MUS-SPEC-13-1461A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1461a)
test('A stage template is checked before it is saved, previewed stage by stage, and applying it never replaces what was typed without asking', () => {
  const ok = validateTemplate({ name: '  Invoice check ', scope: 'team', stages: [{ name: 'Plan', tickets: ['List the checks'] }, { name: 'Checks', tickets: ['Invoices', 'Receipts'] }] });
  assert.ok(ok.ok);
  assert.equal(ok.template.name, 'Invoice check');
  for (const [bad, why] of [
    [{ name: '', scope: 'private', stages: [{ name: 'A', tickets: ['x'] }] }, /Name/],
    [{ name: 'N', scope: 'everyone', stages: [{ name: 'A', tickets: ['x'] }] }, /private or team/],
    [{ name: 'N', scope: 'private', stages: [] }, /at least one stage/],
    [{ name: 'N', scope: 'private', stages: [{ name: 'A', tickets: [] }] }, /Stage 1 .*ticket/],
    [{ name: 'N', scope: 'private', stages: [{ name: 'A:B', tickets: ['x'] }] }, /colon/],
    [{ name: 'N', scope: 'private', stages: [{ name: 'A', tickets: ['x'] }, { name: 'A', tickets: ['y'] }] }, /twice/],
  ] as const) { const r = validateTemplate(bad); assert.equal(r.ok, false); assert.match((r as { error: string }).error, why); }

  const t = ok.ok ? ok.template : null!;
  assert.equal(templateLines(t), 'Plan: List the checks\nChecks: Invoices\nChecks: Receipts');
  assert.deepEqual(previewTemplate(t), ['Stage 1, Plan: 1 ticket, starts first', 'Stage 2, Checks: 2 tickets side by side, after stage 1']);

  assert.deepEqual(applyTemplate('', t), { lines: templateLines(t), replaces: false });
  assert.deepEqual(applyTemplate('  \n', t), { lines: templateLines(t), replaces: false });
  assert.deepEqual(applyTemplate('My own line', t), { lines: templateLines(t), replaces: true });
  assert.deepEqual(applyTemplate(templateLines(t), t), { lines: templateLines(t), replaces: false });
});
