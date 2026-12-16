import assert from 'node:assert/strict';import {test} from 'node:test';import {pollMattermost} from '../src/runtime/automations/mattermost-poll.ts';
// Spec: MUS-SPEC-14-1058F (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1058f)
test('Mattermost polling skips history, own posts, duplicates and isolates account cursors',async()=>{
 let cursor=new Map<string,string>();const events:string[]=[];const inbox:any={cursor:(_s:string,a:string)=>cursor.get(a),saveCursor:(_s:string,a:string,v:string)=>cursor.set(a,v),external:(_s:string,a:string,id:string)=>{events.push(`${a}:${id}`);return 1;}};let first=true;
 const fetcher=async(url:RequestInfo|URL)=>{if(String(url).endsWith('/users/me'))return new Response(JSON.stringify({id:'self'}),{status:200});const old=first;first=false;return new Response(JSON.stringify({order:['p2','p1'],posts:{p1:{id:'p1',user_id:'self',message:'mine',create_at:100},p2:{id:'p2',user_id:'other',message:old?'old':'new',create_at:old?90:200}}}),{status:200});};
 assert.equal(await pollMattermost(inbox,{id:'one',site:'https://chat.example',accessToken:'x',channels:['chan']},fetcher),0);assert.equal(await pollMattermost(inbox,{id:'one',site:'https://chat.example',accessToken:'x',channels:['chan']},fetcher),1);assert.deepEqual(events,['one:p2']);
 assert.equal(await pollMattermost(inbox,{id:'two',site:'https://chat.example',accessToken:'x',channels:['chan']},fetcher),0);
});
