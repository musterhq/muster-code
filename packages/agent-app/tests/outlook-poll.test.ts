import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pollOutlook} from '../src/runtime/automations/outlook-poll.ts';

const inbox=(cursor:string|undefined,events:any[])=>({cursor:()=>cursor,saveCursor:(...args:any[])=>events.push(['cursor',...args]),external:(...args:any[])=>{events.push(['event',...args]);return 1;}}) as any;
// Spec: MUS-SPEC-14-1058A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1058a)
test('Outlook delta polling establishes a baseline, follows safe links and deduplicates through the inbox',async()=>{
 const events:any[]=[];const responses=[{value:[{id:'old',from:{emailAddress:{address:'alice@example.test'}},subject:'old'}], '@odata.deltaLink':'https://graph.microsoft.com/v1.0/delta/cursor'}];
 const fetcher=async(url:RequestInfo|URL)=>new Response(JSON.stringify(responses.shift()),{status:200});
 assert.equal(await pollOutlook(inbox(undefined,events),{id:'work',accessToken:'token',senders:['*']},fetcher),0);assert.equal(events[0][0],'cursor');
 const next=async(url:RequestInfo|URL)=>new Response(JSON.stringify({value:[{id:'new',from:{emailAddress:{address:'alice@example.test'}},bodyPreview:'hello'}],'@odata.deltaLink':'https://graph.microsoft.com/v1.0/delta/next'}),{status:200});
 assert.equal(await pollOutlook(inbox('https://graph.microsoft.com/v1.0/delta/cursor',events),{id:'work',accessToken:'token',senders:['alice@example.test']},next),1);assert.equal(events.at(-1)[0],'cursor');
});

test('Outlook rejects pagination links outside Microsoft Graph',async()=>{
 await assert.rejects(pollOutlook(inbox('https://graph.microsoft.com/v1.0/delta/cursor',[]),{id:'work',accessToken:'token',senders:['*']},async()=>new Response(JSON.stringify({'@odata.nextLink':'https://evil.example/v1.0/next'}),{status:200})),/unsafe pagination/i);
});

test('Outlook baseline spans pages without importing history and resumes from the saved continuation',async()=>{
 const events:any[]=[],responses=[{value:[{id:'old-1',from:{emailAddress:{address:'a@example.test'}},subject:'old'}],'@odata.nextLink':'https://graph.microsoft.com/v1.0/delta/page-2'},{value:[{id:'old-2',from:{emailAddress:{address:'a@example.test'}},subject:'old'}],'@odata.deltaLink':'https://graph.microsoft.com/v1.0/delta/live'}];
 const fetcher=async()=>new Response(JSON.stringify(responses.shift()),{status:200});
 assert.equal(await pollOutlook(inbox(undefined,events),{id:'work',accessToken:'token',senders:['*']},fetcher),0);assert.equal(events.filter(e=>e[0]==='event').length,0);assert.equal(events.at(-1)[3],'https://graph.microsoft.com/v1.0/delta/live');
 const live=async()=>new Response(JSON.stringify({value:[{id:'new',from:{emailAddress:{address:'a@example.test'}},bodyPreview:'new'}],'@odata.deltaLink':'https://graph.microsoft.com/v1.0/delta/live-2'}),{status:200});
 assert.equal(await pollOutlook(inbox('https://graph.microsoft.com/v1.0/delta/live',events),{id:'work',accessToken:'token',senders:['*']},live),1);
});
