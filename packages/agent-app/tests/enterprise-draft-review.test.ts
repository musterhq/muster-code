import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
// Spec: MUS-SPEC-15-1192A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1192a)
test('Review a private document edit in place',async()=>{
 const outfile='dist/tests/draft-review.mjs';
 await build({entryPoints:['tests/review-fixture.tsx'],outfile,platform:'node',packages:'external',bundle:true,format:'esm',jsx:'automatic',loader:{'.css':'empty'}});
 assert.equal(spawnSync(process.execPath,[outfile],{stdio:'inherit'}).status,0);
});

// Spec: MUS-SPEC-15-1192B (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1192b)
// Spec: MUS-SPEC-15-1192C (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1192c)
test('One editable workbook beside draft controls',async()=>{
 const outfile='dist/tests/grid-review.mjs';
 await build({entryPoints:['tests/review-fixture.tsx'],outfile,platform:'node',packages:'external',bundle:true,format:'esm',jsx:'automatic',loader:{'.css':'empty'}});
 assert.equal(spawnSync(process.execPath,[outfile,'sheet'],{stdio:'inherit'}).status,0);
});

import {calculateGrid} from '../src/enterprise/draft-math.ts';
test('Workbook recalculates dependent cells and reports circular or unsupported input',()=>{
 const data=[['42','48','54','=SUM(A1:C1)'],['26','29','32','=SUM(A2:C2)'],['12','10','8','=SUM(A3:C3)'],['=A1-A2-A3','=B1-B2-B3','=C1-C2-C3','=D1-D2-D3'],['=D4/D1*100','=A5*2','=C5','=UNKNOWN(A1)']];
 assert.deepEqual(calculateGrid(data)[4],[18.75,37.5,'#CHECK!','#CHECK!']);
 data[0][0]='=B1*2';
 assert.deepEqual(calculateGrid(data)[3],[58,9,14,81]);
});
