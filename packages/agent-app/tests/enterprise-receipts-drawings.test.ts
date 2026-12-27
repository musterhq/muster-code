import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// Spec: MUS-SPEC-13-1125A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1125a)
test('Enterprise opens task receipts and attached plans once', async () => {
  const root = new URL('../', import.meta.url);
  const outfile = fileURLToPath(new URL('dist/tests/enterprise-receipts-drawings-dom.mjs', root));
  await build({
    entryPoints: [fileURLToPath(new URL('tests/enterprise-receipts-drawings-dom.tsx', root))],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    loader: { '.css': 'empty' },
    jsx: 'automatic',
  });
  const result = spawnSync(process.execPath, ['--max-old-space-size=1024', outfile], { stdio: 'inherit' });
  assert.equal(result.status, 0, 'enterprise receipt and drawing DOM checks pass');
});
