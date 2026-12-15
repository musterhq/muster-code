import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pollImap} from '../src/runtime/automations/imap-poll.ts';

const account={id:'inbox',host:'imap.example.com',user:'mira@example.com',password:'secret',senders:['*']};
// Spec: MUS-SPEC-14-1058C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1058c)
test('IMAP poll uses UIDVALIDITY, skips history, filters senders and never writes flags',async()=>{
 let cursorValue='v1:10';const events:any[]=[];let released=false,loggedOut=false,lockOptions:any,fetchArgs:any[]=[];
 const inbox={cursor:()=>cursorValue,saveCursor:(_:string,__:string,value:string)=>{cursorValue=value;},external:(...args:any[])=>{events.push(args);return 1;}} as any;
 const client={mailbox:{uidValidity:'v1',uidNext:13},connect:async()=>{},getMailboxLock:async(_name:string,options:any)=>{lockOptions=options;return {release:()=>{released=true}}},fetch:async function*(range:string,query:any,options:any){fetchArgs=[range,query,options];assert.equal(range,'11:12');yield {uid:11,envelope:{from:[{address:'sender@example.com'}],subject:'Hello'},source:Buffer.from('Subject: Hello\r\n\r\nA bounded message')};yield {uid:12,envelope:{from:[{address:'other@example.com'}],subject:'Skip'},source:Buffer.from('x')};},logout:async()=>{loggedOut=true;}};
 const count=await pollImap(inbox,{...account,senders:['sender@example.com']},()=>client as never);
 assert.equal(count,1);assert.deepEqual(lockOptions,{readOnly:true});assert.deepEqual(fetchArgs[2],{uid:true});assert.deepEqual(fetchArgs[1],{envelope:true,source:{maxLength:8192}});assert.equal(events[0][0],'imap');assert.equal(events[0][2],'v1:11');assert.match(events[0][4],/Hello/);assert.equal(cursorValue,'v1:12');assert.equal(released,true);assert.equal(loggedOut,true);
});

test('a new UIDVALIDITY establishes a cursor without replaying old mail',async()=>{
 let saved='';const inbox={cursor:()=> 'old:99',saveCursor:(_:string,__:string,value:string)=>{saved=value;},external:()=>{throw Error('historic replay');}} as any;
 const client={mailbox:{uidValidity:'new',uidNext:400},connect:async()=>{},getMailboxLock:async()=>({release(){}}),logout:async()=>{}};
 assert.equal(await pollImap(inbox,account,()=>client as never),0);assert.equal(saved,'new:399');
});
