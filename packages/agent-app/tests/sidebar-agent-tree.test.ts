import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {test} from 'node:test';import {join} from 'node:path';
// Spec: MUS-SPEC-12-1065B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1065b)
test('sidebar task rows keep the ticket target separate from the validated assignee avatar control',()=>{const source=readFileSync(join(process.cwd(),'src/renderer/components/Sidebar.tsx'),'utf8');assert.match(source,/ws-tree-agent-avatar/);assert.match(source,/openHub\('agent',agent\.id\)/);assert.match(source,/assigneeId/);});
