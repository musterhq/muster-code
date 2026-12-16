import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assistantSourceRows} from '../src/shared/assistant-monitoring.ts';

// Spec: MUS-SPEC-14-1058E (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1058e)
test('assistant sources show every supported watcher and preserve live account state',()=>{
 const rows=assistantSourceRows({checkedAt:'2026-12-16T00:00:00Z',sources:[{source:'gmail',account:'work',state:'connected',queueDepth:2},{source:'gmail',account:'second',state:'error',queueDepth:0},{source:'whatsapp',account:'personal',state:'stale',queueDepth:0}] as any});
 assert.equal(rows.length,9);assert.equal(rows.filter(row=>row.source==='gmail').length,2);assert.equal(rows.find(row=>row.source==='whatsapp')?.state,'stale');assert.equal(rows.find(row=>row.source==='atlassian')?.account,'');
});
