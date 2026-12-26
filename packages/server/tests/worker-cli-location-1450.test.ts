import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseArgs, UsageError, WORKER_LIST_COLUMNS, table, workerCreateInput, workerRows } from '../src/cli.ts';

// Spec: MUS-SPEC-13-1450H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1450h)
test('The command line creates a worker with --location local or cloud, refuses any other place, and worker list shows a location column', () => {
  const input = (...extra: string[]) => workerCreateInput(parseArgs(['worker', 'create', '--name', 'cloud-runner-1', '--project', 'p1', ...extra]));
  assert.equal(input('--location', 'cloud').location, 'cloud');
  assert.equal(input('--location', 'local').location, 'local');
  assert.equal('location' in input(), false, 'without the flag the server decides (an office computer)');
  assert.throws(() => input('--location', 'moon'), (e: unknown) => e instanceof UsageError && /local.*cloud/.test(e.message));
  assert.ok(WORKER_LIST_COLUMNS.includes('location'));
  const out = table(workerRows([{ id: 'w1', name: 'office-mac-1', status: 'active', location: 'local', expiresAt: '2099-01-01T00:00:00Z', revokedAt: null },
    { id: 'w2', name: 'cloud-runner-1', status: 'active', location: 'cloud', expiresAt: '2099-01-01T00:00:00Z', revokedAt: null }]), WORKER_LIST_COLUMNS);
  const [head, ...rows] = out.split('\n');
  assert.match(head!, /LOCATION/);
  assert.match(rows.find(r => r.includes('office-mac-1'))!, /\blocal\b/);
  assert.match(rows.find(r => r.includes('cloud-runner-1'))!, /\bcloud\b/);
});
