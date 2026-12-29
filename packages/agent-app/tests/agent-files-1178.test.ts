import assert from 'node:assert/strict';
import {test} from 'node:test';
import {recentAgentFiles} from '../src/renderer/agentFiles.ts';

// Spec: MUS-SPEC-14-1178A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1178a)
test('returning to an agent shows only its recent attachments, once and newest first',()=>{
  const row=(chatId:string,id:string,name:string)=>({chatId,id,kind:'user' as const,createdAt:'',text:'',data:{attachments:[null,{id,name}]}});
  const files=recentAgentFiles('a',[row('a','1','old.pdf'),row('b','2','private.pdf'),row('a','3','budget.xlsx'),row('a','1','new.pdf')]);
  assert.deepEqual(files.map(f=>f.name),['new.pdf','budget.xlsx']);
  assert.deepEqual(recentAgentFiles('unrelated',[]),[]);
});
