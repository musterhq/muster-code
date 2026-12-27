import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workerRows } from '../src/cli.ts';

// Spec: MUS-SPEC-13-1244A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1244a)
test('Worker list: a revoked or expired worker is never shown as active', () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  const rows = workerRows([
    { name: 'live', status: 'active', revokedAt: null, expiresAt: '2027-01-01T00:00:00Z' },
    { name: 'paused', status: 'paused', revokedAt: null, expiresAt: '2027-01-01T00:00:00Z' },
    { name: 'revoked', status: 'active', revokedAt: '2026-12-21T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z' },
    { name: 'revoked-paused', status: 'paused', revokedAt: '2026-12-21T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z' },
    { name: 'old', status: 'active', revokedAt: null, expiresAt: '2026-12-01T00:00:00Z' },
  ], now);
  assert.deepEqual(rows.map(r => [r.name, r.status]), [['live', 'active'], ['paused', 'paused'], ['revoked', 'revoked'], ['revoked-paused', 'revoked'], ['old', 'expired']]);
});
