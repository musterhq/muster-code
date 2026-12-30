import { test } from 'node:test';
import assert from 'node:assert/strict';
import {warehouse} from '../src/enterprise/warehouse-sample.ts';
// Spec: MUS-SPEC-15-1194B (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1194b)
test('Inspect the same warehouse in plan and 3D',()=>{
 const {parts,plan}=warehouse();
 assert.equal(plan.omitted,0);
 assert.equal(parts.length,30);
 assert.equal(plan.entities.filter(e=>e.layer==='Storage').length,10);
 assert.equal(parts.filter(e=>e.layer==='Storage').length,10);
 assert.equal(Math.max(...parts.flatMap(p=>p.points.map(v=>v[0]))),24);
 assert.equal(Math.max(...parts.flatMap(p=>p.points.map(v=>v[1]))),16);
 assert.ok(parts.every(p=>p.height>0&&p.points.length===4));
});
