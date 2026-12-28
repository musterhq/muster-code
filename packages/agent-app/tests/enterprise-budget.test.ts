import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ManagedSession} from '../src/main/enterprise/session.ts';

// Spec: MUS-SPEC-15-1162F (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162f)
test('Managed chat passes only valid budget counters and safe model errors', async () => {
  const budget={day:'2026-12-28',used:8100,limit:10000};
  let payload:unknown=budget;
  const session=new ManagedSession(async (url,init)=>{
    if(url.endsWith('.discover'))return {message:{version:1,site_id:'north',client_id:'desktop',mcp:true}};
    if(url.endsWith('.get_token'))return {access_token:'synthetic'};
    const {method,params,id}=JSON.parse(String(init.body));
    if(method==='initialize')return {id,result:{protocolVersion:'2025-11-25'}};
    if(method==='notifications/initialized')return {};
    const call=params.arguments.method;
    if(call.endsWith('.post')) return {id,result:{isError:true,content:[{type:'text',text:'This request exceeds your remaining daily model budget. [private trace]'}]}};
    const data=call.endsWith('.home')?{user:'employee',workspaces:[{id:'work',name:'Work',agent:true}]}:{rows:[],budget:payload};
    return {id,result:{structuredContent:{result:{site_id:'north',...data}}}};
  });
  const start=await session.begin('https://studio.example');
  await session.finish(new URL(start.url).searchParams.get('state')!,'code');
  const args={workspace:'work',visibility:'Agent',conversation:crypto.randomUUID()};
  assert.deepEqual((await session.call('messages',args) as any).budget,budget);
  for (payload of [null, {...budget,used:-1},{...budget,limit:0},{...budget,day:'private'},{...budget,used:'100'}])
    assert.equal((await session.call('messages',args) as any).budget,undefined);
  await assert.rejects(session.call('post',{...args,body:'hi',request_id:crypto.randomUUID()}),
    (e:Error)=>e.message.includes('daily model budget')&&!e.message.includes('private trace'));
});
