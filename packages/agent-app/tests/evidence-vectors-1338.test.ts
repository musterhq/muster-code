import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assertConsistentEvidence, unverifiedEvidence } from '../src/runtime/task-evidence.ts';

type Case = { text: string; tests: boolean; unverified: boolean; why: string };
const { cases } = JSON.parse(readFileSync(new URL('../../../integrations/frappe/muster_enterprise/tests/fixtures/evidence_vectors.json', import.meta.url), 'utf8')) as { cases: Case[] };

// Spec: MUS-SPEC-13-1338I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338i)
test('the TypeScript evidence checker gives the expected answer for every shared case', () => {
  assert.ok(cases.length > 30);
  for (const item of cases) {
    assert.equal(unverifiedEvidence(item.text, item.tests), item.unverified, `${item.why}: ${JSON.stringify(item.text)}`);
    if (item.unverified) assert.throws(() => assertConsistentEvidence(item.text, item.tests), /successful evidence/);
    else assert.doesNotThrow(() => assertConsistentEvidence(item.text, item.tests));
  }
});
