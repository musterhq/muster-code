import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {startRelay} from '../src/relay.ts';

// Spec: MUS-SPEC-23-1182D (docs/spec/clauses/23-mobile.md#mus-spec-23-1182d)
test('an isolated relay advertises health and refuses excess sessions without interrupting an existing one',{timeout:8000},async t=>{
  const relay=await startRelay({maxConnections:1});
  t.after(()=>relay.close());
  const response=await fetch(relay.url.replace('ws:', 'http:')+'/healthz');
  assert.equal(response.status,204);
  const connect=()=>new WebSocket(relay.url+'/v1/desktop');
  const first=connect();
  await once(first,'message');
  const excess=connect();
  await once(excess,'error');
  assert.equal(first.readyState,WebSocket.OPEN);
  const closed=once(first,'close');
  first.send('null');
  assert.equal((await closed)[0].code,1003);
  const next=connect();
  await once(next,'message');
  next.close();
});
