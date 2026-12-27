import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatUsd } from '../src/shared/model-catalog.ts';

// A worker reports $0.013866 and the Ledger said $0.01: every small run looked the same and the page total did not add up to its rows.
// Spec: MUS-SPEC-13-1271A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1271a)
test('small dollar amounts keep the precision workers reported; whole cents and large amounts read as before', () => {
  assert.equal(formatUsd(0.013866), '$0.0139');
  assert.equal(formatUsd(0.05), '$0.05');
  assert.equal(formatUsd(0.2), '$0.20');
  assert.equal(formatUsd(0.1234), '$0.1234');
  assert.equal(formatUsd(0.99996), '$1.00');
  assert.equal(formatUsd(0.004), '<$0.01', 'below a cent is still a lower bound');
  assert.equal(formatUsd(2.8), '$2.80');
  assert.equal(formatUsd(1234.6), '$1,235');
  assert.equal(formatUsd(0), '$0.00');
});
