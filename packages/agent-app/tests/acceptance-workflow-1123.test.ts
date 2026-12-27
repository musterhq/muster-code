import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Spec: MUS-SPEC-13-1123R (docs/spec/clauses/13-muster-server.md#mus-spec-13-1123r)
test('isolated site acceptance workflow keeps generic flows neutral and rolls back', () => {
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    '-B',
    fileURLToPath(new URL('../../../integrations/frappe/muster_enterprise/tests/acceptance_workflow.py', import.meta.url)),
  ]);
});
