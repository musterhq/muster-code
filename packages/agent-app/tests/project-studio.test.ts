import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
// Spec: MUS-SPEC-13-1200FA (docs/spec/clauses/13-1200-studio.md#mus-spec-13-1200fa)
test('A blank presentation opens next to the prompt and changes only after review',async()=>{
 const outfile='dist/tests/project-slides.mjs';
 await build({entryPoints:['tests/project-slides.tsx'],outfile,platform:'node',packages:'external',bundle:true,format:'esm',jsx:'automatic',loader:{'.css':'empty'}});
 execFileSync(process.execPath,[outfile],{stdio:'inherit'});
});
