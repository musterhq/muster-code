import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wave2,until} from './wave2-harness.ts';

// Spec: MUS-SPEC-12-1222A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1222a)
test('an untagged 50 ordered / 46 received message goes to the lead, runs two checks in parallel and reports one variance',async t=>{
 const h=await wave2(t),projectId=h.project.id;
 const lead=await h.member('Finance Lead');
 await h.s.invoke('project.agent.gov.set',{projectId,memberId:lead.id,capabilities:{canAssign:true}});
 await h.member('Document Check',{reportsTo:lead.id});await h.member('Receiving Check',{reportsTo:lead.id});
 const request='We ordered 50 chairs, received 46. Compare the delivery note and invoice, show the variance and ask for approval.';
 const finished=new Map<string,number>();
 h.sayWhen(/./,input=>{
   const prompt=input.prompt;
   if(prompt.includes('Project task: Report back · Finance Lead'))return 'Variance: 4 outstanding, 92% received (46 of 50). The invoice bills 50. Approval needed before paying 50.';
   if(prompt.includes('Project task: Finance Lead'))return 'Splitting the check.\n\n@Document Check: Read the invoice quantity.\n@Receiving Check: Count the delivery note.';
   if(prompt.includes('Project task: Document Check')){finished.set('docs',Date.now());return 'Invoice INV-204 bills 50 chairs. Source: invoice.pdf@rev1';}
   if(prompt.includes('Project task: Receiving Check')){finished.set('recv',Date.now());return 'Delivery note DN-77 lists 46 chairs. Source: delivery-note.pdf@rev1';}
   return 'Unexpected assignment';
 },{delayMs:300});
 const {id}=await h.s.invoke('chat.create',{projectId,folderId:h.folder.id});
 // Nobody is tagged: the lead is the highest eligible agent.
 assert.equal((await h.s.invoke('project.team.lead',{projectId,chatId:id})).lead?.id,lead.id);
 const message={projectId,chatId:id,requestId:'finance-50-46',memberIds:[],toLead:true,text:request};
 const first=await h.s.invoke('project.team.message',message);
 const replies=async()=> (await h.s.invoke('chat.timeline',{id})).items.filter(i=>i.kind==='assistant');
 await until(async()=>(await replies()).some(i=>i.data?.groupStage==='summary'),'variance summary',8000);
 const answers=await replies();
 assert.deepEqual(answers.map(i=>i.data?.agentName).sort(),['Document Check','Finance Lead','Finance Lead','Receiving Check']);
 // The two specialists were started by the lead, not by the requester, and ran at the same time.
 const children=h.calls.filter(c=>/Project task: (Document|Receiving) Check/.test(c.prompt));
 assert.equal(children.length,2);
 assert.notEqual(children[0]!.chatId,children[1]!.chatId);
 // Each check takes 300 ms; run one after the other they would finish at least 300 ms apart.
 assert.ok(Math.abs(finished.get('docs')!-finished.get('recv')!)<200,'the two checks overlap');
 assert.ok(h.calls.every(c=>c.permission==='read-only'),'nothing may change or send anything');
 const report=h.calls.at(-1)!.prompt;
 assert.match(report,/invoice bills 50|bills 50 chairs/i);
 assert.match(report,/lists 46 chairs/i);
 const final=answers.at(-1)!;
 assert.equal(final.data?.agentName,'Finance Lead');
 assert.match(JSON.stringify(final),/4 outstanding, 92% received/);
 assert.equal(50-46,4);assert.equal(Math.round(46/50*100),92);
 // A repeated send replays the first result and does not run any agent a second time.
 const calls=h.calls.length;
 assert.deepEqual(await h.s.invoke('project.team.message',message),first);
 assert.equal(h.calls.length,calls);
});
