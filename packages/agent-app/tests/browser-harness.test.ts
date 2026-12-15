import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

// Spec: MUS-SPEC-22-1004A (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1004a)
test('renderer reports early browser exit without waiting for the job timeout',()=>{
  const script="import {browserSuite} from './scripts/browser-suite.mjs'; await browserSuite('fast-920');";
  const result=spawnSync(process.execPath,['--input-type=module','-e',script],{
    env:{...process.env,CHROME_PATH:process.execPath},encoding:'utf8',timeout:12000
  });
  assert.ifError(result.error);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/fast-920: browser exited before startup/);
});
