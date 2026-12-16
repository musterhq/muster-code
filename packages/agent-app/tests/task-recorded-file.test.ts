import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {wave2,until} from './wave2-harness.ts';

// Spec: MUS-SPEC-12-1065C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1065c)
test('ticket evidence opens the original code after later edits and refuses mismatched requests',async t=>{
 const h=await wave2(t);
 const owner=await h.member('Tester');
 h.sayWhen(/./,'Recorded the sample file.',{touch:'checkout.ts',delayMs:300});
 const task=await h.addTask('Record the checkout implementation',{kind:'agent',id:owner.id});
 const run=await h.start(task.id);
 await h.settled(task.id,'implemented','review');
 const entry=await until(async()=> (await h.s.invoke('paperclip.ledger',{})).entries.find(row=>row.chatId===run.chatId&&row.files?.some(f=>f.path==='checkout.ts')),'recorded change');
 await writeFile(join(h.repo,'checkout.ts'),'Later work must not show up here.');
 const query={chatId:run.chatId,projectId:h.project.id,runId:entry.runId,path:'checkout.ts'};
 const result=await h.s.invoke('review.recordedFile',query);
 assert.equal(result.before,'');assert.equal(result.after,'x\n');
 await assert.rejects(h.s.invoke('review.recordedFile',{...query,path:'README.md'}));
 await assert.rejects(h.s.invoke('review.recordedFile',{...query,projectId:'wrong'}));
 await assert.rejects(h.s.invoke('review.recordedFile',{...query,chatId:'wrong'}));
});
