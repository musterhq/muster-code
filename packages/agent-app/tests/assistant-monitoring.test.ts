import assert from 'node:assert/strict';
import {test} from 'node:test';
import {safeAssistantHealth} from '../src/shared/assistant-monitoring.ts';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {signWebhook} from '../src/runtime/automations/webhook.ts';
import {wave2} from './wave2-harness.ts';
import {automationTiming} from '../src/runtime/domains/automations.ts';

// Spec: MUS-SPEC-22-1019A (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1019a)
test('assistant monitoring profile keeps account health bounded and content-free',()=>{
  const result=safeAssistantHealth({checkedAt:'2026-12-15T12:00:00Z',sources:[
    {source:'gmail',account:'work',state:'connected',queueDepth:3,lastSuccessAt:'2026-12-15T11:59:00Z',error:'secret body must not cross'},
    {source:'whatsapp',account:'personal',state:'error',queueDepth:-3,error:'x'.repeat(500)},
  ]});
  assert.equal(result?.sources[0]?.queueDepth,3);
  assert.equal(result?.sources[0]?.error,undefined);
  assert.equal(result?.sources[1]?.queueDepth,0);
  assert.equal(result?.sources[1]?.error,'Check connection');
});

test('watcher health stores only bounded account metadata and survives a new inbox instance',async()=>{
  const {AssistantInbox}=await import('../src/runtime/automations/assistant-inbox.ts');
  const root=mkdtempSync(join(tmpdir(),'muster-health-')),secret=join(root,'secret'),db=join(root,'events.sqlite');
  writeFileSync(secret,'test-secret',{mode:0o600});
  const opts={file:db,url:'http://127.0.0.1:47831/hooks/mira',secret:'test-secret'};
  const inbox=new AssistantInbox(opts);
  inbox.recordHealth('gmail','work','connected',{queueDepth:2,lastSuccessAt:'2026-12-15T12:00:00Z',error:'token must never be shown'});
  inbox.close();const again=new AssistantInbox(opts);const health=again.health();again.close();
  assert.deepEqual(health.sources,[{source:'gmail',account:'work',state:'connected',queueDepth:2,lastSuccessAt:'2026-12-15T12:00:00Z'}]);
});

// Spec: MUS-SPEC-22-1019B (docs/spec/clauses/22-engineering-standards.md#mus-spec-22-1019b)
test('a signed watcher heartbeat reaches the assistant profile without starting a routine',async t=>{
  const secrets=new Map<string,string>(); automationTiming.webhookPort=0; automationTiming.secrets=()=>({secureStorage:()=>true,set:(id:string,v:unknown)=>{secrets.set(id,String(v));},get:(id:string)=>secrets.get(id),clear:(id:string)=>{secrets.delete(id);}});
  const h=await wave2(t), chat=await h.s.invoke('chat.create',{assistantName:'Mira'});
  const automation=await h.s.invoke('automations.create',{name:'Mira watcher',prompt:'Never run for a heartbeat',timezone:'UTC',schedule:{kind:'interval',minutes:60},permissionMode:'workspace',overlap:'skip',catchUp:'none',target:{kind:'chat',chatId:chat.id},ext:{variables:[],approval:true,activityGate:false,webhook:true}});
  const hook=await h.s.invoke('automations.webhook.rotate',{id:automation.id});
  const body=JSON.stringify({monitoring:'heartbeat',source:'gmail',account:'work',state:'connected',queue_depth:2,last_success_at:'2026-12-15T12:00:00.000Z'}),timestamp=String(Math.floor(Date.now()/1000));
  const response=await fetch(hook.url!,{method:'POST',body,headers:{'x-muster-timestamp':timestamp,'x-muster-signature':signWebhook(hook.secret,timestamp,body)}});
  assert.equal(response.status,202);
  const profile=await h.s.invoke('automations.monitoring',{chatId:chat.id});
  const other=await h.s.invoke('chat.create',{assistantName:'Robin'});
  assert.deepEqual((await h.s.invoke('automations.monitoring',{chatId:other.id})).sources,[]);
  assert.equal(profile.sources[0].source,'gmail'); assert.equal(profile.sources[0].queueDepth,2);
  assert.equal((await h.s.invoke('automations.runs',{id:automation.id})).length,0);
});

// Spec: MUS-SPEC-14-1058G (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1058g)
test('an invalid watcher cannot impersonate a healthy source or display raw diagnostics',()=>{
 const result=safeAssistantHealth({checkedAt:'2026-12-16T00:00:00Z',sources:[
   {source:'unavailable-service',account:'personal',state:'connected',queueDepth:1},
   {source:'gmail',account:'work',state:'server replied with private data',queueDepth:NaN,error:'private failure',lastFailureAt:'secret'},
   {source:'outlook',account:'home',state:'connected',queueDepth:0},
 ]} as unknown as Parameters<typeof safeAssistantHealth>[0]);
 assert.equal(result?.sources.length,2);
 assert.deepEqual(result?.sources[0],{source:'gmail',account:'work',state:'error',queueDepth:0,error:'Check connection'});
 assert.doesNotMatch(JSON.stringify(result),/private|secret|unavailable-service/);
});
