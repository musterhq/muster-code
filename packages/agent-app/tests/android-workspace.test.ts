import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AndroidWorkspace} from '../src/main/devices/android-workspace.ts';

// Spec: MUS-SPEC-23-1056C (docs/spec/clauses/23-mobile.md#mus-spec-23-1056c)
test('Android workspace rejects unsafe targets before starting scrcpy',async()=>{
 const workspace=new AndroidWorkspace({adb:'/missing/adb',scrcpy:'/missing/scrcpy'});
 await assert.rejects(workspace.start('serial','-bad'),/Invalid Android workspace target/);
 assert.equal(workspace.active,false);
});
