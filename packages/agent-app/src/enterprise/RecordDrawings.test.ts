import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { drawingSource } from '../main/enterprise/cad.ts';

// Spec: MUS-SPEC-13-PRNUML (docs/spec/clauses/13-muster-server.md#mus-spec-13-prnuml)
test('A record lists its DXF and DWG drawings beside PDF plans and opens them in the CAD pane', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'record-drawings-'));
  const outfile = join(dir, 'dom.mjs');
  try {
    await build({
      entryPoints: [fileURLToPath(new URL('./RecordDrawings.dom.tsx', import.meta.url))],
      outfile, bundle: true, platform: 'node', format: 'esm', external: ['linkedom'], jsx: 'automatic',
      loader: { '.css': 'empty', '.png': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl', '.woff2': 'dataurl', '.wasm': 'binary' },
      banner: { js: "import {createRequire as nodeRequire} from 'node:module';const require=nodeRequire(import.meta.url);" },
    });
    const run = spawnSync(process.execPath, ['--max-old-space-size=1024', outfile], { timeout: 30000, encoding: 'utf8', cwd: fileURLToPath(new URL('../..', import.meta.url)) });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /record drawings ok/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Spec: MUS-SPEC-13-PRNUMM (docs/spec/clauses/13-muster-server.md#mus-spec-13-prnumm)
test('A record drawing becomes CAD pane text: DXF as is, DWG only through the configured converter', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'record-dwg-'));
  const previous = process.env.MUSTER_DWG2DXF;
  t.after(() => { if (previous === undefined) delete process.env.MUSTER_DWG2DXF; else process.env.MUSTER_DWG2DXF = previous; rmSync(dir, { recursive: true, force: true }); });
  const dxf = '  0\nSECTION\n  2\nENTITIES\n  0\nENDSEC\n  0\nEOF\n';
  assert.deepEqual(await drawingSource('site.dxf', Buffer.from(dxf)), { name: 'site.dxf', source: dxf });
  await assert.rejects(drawingSource('notes.txt', Buffer.from(dxf)), /Drawing unavailable/);
  await assert.rejects(drawingSource('huge.dxf', Buffer.alloc(12_000_001)), /too large/);
  const dwg = Buffer.concat([Buffer.from('AC1032'), Buffer.alloc(32)]);
  process.env.MUSTER_DWG2DXF = 'dwg2dxf';
  await assert.rejects(drawingSource('floor.dwg', dwg), /DWG unavailable/, 'a converter must be an absolute path');
  // A stand-in converter with the real calling convention: `-o preview.dxf source.dwg` in a private folder.
  const converter = join(dir, 'dwg2dxf');
  writeFileSync(converter, `#!/bin/sh\nprintf '  0\\nSECTION\\n  0\\nEOF\\n' > "$2"\n`);
  chmodSync(converter, 0o755);
  process.env.MUSTER_DWG2DXF = converter;
  assert.deepEqual(await drawingSource('floor.dwg', dwg), { name: 'floor.dwg', source: '  0\nSECTION\n  0\nEOF\n' });
  await assert.rejects(drawingSource('fake.dwg', Buffer.from('%PDF-1.7')), /DWG unavailable/, 'a DWG is checked by content');
});
