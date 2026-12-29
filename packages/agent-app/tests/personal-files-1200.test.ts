import {test} from 'node:test';
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
// Spec: MUS-SPEC-13-1200D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1200d)
test('MUS-SPEC-13-1200S personal project files open beside the project, ask read-only, apply, version and comment',async()=>{
 const outfile='dist/tests/personal-files-1200.mjs';
 await build({entryPoints:['tests/personal-files-1200-dom.tsx'],outfile,platform:'node',packages:'external',bundle:true,format:'esm',jsx:'automatic',loader:{'.css':'empty'}});
 execFileSync(process.execPath,[outfile],{stdio:'inherit'});
});
