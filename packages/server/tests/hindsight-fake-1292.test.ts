/**
 * SIMULATED Hindsight (handoff 1222, items on memory privacy): the real memory policy, the real agent-runtime memory domain and the real bundled
 * Hindsight client run over loopback HTTP against `fakes/fake-hindsight.ts`, whose reflect asks the fake model route and sees only the asking
 * person's bank. What this proves: the server never sends one person's bank to another, reflect included, and the organisation default and
 * workspace override decide before any request leaves. What it does not prove: anything about the real engine (its retrieval, its reflect,
 * its consolidation); the real-engine proof stays 11-1261A, which needs HINDSIGHT_LIVE_URL against a real server.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { buildSync } from 'esbuild';
import { AgentStore } from '../../agent-app/src/runtime/store.ts';
import { createDomainHooks } from '../../agent-app/src/runtime/domains/hooks.ts';
import { createMemoryDomainWith, type MemoryDomainOptions } from '../../agent-app/src/runtime/domains/memory.ts';
import type { DomainContext } from '../../agent-app/src/runtime/domains/types.ts';
import { AuditLog } from '../src/audit.ts';
import { memoryAccess } from '../src/memory-policy.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';
import { fakeHindsight } from './fakes/fake-hindsight.ts';
import { fakeModel } from './fakes/fake-model.ts';

const SECRET_BOX = { isEncryptionAvailable: () => true, encryptString: (text: string) => Buffer.from(`enc:${text}`), decryptString: (data: Buffer) => data.toString().slice(4) };
const NOTE_A = 'Quarterly close uses the ledger export named LEDGER-ALPHA-7731 every month end.';
const NOTE_B = 'Bob prefers the vendor accrual report VENDOR-BRAVO-2290 for audits.';

function realCore(dir: string): NonNullable<MemoryDomainOptions['core']> {
  const out = join(dir, 'core-hindsight.cjs');
  buildSync({ entryPoints: [join(import.meta.dirname, '../../agent-app/vendor/muster-runtime/packages/core/src/hindsight.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  return createRequire(import.meta.url)(out) as NonNullable<MemoryDomainOptions['core']>;
}

async function world(t: TestContext, withModel: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'hindsight-sim-'));
  const model = await fakeModel();
  const hindsight = await fakeHindsight(withModel ? { modelEndpoint: model.endpoint } : {});
  // The "model" answers from what reflect sent it: it repeats the memory lines, so what it was shown is what comes back.
  model.respondWith(r => ({ text: `From memory: ${(JSON.stringify(r.body.messages).match(/(?:\\n)- [^\\]+/g) ?? []).join(' ')}` }));
  const store = new SqliteServerStore(join(dir, 'server.db'));
  const agent = new AgentStore(join(dir, 'agent'));
  t.after(async () => { agent.close(); await store.close(); model.close(); hindsight.close(); rmSync(dir, { recursive: true, force: true }); });
  for (const id of ['a', 'b', 'admin']) await store.createUser({ id, username: id, displayName: id, role: id === 'admin' ? 'admin' : 'member', status: 'active',
    email: null, passwordHash: null, authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
  const folder = agent.addFolder(dir, 'Shared folder');
  const one = agent.createProject('Alpha', '', [folder.id]), two = agent.createProject('Beta', '', [folder.id]);
  for (const p of [one, two]) for (const userId of ['a', 'b'])
    await store.setProjectAccess({ userId, projectId: p.id, role: userId === 'a' ? 'owner' : 'editor', grantedBy: 'admin', memberId: null, createdAt: '' });
  const context: DomainContext = {
    memoryAccess: () => memoryAccess.getStore() ?? { account: '', engine: 'off' }, dataDir: join(dir, 'agent'), store: agent, db: () => agent.database(),
    emit() {}, emitSnapshot() {}, folderFor: id => { const f = agent.folder(id); if (!f) throw new Error('Folder does not exist.'); return f; },
    invoke: (async (command: string) => { throw new Error(`unexpected ${command}`); }) as DomainContext['invoke'], hooks: createDomainHooks().hooks,
  };
  const domain = createMemoryDomainWith({ env: { HINDSIGHT_API_URL: hindsight.base }, core: realCore(dir), secretBox: () => SECRET_BOX, recallTimeoutMs: 20_000 })(context);
  t.after(() => domain.dispose?.());
  const snapshot = () => agent.snapshot();
  const runtime = { running: true, snapshot, cachedSnapshot: snapshot, invoke: async (command: string, input: Record<string, unknown>) => domain.handlers[command]!(input) };
  const ctx = { store, runtime, audit: new AuditLog(store) } as unknown as RpcContext;
  const call = (id: string, command: string, input: Record<string, unknown> = {}) => dispatch(ctx, { user: { id, role: id === 'admin' ? 'admin' : 'member' } as UserRecord, via: 'token' }, command, input) as Promise<any>;
  const folderId = (p: { id: string }) => `project:${p.id}`;
  let serial = 0;
  const remember = (id: string, p: { id: string }, text: string) => call(id, 'memory.rememberText', { projectId: p.id, folderId: folderId(p), text });
  const reflect = (id: string, p: { id: string }, query: string) => call(id, 'memory.reflect', { projectId: p.id, folderId: folderId(p), query, requestId: `r-${++serial}`, budget: 'mid' });
  const recall = (id: string, p: { id: string }, query: string) => call(id, 'memory.recall', { projectId: p.id, folderId: folderId(p), query, budget: 'mid' });
  const bankOf = async (id: string, p: { id: string }) => (await call(id, 'memory.status', { projectId: p.id, folderId: folderId(p) })).bankId as string;
  return { dir, store, model, hindsight, one, two, call, remember, reflect, recall, bankOf };
}

// Spec: MUS-SPEC-11-1292A (docs/spec/clauses/11-memory.md#mus-spec-11-1292a)
test('SIMULATED Hindsight: the real-engine live suite (retain, recall, per-person privacy, organisation default, workspace override, revocation, secrets) passes against the fake engine over HTTP, which proves the harness and the suite are wired and the suite fails on a leak', async t => {
  const hindsight = await fakeHindsight();
  t.after(() => hindsight.close());
  // NODE_TEST_CONTEXT would make the child a silent worker of this run; it must be a run of its own.
  const { NODE_TEST_CONTEXT: _inherited, ...environment } = process.env;
  // Asynchronous on purpose: the fake engine lives in this process and must keep answering while the child runs.
  const run = (url: string) => new Promise<{ status: number | null; stdout: string; stderr: string }>(done => {
    const child = spawn(process.execPath, ['--experimental-transform-types', '--test', '--test-concurrency=1', '--test-reporter=tap', join(import.meta.dirname, 'hindsight-live.test.ts')],
      { env: { ...environment, HINDSIGHT_LIVE_URL: url }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', c => { stdout += c; }); child.stderr.on('data', c => { stderr += c; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
    child.on('close', status => { clearTimeout(timer); done({ status, stdout, stderr }); });
  });
  const honest = await run(hindsight.base);
  assert.equal(honest.status, 0, `${honest.stdout.slice(-1500)}\n${honest.stderr.slice(-800)}`);
  assert.match(honest.stdout, /# pass 1\b/); assert.match(honest.stdout, /# skipped 0\b/);
  assert.ok(hindsight.requests.some(r => r.method === 'POST' && r.path.endsWith('/memories')), 'the suite retained through the fake engine');
  assert.deepEqual(hindsight.controls.unhandled, [], 'every endpoint the client used is one the fake implements');
  // A fake that leaks every bank into every other bank must make the same suite fail: the suite is not passing vacuously.
  const leaky = await fakeHindsight();
  t.after(() => leaky.close());
  const proxy = await leakyProxy(leaky.base);
  t.after(() => proxy.close());
  const broken = await run(proxy.base);
  assert.notEqual(broken.status, 0, 'the live suite must fail against an engine that shares memories across banks');
});

/** An engine that answers every recall from ONE shared bank, as a misconfigured deployment would. */
async function leakyProxy(upstream: string) {
  const http = await import('node:http');
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', c => { raw += c; });
    req.on('end', async () => {
      const path = (req.url ?? '').replace(/\/banks\/[^/]+/, '/banks/shared');
      const r = await fetch(upstream + path, { method: req.method, headers: { 'content-type': 'application/json' }, ...(req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE' ? {} : { body: raw }) });
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
    });
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  return { base: `http://127.0.0.1:${port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

// Spec: MUS-SPEC-11-1292B (docs/spec/clauses/11-memory.md#mus-spec-11-1292b)
test('SIMULATED Hindsight: reflect answers each person from their own bank only; the prompt the engine builds and the model it asks never contain another person\'s note, and a member removed from the workspace is refused', async t => {
  const w = await world(t, true);
  assert.equal((await w.remember('a', w.one, NOTE_A)).hindsight, 'saved');
  assert.equal((await w.remember('b', w.one, NOTE_B)).hindsight, 'saved');
  const bankA = await w.bankOf('a', w.one), bankB = await w.bankOf('b', w.one);
  assert.ok(bankA && bankB && bankA !== bankB, 'each person has a bank of their own in the same workspace');

  const forA = await w.reflect('a', w.one, 'which ledger export does the quarterly close use');
  assert.match(forA.text, /LEDGER-ALPHA-7731/, 'control: a reflection for a does draw on a\'s note');
  assert.equal(forA.bankId, bankA);
  // b asks a's question, and a's exact words: nothing of a's reaches the prompt, the model or the answer.
  const forB = await w.reflect('b', w.one, 'which ledger export does the quarterly close use LEDGER-ALPHA-7731');
  assert.doesNotMatch(JSON.stringify(forB), /LEDGER-ALPHA-7731|ledger export named/, 'b gets none of a\'s sentence');
  assert.equal(forB.bankId, bankB);
  const promptsFor = (bank: string) => w.hindsight.reflectPrompts.filter(p => p.bank === bank).map(p => p.prompt);
  assert.ok(promptsFor(bankB).length >= 1);
  for (const prompt of promptsFor(bankB)) assert.doesNotMatch(prompt.split('Question:')[0]!, /LEDGER-ALPHA-7731/, 'the memories section of b\'s reflect prompt holds nothing of a\'s');
  const modelSawForB = w.model.requests.map(r => w.model.promptOf(r)).filter(p => p.includes('Question: which ledger export does the quarterly close use LEDGER'));
  assert.equal(modelSawForB.length, 1, 'the model route was asked b\'s question once');
  for (const prompt of modelSawForB) assert.doesNotMatch(prompt.split('Question:')[0]!, /LEDGER-ALPHA-7731/, 'and was shown none of a\'s note');
  // And the other way round.
  const bobsAsk = await w.reflect('a', w.one, 'which vendor accrual report for audits');
  assert.doesNotMatch(JSON.stringify(bobsAsk), /VENDOR-BRAVO-2290/, 'a never receives b\'s note, by recall or by reflect');
  assert.doesNotMatch(JSON.stringify(await w.recall('a', w.one, 'vendor accrual report audits')), /VENDOR-BRAVO-2290/);
  // Same person, other workspace: its own bank, so nothing of the Alpha note.
  assert.doesNotMatch(JSON.stringify(await w.reflect('a', w.two, 'which ledger export does the quarterly close use')), /LEDGER-ALPHA-7731/);
  // Every reflect request carried the asker's own bank id, never another's.
  const reflects = w.hindsight.requests.filter(r => r.path.endsWith('/reflect'));
  assert.ok(reflects.length >= 4);
  assert.equal(reflects.find(r => String(r.body?.query).includes('LEDGER-ALPHA-7731'))?.bank, bankB, 'b\'s question, even in a\'s words, was put to b\'s bank');
  // Removing b from the workspace stops b's reflect at once, before the engine is asked.
  await w.store.removeProjectAccess(w.one.id, 'b');
  const before = w.hindsight.requests.length;
  await assert.rejects(w.reflect('b', w.one, 'vendor accrual report'), /access to this project/i);
  assert.equal(w.hindsight.requests.length, before, 'a refused reflect sends nothing to the engine');
});

// Spec: MUS-SPEC-11-1292C (docs/spec/clauses/11-memory.md#mus-spec-11-1292c)
test('SIMULATED Hindsight: the organisation default and the workspace override decide before any request leaves; a local-only workspace and a locked-off organisation reach neither retain, recall nor reflect, and a person cannot widen what the workspace narrowed', async t => {
  const w = await world(t, true);
  await w.call('admin', 'server.memory.policy', { engine: 'hindsight', locked: false });
  assert.equal((await w.call('a', 'server.memory.get')).effective, 'hindsight');
  assert.equal((await w.remember('a', w.one, NOTE_A)).hindsight, 'saved');
  assert.match((await w.reflect('a', w.one, 'which ledger export does the quarterly close use')).text, /LEDGER-ALPHA-7731/, 'the organisation default reaches the engine, reflect included');

  const traffic = () => w.hindsight.requests.length;
  // Workspace Alpha is restricted to local memory; Beta still follows the default.
  await w.call('a', 'server.memory.workspace', { projectId: w.one.id, engine: 'local' });
  let mark = traffic();
  await assert.rejects(w.reflect('a', w.one, 'ledger export'), /local/i);
  await assert.rejects(w.recall('a', w.one, 'ledger export'), /local/i);
  assert.equal((await w.remember('a', w.one, 'Local-only note LOCALONLY-5521 must stay off the engine.')).hindsight, 'skipped');
  assert.equal(traffic(), mark, 'a local-only workspace sent not one request to the engine');
  assert.equal((await w.remember('a', w.two, 'Beta workspace note BETA-ONLY-4410 about month end.')).hindsight, 'saved', 'the unrestricted workspace still follows the default');
  assert.match((await w.reflect('a', w.two, 'beta workspace month end')).text, /BETA-ONLY-4410/);
  // A person's own choice cannot widen the restriction; lifting it is the owner's act and restores the old note.
  await w.call('a', 'server.memory.account', { engine: 'hindsight' });
  await assert.rejects(w.reflect('a', w.one, 'ledger'), /local/i);
  await w.call('a', 'server.memory.workspace', { projectId: w.one.id, engine: null });
  assert.match((await w.reflect('a', w.one, 'which ledger export does the quarterly close use')).text, /LEDGER-ALPHA-7731/);
  // A locked organisation "off" stops everything, for the owner too.
  await w.call('admin', 'server.memory.policy', { engine: 'off', locked: true });
  mark = traffic();
  await assert.rejects(w.reflect('a', w.one, 'ledger'), /disabled/i);
  await assert.rejects(w.recall('a', w.one, 'ledger'), /disabled/i);
  await assert.rejects(w.remember('a', w.one, 'Should not be written OFFNOTE-0001'), /disabled/i);
  assert.equal(traffic(), mark, 'a locked-off organisation sent not one request to the engine');
  assert.equal([...w.hindsight.banks.values()].flat().some(m => /OFFNOTE-0001|LOCALONLY-5521/.test(m.text)), false, 'neither refused note is in any bank');
  // The engine and the model route were only ever asked what the policy allowed.
  assert.ok(w.model.requests.every(r => !/OFFNOTE|LOCALONLY/.test(w.model.promptOf(r))));
});

// Spec: MUS-SPEC-11-1292D (docs/spec/clauses/11-memory.md#mus-spec-11-1292d)
test('SIMULATED Hindsight: secrets are scrubbed before retain, an engine without a language model reports reflect as unavailable without leaking, and an engine outage never turns a refusal into an answer', async t => {
  const w = await world(t, true);
  const saved = await w.remember('a', w.two, 'Deploy token is Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456 for the SECRETPROBE job.');
  const bank = await w.bankOf('a', w.two);
  assert.equal(saved.hindsight, 'saved', 'the note was retained, so the scrub (not a refusal) is what kept the credential out');
  assert.ok([...w.hindsight.banks.values()].flat().some(m => /SECRETPROBE/.test(m.text) && /Bearer \[redacted\]/.test(m.text)), 'the engine holds the note with the credential masked');
  assert.doesNotMatch(JSON.stringify([...w.hindsight.banks.values()]), /abcdefghijklmnopqrstuvwxyz123456/, 'the credential is in no bank');
  assert.doesNotMatch(JSON.stringify(w.hindsight.requests.map(r => r.body)), /abcdefghijklmnopqrstuvwxyz123456/, 'it never left the machine, in any request body');
  assert.doesNotMatch(JSON.stringify(w.model.requests.map(r => r.body)), /abcdefghijklmnopqrstuvwxyz123456/, 'nor reached the model route through reflect');
  assert.ok(bank);
  // An engine with no language model (LLM provider "none"): reflect is an error the person can read, and no answer is invented.
  const bare = await world(t, false);
  assert.equal((await bare.remember('a', bare.one, NOTE_A)).hindsight, 'saved');
  await assert.rejects(bare.reflect('a', bare.one, 'which ledger export'), /language model|LLM|provider|configured|failed/i);
  assert.equal(bare.model.requests.length, 0, 'no model was asked');
  // An outage: recall and reflect fail closed (error), they do not fall through to another bank or to a made-up answer.
  const down = await world(t, true);
  assert.equal((await down.remember('a', down.one, NOTE_A)).hindsight, 'saved');
  down.hindsight.controls.down = true;
  const result = await down.reflect('a', down.one, 'which ledger export').then(r => r, e => ({ error: String(e) }));
  assert.ok('error' in result, `an unreachable engine is an error, not an answer: ${JSON.stringify(result)}`);
  assert.equal(down.model.requests.length, 0, 'the model is not asked when the engine is down');
});
