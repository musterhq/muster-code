import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runCodexAppServer, queryCodexAppServer} from '../vendor/muster-core/packages/core/src/codex-app-server.ts';

/** A stand-in app-server: it records each request it receives and finishes the turn at once. It never reaches a model. */
async function recordingServer(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'muster-920-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const command = join(root, 'server.cjs'), log = join(root, 'requests.jsonl');
  await writeFile(command, `const fs=require('fs');const send=m=>process.stdout.write(JSON.stringify(m)+'\\n');
require('readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(!m.method)return;fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({method:m.method,params:m.params})+'\\n');
if(m.id===undefined)return;
if(m.method==='thread/start'||m.method==='thread/resume')return send({id:m.id,result:{thread:{id:'th'}}});
if(m.method==='account/read')return send({id:m.id,result:{account:{type:'chatgpt',email:null,planType:process.env.MUSTER_920_PLAN||'none'}}});
if(m.method==='turn/start'){send({id:m.id,result:{turn:{id:'tu'}}});send({method:'item/completed',params:{threadId:'th',turnId:'tu',item:{id:'a',type:'agentMessage',text:'ok'}}});send({method:'turn/completed',params:{threadId:'th',turn:{id:'tu',status:'completed'}}});return;}
send({id:m.id,result:{}});});`);
  const requests = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line) as {method: string; params: Record<string, unknown>});
  return {root, command, requests};
}
const budgets = {idleMs: 3000, requestMs: 1000, turnMs: 5000};

// Spec: MUS-SPEC-03-920F (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920f)
test('turn/start carries the tier the caller chose, an explicit null for standard speed, and nothing when none was given', async t => {
  const server = await recordingServer(t);
  const turns: Record<string, unknown>[] = [];
  for (const tier of ['priority', null, undefined] as const) {
    const result = await runCodexAppServer({prompt: 'go', cwd: server.root, command: server.command, budgets, ...(tier !== undefined ? {serviceTier: tier} : {})});
    assert.equal(result.finalMessage, 'ok');
    turns.push((await server.requests()).filter(request => request.method === 'turn/start').at(-1)!.params);
  }
  assert.equal(turns[0]!.serviceTier, 'priority');
  assert.ok('serviceTier' in turns[1]! && turns[1]!.serviceTier === null, 'standard speed is stated as an explicit null');
  assert.ok(!('serviceTier' in turns[2]!), 'a caller that gave no tier sends no field');
  // The model and reasoning level of the turn are not touched by the tier.
  for (const turn of turns) { assert.ok(!('model' in turn)); assert.ok(!('effort' in turn)); }
});

// Spec: MUS-SPEC-03-920G (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-920g)
test('a read-only account query runs the provider with the route’s own environment', async t => {
  const server = await recordingServer(t);
  const own = await queryCodexAppServer('account/read', {refreshToken: false}, {command: server.command, cwd: server.root, timeoutMs: 3000, env: {MUSTER_920_PLAN: 'bound-account'}});
  assert.equal((own.account as {planType?: string}).planType, 'bound-account');
  const other = await queryCodexAppServer('account/read', {refreshToken: false}, {command: server.command, cwd: server.root, timeoutMs: 3000});
  assert.notEqual((other.account as {planType?: string}).planType, 'bound-account');
});
