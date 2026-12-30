import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ManagedSession} from '../src/main/enterprise/session.ts';
// Spec: MUS-SPEC-13-1207D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1207d)
test('Project messages stay on the selected project and never use Team or task assignment',async()=>{
 const calls:{url:string;args:Record<string,string>}[]=[];
 const session=new ManagedSession(async(url,init)=>{
  if(url.endsWith('.discover'))return {message:{version:1,site_id:'north',client_id:'desktop'}};
  if(url.endsWith('.get_token'))return {access_token:'fixture'};
  if(url.endsWith('.home'))return {message:{site_id:'north',user:'u',workspaces:[]}};
  calls.push({url,args:JSON.parse(String(init.body))});
  return {message:{site_id:'north',rows:[{id:'m1',owner:'u',body:'Review',author:'',delivery:'sent',secret:'redacted'}]}};
 });
 const auth=await session.begin('north.example');
 await session.finish(new URL(auth.url).searchParams.get('state')!,'code');
 const request_id='123e4567-e89b-42d3-a456-426614174000',scope={workspace:'w',project:'p1'};
 await session.call('project_messages',scope);
 const sent=await session.call('project_message',{...scope,body:'Review',request_id,visibility:'Team',task:'wrong'});
 assert.equal(sent.rows[0].delivery,'sent');assert.ok(!('secret' in sent.rows[0]));
 await session.call('project_messages',{...scope,receipt:request_id});
 assert.deepEqual(calls.map(c=>c.url.split('.').at(-1)),['project_messages','project_message','project_messages']);
 assert.deepEqual(calls.map(c=>c.args),[scope,{...scope,body:'Review',request_id},{...scope,receipt:request_id}]);
 await assert.rejects(session.call('project_message',{workspace:'w',body:'bad',request_id}));
 await assert.rejects(session.call('project_message',{...scope,body:' ',request_id}));
 await assert.rejects(session.call('project_messages',{...scope,receipt:'invalid'}));
 assert.equal(calls.length,3);
});
