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
 assert.match(gate,/needs: \[linux-tests, macos-tests\]/);
 assert.match(gate,/if: always\(\)/);
 const command=gate.split('run: |\n')[1]!;
 for(const linux of ['success','failure','skipped','cancelled'])for(const mac of ['success','failure','skipped','cancelled']){
   assert.equal(spawnSync('bash',['-e','-c',command],{env:{LINUX_RESULT:linux,MAC_RESULT:mac}}).status===0,linux==='success'&&mac==='success');
 }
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
