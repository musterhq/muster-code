import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowRows, flowDecision } from './session.ts';
const row = {
  request_id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  tool: 'update_flow',
  title: 'Change approver',
  details: 'approver: Asha -> Ravi',
  created: '2026-12-27 10:00:00',
  status: 'pending',
};
// Spec: MUS-SPEC-13-1099H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099h)
test('flow approvals accept only well-formed server rows', () => {
  assert.deepEqual(flowRows([row]), [row]);
  assert.throws(() => flowRows([{ ...row, status: 'approved' }]));
  assert.throws(() => flowRows([{ ...row, request_id: 'abc' }]));
  assert.throws(() => flowRows([{ ...row, details: 7 }]));
});
// Spec: MUS-SPEC-13-1099I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099i)
test('flow decisions are literal approve or deny with a uuid4 request', () => {
  assert.deepEqual(flowDecision({ request_id: row.request_id, decision: 'approve' }), { request_id: row.request_id, decision: 'approve' });
  assert.deepEqual(flowDecision({ request_id: row.request_id, decision: 'deny' }).decision, 'deny');
  assert.throws(() => flowDecision({ request_id: row.request_id, decision: 'Approve' }));
  assert.throws(() => flowDecision({ request_id: row.request_id, decision: 'approved' }));
  assert.throws(() => flowDecision({ request_id: 'x', decision: 'deny' }));
});
