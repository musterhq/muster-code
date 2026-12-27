import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
const root=join(import.meta.dirname,'../../..');
// Spec: MUS-SPEC-22-1050A (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1050a)
test('required verify rejects failed, skipped and cancelled platform jobs',()=>{
 const workflow=readFileSync(join(root,'.github/workflows/agent-app-ci.yml'),'utf8');
 const gate=workflow.split('\n  verify:\n')[1]!;
 assert.match(gate,/needs: \[linux-tests, enterprise-tests, frappe-offline-tests, server-tests, macos-tests\]/);
 assert.match(gate,/if: always\(\)/);
 const command=gate.split('run: |\n')[1]!;
 const jobs=['LINUX_RESULT','ENTERPRISE_RESULT','FRAPPE_RESULT','SERVER_RESULT','MAC_RESULT'];
 const passes=(env:Record<string,string>)=>spawnSync('bash',['-e','-c',command],{env}).status===0;
 const green=Object.fromEntries(jobs.map(job=>[job,'success']));
 assert.equal(passes(green),true);
 // Any one required job that failed, skipped or was cancelled fails the gate, as does a job left out.
 for(const job of jobs){
   for(const result of ['failure','skipped','cancelled'])assert.equal(passes({...green,[job]:result}),false,job+'='+result);
   const {[job]:_,...missing}=green;
   assert.equal(passes(missing),false,job+' missing');
 }
 // The hosted server's PostgreSQL suites skip themselves without initdb, so the job must prove it is there before it runs them.
 const server=workflow.split('\n  server-tests:\n')[1]!.split('\n  macos-tests:\n')[0]!;
 assert.ok(server.indexOf('initdb" --version')>0&&server.indexOf('initdb" --version')<server.indexOf('run: npm test'));
 assert.ok(server.indexOf('bwrap --ro-bind')>0&&server.indexOf('bwrap --ro-bind')<server.indexOf('run: npm test'));
});
// Spec: MUS-SPEC-18-1051A (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1051a)
test('the APK gate rejects mixed architectures, failed signing and ambiguous outputs',t=>{
 const dir=mkdtempSync(join(tmpdir(),'gate-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const tools=join(dir,'build-tools','36.0.0');
 mkdirSync(tools,{recursive:true});
 const script=(name:string,command:string)=>writeFileSync(name,'#!/bin/sh\n'+command+'\n',{mode:0o755});
 script(join(dir,'unzip'),'cat "$2"');
 script(join(tools,'apksigner'),'test "$1" = verify || exit 2; echo "Verifies"; exit "$SIGN_RESULT"');
 const check=(abi:string,sign='0')=>{
   writeFileSync(join(dir,'app.apk'),abi);
   return spawnSync(process.execPath,[join(root,'scripts/mobile-apk-ci-verify.mjs'),dir],{env:{...process.env,PATH:dir+':'+process.env.PATH,ANDROID_HOME:dir,SIGN_RESULT:sign}}).status;
 };
 const arm='lib/arm64-v8a/libapp.so';
 assert.equal(check(arm),0);
 assert.notEqual(check(arm+'\nlib/x86/libapp.so'),0);
 assert.notEqual(check(arm,'1'),0);
 writeFileSync(join(dir,'second.apk'),arm);
 assert.notEqual(check(arm),0);
});

// Spec: MUS-SPEC-22-1134A (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1134a)
test('server packaging provisions PostgreSQL and checks the native worker sandbox before tests', () => {
  const workflow = readFileSync(join(root, '.github/workflows/agent-app-release.yml'), 'utf8');
  const server = workflow.split('\n  server:\n')[1]!.split('\n  publish:\n')[0]!;
  const verify = server.indexOf('name: Verify and build the server');
  assert.ok(verify > 0);
  const setup = server.slice(0, verify);
  for (const prerequisite of ['initdb', 'pg_ctl', 'GITHUB_PATH', 'bwrap --ro-bind', 'sandbox-exec']) {
    assert.ok(setup.includes(prerequisite), 'missing runner prerequisite: ' + prerequisite);
  }
  assert.match(server.slice(verify), /npx tsc --noEmit\s+npm test\s+npm run build/);
  assert.match(server.slice(verify), /Smoke test the tarball/);
});

// Spec: MUS-SPEC-22-1134B (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1134b)
test('the release matrix verifies Intel and Apple silicon server runtimes before and after packaging', () => {
  const workflow = readFileSync(join(root, '.github/workflows/agent-app-release.yml'), 'utf8');
  const server = workflow.split('\n  server:\n')[1]!.split('\n  publish:\n')[0]!;
  for (const platform of ['darwin-arm64','darwin-x64','linux-x64']) {
    assert.ok(server.includes('platform: '+platform));
  }
  assert.match(server, /architecture: .*darwin-arm64.*'arm64'.*'x64'/);
  assert.match(server, /actual=.*process\.platform.*process\.arch/);
  assert.match(server, /\[\[ "\$actual" == "\$EXPECTED" \]\]/);
  assert.match(server, /test .*"\$NODE" -p .*process\.arch.*matrix\.platform/);
});
