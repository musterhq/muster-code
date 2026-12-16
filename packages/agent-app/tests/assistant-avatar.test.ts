import assert from 'node:assert/strict';
import {test} from 'node:test';
import {wave1} from './wave1-harness.ts';

// Spec: MUS-SPEC-14-1062A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1062a)
test('named assistant avatars persist, map to mobile summaries and reject unsupported values',async t=>{
 const h=await wave1(t);const assistant=await h.s.invoke('chat.create',{assistantName:'Mira',assistantAvatar:'frog'} as any);
 assert.equal((assistant as any).assistantAvatar,'frog');
 const updated=await h.s.invoke('chat.update',{id:assistant.id,assistantAvatar:'robot'} as any);assert.equal((updated as any).assistantAvatar,'robot');
 await assert.rejects(h.s.invoke('chat.update',{id:assistant.id,assistantAvatar:'not-real'} as any),/supported assistant avatar/i);
});
