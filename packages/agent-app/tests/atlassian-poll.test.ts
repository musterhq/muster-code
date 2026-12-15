import assert from 'node:assert/strict';import {test} from 'node:test';import {pollAtlassian} from '../src/runtime/automations/atlassian-poll.ts';
// Spec: MUS-SPEC-14-1058B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1058b)
test('Atlassian polling establishes a cursor without importing history and delivers later assigned updates',async()=>{
 const calls:any[]=[];let cursor:string|undefined;const inbox:any={cursor:()=>cursor,saveCursor:(_s:string,_a:string,v:string)=>{cursor=v;},external:(_s:string,_a:string,id:string)=>{calls.push(id);return 1;}};
 const first=async()=>new Response(JSON.stringify({total:1,issues:[{id:'10',key:'OPS-1',fields:{updated:'2026-01-01T00:00:00.000Z',summary:'Old'}}]}),{status:200});
 assert.equal(await pollAtlassian(inbox,{id:'work',site:'https://acme.atlassian.net',email:'a@x.test',apiToken:'secret'},first),0);assert.equal(cursor,'2026-01-01T00:00:00.000Z');
 const next=async()=>new Response(JSON.stringify({issues:[{id:'10',key:'OPS-1',fields:{updated:'2026-01-02T00:00:00.000Z',summary:'Updated'}}]}),{status:200});
 assert.equal(await pollAtlassian(inbox,{id:'work',site:'https://acme.atlassian.net',email:'a@x.test',apiToken:'secret'},next),1);assert.deepEqual(calls,['10@2026-01-02T00:00:00.000Z']);
});
