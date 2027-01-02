import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

async function run(part: string) {
  const dir = mkdtempSync(join(tmpdir(), 'work-labels-'));
  const outfile = join(dir, 'dom.mjs');
  try {
    await build({
      entryPoints: [fileURLToPath(new URL('./WorkLabels.dom.tsx', import.meta.url))],
      outfile, bundle: true, platform: 'node', format: 'esm', external: ['linkedom'], jsx: 'automatic',
      // react-dom/server requires Node built-ins, which an ESM bundle can only reach through a real require.
      banner: { js: "import {createRequire as nodeRequire} from 'node:module';const require=nodeRequire(import.meta.url);" },
      loader: { '.css': 'empty', '.png': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl', '.woff2': 'dataurl' },
    });
    return spawnSync(process.execPath, [outfile, part], { timeout: 20000, encoding: 'utf8', cwd: fileURLToPath(new URL('../..', import.meta.url)) });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Spec: MUS-SPEC-13-PRNUMD (docs/spec/clauses/13-muster-server.md#mus-spec-13-prnumd)
test('Kanban cards and 24/7 agents show server times in the app date format', async () => {
  const result = await run('times');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /work times ok/);
});

// Spec: MUS-SPEC-13-PRNUME (docs/spec/clauses/13-muster-server.md#mus-spec-13-prnume)
test('the Orchestrator counts agents working in plain words and never names the engine', async () => {
  const result = await run('orchestrator');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /orchestrator label ok/);
  for (const file of ['./WorkspaceRoom.tsx', './ProjectBoard.tsx', './ProjectRun.tsx', './Inbox.tsx'])
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/Agensh · |\^Agensh · |Agensh · \(/g, ''), />[^<]*Agensh|'Agensh|"Agensh/, file);
});
