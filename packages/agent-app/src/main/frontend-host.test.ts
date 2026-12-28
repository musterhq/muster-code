import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FrontendAccess} from './frontend-access.ts';
// Spec: MUS-SPEC-15-1163B (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1163b)
test('Custom frontends keep work authorization, restore and personal conversations separate', async()=>{
  const digest='a'.repeat(64);
  const data={mode:'enterprise' as const,name:'Work',workspace:'Design',chats:[{id:'chat1',title:'One',updated:'',secret:'hidden'}],tasks:[],agents:[],extra:'private'};
  let identity='one',approved=digest;
  const host={mode:'enterprise' as const,authorization:async()=>({identity,digest:approved}),snapshot:async()=>data,openChat:async()=>{},newChat:async()=>{}};
  await assert.rejects(FrontendAccess.start(host,'b'.repeat(64)));
  const work=await FrontendAccess.start(host,digest);
  const visible=await work.snapshot();
  assert.equal(JSON.stringify(visible).includes('hidden'),false);
  assert.equal(JSON.stringify(visible).includes('private'),false);
  assert.equal(await work.visible('chat1'),true);
  assert.equal(await work.visible('other'),false);
  identity='two';await assert.rejects(work.snapshot());
  identity='one';approved='';await assert.rejects(work.snapshot());
  const personal=await FrontendAccess.start({...host,mode:'personal',snapshot:async()=>({...data,mode:'personal'})},digest);
  assert.equal((await personal.snapshot()).mode,'personal');
  personal.close();await assert.rejects(personal.snapshot());
  const delayed=await FrontendAccess.start({...host,mode:'personal',snapshot:async()=>{delayed.close();return {...data,mode:'personal'};}},digest);
  await assert.rejects(delayed.snapshot());
});
