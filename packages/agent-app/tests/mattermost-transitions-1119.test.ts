import assert from 'node:assert/strict';import {test} from 'node:test';import {readFileSync} from 'node:fs';import {feedKey,postTime} from '../src/enterprise/mattermost-view.ts';
// Spec: MUS-SPEC-13-1119C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119c)
test('Mattermost transitions never render stale rows and tolerate missing timestamps',()=>{
 for(const bad of [undefined,null,'','x',NaN,Infinity,'1e400'])assert.equal(postTime(bad),undefined);
 assert.equal(postTime('1700000000000')?.toISOString(),'2023-11-14T22:13:20.000Z');
 const keys=[feedKey('w',true,'',''),feedKey('w',true,'c',''),feedKey('w',true,'c','r'),feedKey('w',false,'',''),feedKey('v',true,'','')];assert.equal(new Set(keys).size,keys.length);
 for(const path of ['../src/enterprise/Mattermost.tsx','../../mobile/src/enterprise/Mattermost.tsx']){const src=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(src,/new Date\(Number\(item\.creation\)\)/);assert.match(src,/feed\.key === key/);assert.match(src,/account\.?\w* !== workspace/);
  assert.equal((src.match(/go\(\(\) =>/g)||[]).length,4);assert.doesNotMatch(src,/useEffect\(\(\) => \{\n\s+let live = true, pending = false;\n\s+setRows/);}
});
