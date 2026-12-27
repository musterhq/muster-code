import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectRoomRows } from './session.ts';
// Spec: MUS-SPEC-13-1099M (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099m)
test('workspace assignments require a recognized server capability', () => {
  const capability = { kind: 'capability', id: 'assignment', state: 'enabled' };
  const [row] = projectRoomRows([capability]);
  assert.equal(row.kind, 'capability');
  assert.equal(row.state, 'enabled');
  assert.throws(() => projectRoomRows([{ ...capability, kind: 'admin' }]));
});
