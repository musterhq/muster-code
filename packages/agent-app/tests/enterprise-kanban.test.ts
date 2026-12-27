import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// Spec: MUS-SPEC-13-1127A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1127a)
test('Enterprise Kanban reflects refreshed statuses and honours ticket access', async () => {
  const root = new URL('../', import.meta.url);
  const outfile = fileURLToPath(new URL('dist/tests/enterprise-kanban-dom.mjs', root));
  await build({
    entryPoints: [fileURLToPath(new URL('tests/enterprise-kanban-dom.tsx', root))],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    loader: { '.css': 'empty' },
    jsx: 'automatic',
  });
  const result = spawnSync(process.execPath, ['--max-old-space-size=1024', outfile], { stdio: 'inherit' });
  assert.equal(result.status, 0, 'enterprise kanban DOM checks pass');
});
