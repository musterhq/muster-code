import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:net';
import {test} from 'node:test';
import {AssistantInbox} from '../src/runtime/automations/assistant-inbox.ts';

// Spec: MUS-SPEC-14-1031A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1031a)
test('host refusal returns an inbox event to pending for a later drain',async()=>{
  const probe=createServer();
  await new Promise<void>(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const {port}=probe.address() as {port:number};
  await new Promise<void>(resolve=>probe.close(()=>resolve()));
  const file=join(mkdtempSync(join(tmpdir(),'muster-inbox-')),'events.sqlite');
  const inbox=new AssistantInbox({file,url:'http://127.0.0.1:'+port+'/hooks/mira',secret:'secret'});
  inbox.gmail({id:'mail-1',snippet:'untrusted',payload:{headers:[{name:'From',value:'a@example.test'}]}},['*'],'work');
  try{assert.equal(await inbox.deliver(),0);assert.deepEqual(inbox.deliveryState(),{pending:1});}finally{inbox.close();}
});

// Spec: MUS-SPEC-14-1031B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1031b)
test('an ambiguous response remains held and can be reconciled without exposing its body',async()=>{
  const file=join(mkdtempSync(join(tmpdir(),'muster-inbox-')),'events.sqlite');
  const inbox=new AssistantInbox({file,url:'http://127.0.0.1:47831/hooks/mira',secret:'secret'}); inbox.gmail({id:'mail-2',snippet:'private excerpt',payload:{headers:[{name:'From',value:'a@example.test'}]}},['*'],'work');
  const original=globalThis.fetch; globalThis.fetch=async()=>{throw new TypeError('socket dropped after write');};
  try{
    await assert.rejects(inbox.deliver(),/held for review/i);
    assert.deepEqual(inbox.deliveryState(),{sending:1});
    const cli=(args:string[])=>execFileSync(process.execPath,['scripts/assistant-inbox-reconcile.mjs',...args],{encoding:'utf8'});
    const report=cli(['--inspect',file]);
    assert.doesNotMatch(report,/private excerpt|mail-2|example.test/);
    const row=String(JSON.parse(report).held[0].row);
    cli(['--acknowledge',file,row]);
    assert.deepEqual(inbox.deliveryState(),{acknowledged:1});
  }finally{globalThis.fetch=original;inbox.close();}
});
