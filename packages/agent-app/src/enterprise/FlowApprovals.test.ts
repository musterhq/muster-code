import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Spec: MUS-SPEC-13-PRNUMA (docs/spec/clauses/13-muster-server.md#mus-spec-13-prnuma)
test('Flow approvals confirm before deciding, ignore stale workspaces and the DOM check exits on its own', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'flow-approvals-'));
  const outfile = join(dir, 'dom.mjs');
  try {
    await build({
      entryPoints: [fileURLToPath(new URL('./FlowApprovals.dom.tsx', import.meta.url))],
      outfile, bundle: true, platform: 'node', format: 'esm', external: ['linkedom'], loader: { '.css': 'empty' }, jsx: 'automatic',
    });
    // A timeout, not a hang: before the fix this file printed its last line and then never exited.
    const run = spawnSync(process.execPath, [outfile], { timeout: 20000, encoding: 'utf8', cwd: fileURLToPath(new URL('../..', import.meta.url)) });
    assert.equal(run.signal, null, 'the DOM check exits by itself instead of being killed by the timeout');
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /flow approvals dom ok/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
