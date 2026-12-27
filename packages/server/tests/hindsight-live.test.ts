// Live proof of hosted memory against a REAL Hindsight API server (vectorize-io). Skipped unless HINDSIGHT_LIVE_URL is set.
//
// The path under test is Muster's own: rpc dispatch -> memory policy (organisation default, workspace restriction, per-person
// choice, live access) -> the agent runtime's memory domain -> HindsightService -> the bundled HindsightClient -> HTTP to the server.
// Only the agent runtime around the memory domain is a small stand-in (no models, no chats).
//
// Run (the server may use LLM provider "none" + extraction mode "chunks": no key is needed, reflect is then unavailable):
//   HINDSIGHT_LIVE_URL=http://127.0.0.1:<port> node --experimental-transform-types --test --test-concurrency=1 tests/hindsight-live.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { AgentStore } from '../../agent-app/src/runtime/store.ts';
import { createDomainHooks } from '../../agent-app/src/runtime/domains/hooks.ts';
import { createMemoryDomainWith, type MemoryDomainOptions } from '../../agent-app/src/runtime/domains/memory.ts';
import type { DomainContext } from '../../agent-app/src/runtime/domains/types.ts';
import { memoryAccess } from '../src/memory-policy.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import { AuditLog } from '../src/audit.ts';
import type { UserRecord } from '../src/store/types.ts';

const LIVE = process.env.HINDSIGHT_LIVE_URL?.replace(/\/+$/, '');
const SECRET_BOX = { isEncryptionAvailable: () => true, encryptString: (text: string) => Buffer.from(`enc:${text}`), decryptString: (data: Buffer) => data.toString().slice(4) };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

/** The same bundle the app ships as dist/runtime/core-hindsight.cjs, built from the vendored source. */
function realCore(dir: string): NonNullable<MemoryDomainOptions['core']> {
  const out = join(dir, 'core-hindsight.cjs');
  buildSync({ entryPoints: [join(import.meta.dirname, '../../agent-app/vendor/muster-runtime/packages/core/src/hindsight.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'silent' });
  return createRequire(import.meta.url)(out) as NonNullable<MemoryDomainOptions['core']>;
}

async function hs(path: string, init?: RequestInit) {
  const res = await fetch(`${LIVE}${path}`, init);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

// Spec: MUS-SPEC-11-1261A (docs/spec/clauses/11-memory.md#mus-spec-11-1261a)
test('hosted memory against a real Hindsight: retain, recall, per-person privacy, organisation default and workspace override', { skip: LIVE ? false : 'set HINDSIGHT_LIVE_URL to a throwaway Hindsight server' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hindsight-live-'));
  const store = new SqliteServerStore(join(dir, 'server.db'));
  const agent = new AgentStore(join(dir, 'agent'));
  const banks = new Set<string>();
  t.after(async () => {
    // Throwaway banks only: every bank this run touched is deleted, whatever the outcome.
    for (const id of banks) await hs(`/v1/default/banks/${id}`, { method: 'DELETE' }).catch(() => {});
    agent.close(); await store.close(); rmSync(dir, { recursive: true, force: true });
  });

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
  const domain = createMemoryDomainWith({ env: { HINDSIGHT_API_URL: LIVE }, core: realCore(dir), secretBox: () => SECRET_BOX, recallTimeoutMs: 20_000 })(context);
  t.after(() => domain.dispose?.());
  const snapshot = () => agent.snapshot();
  const runtime = { running: true, snapshot, cachedSnapshot: snapshot, invoke: async (command: string, input: Record<string, unknown>) => domain.handlers[command]!(input) };
  const ctx = { store, runtime, audit: new AuditLog(store) } as unknown as RpcContext;
  const call = (id: string, command: string, input: Record<string, unknown> = {}) => dispatch(ctx, { user: { id, role: id === 'admin' ? 'admin' : 'member' } as UserRecord, via: 'token' }, command, input) as Promise<any>;
  const status = async (id: string, projectId: string) => { const s = await call(id, 'memory.status', { projectId, folderId: `project:${projectId}` }); banks.add(s.bankId ?? ''); return s; };
  const folderId = (p: { id: string }) => `project:${p.id}`;
  const recall = (id: string, p: { id: string }, query: string) => call(id, 'memory.recall', { projectId: p.id, folderId: folderId(p), query, budget: 'mid' });
  async function recallUntil(id: string, p: { id: string }, query: string, needle: RegExp) {
    for (let i = 0; i < 30; i++) { const r = await recall(id, p, query); if (r.records.some((x: { text: string }) => needle.test(x.text))) return r; await wait(1000); }
    return recall(id, p, query);
  }

  assert.equal((await hs('/health')).status, 200, 'the live Hindsight server is healthy');

  // 1. retain: a saves a note in Alpha; the save is confirmed by the real server, not a stub.
  const saved = await call('a', 'memory.rememberText', { projectId: one.id, folderId: folderId(one), text: 'Quarterly close uses the ledger export named LEDGER-ALPHA-7731 every month end.' });
  assert.equal(saved.hindsight, 'saved', JSON.stringify(saved));

  // 2. recall: a gets it back from the real engine, with the engine as the source.
  const mine = await recallUntil('a', one, 'which ledger export does the quarterly close use', /LEDGER-ALPHA-7731/);
  const hit = mine.records.find((x: { text: string }) => /LEDGER-ALPHA-7731/.test(x.text));
  assert.ok(hit, `recall returns the retained note: ${JSON.stringify(mine)}`);
  assert.equal(hit.source, 'hindsight');

  // 3. privacy: b is an editor on the same workspace and the same folder, but a's private note is in a's own bank.
  const bankA = (await status('a', one.id)).bankId, bankB = (await status('b', one.id)).bankId;
  assert.ok(bankA && bankB && bankA !== bankB, 'each person has a separate bank in the same workspace');
  const theirs = await recall('b', one, 'which ledger export does the quarterly close use');
  assert.doesNotMatch(JSON.stringify(theirs), /LEDGER-ALPHA-7731/, 'b never receives a private note');
  const rawB = await hs(`/v1/default/banks/${bankB}/memories/recall`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'LEDGER-ALPHA-7731 ledger export', budget: 'mid' }) });
  assert.doesNotMatch(JSON.stringify(rawB.body), /LEDGER-ALPHA-7731/, "the server itself holds nothing of a's note in b's bank");
  // the same person in another workspace is also separate.
  const bankAtwo = (await status('a', two.id)).bankId;
  assert.notEqual(bankAtwo, bankA, "a's Beta bank is not a's Alpha bank");
  assert.doesNotMatch(JSON.stringify(await recall('a', two, 'which ledger export does the quarterly close use')), /LEDGER-ALPHA-7731/);
  // a second person's note reaches only that person.
  assert.equal((await call('b', 'memory.rememberText', { projectId: one.id, folderId: folderId(one), text: 'Bob prefers the vendor accrual report VENDOR-BRAVO-2290 for audits.' })).hindsight, 'saved');
  assert.match(JSON.stringify(await recallUntil('b', one, 'which vendor accrual report for audits', /VENDOR-BRAVO-2290/)), /VENDOR-BRAVO-2290/);
  // Now b's bank exists and is not empty: the same question that finds a's note for a still finds nothing of a's for b.
  const search = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'which ledger export does the quarterly close use LEDGER-ALPHA-7731', budget: 'mid' }) };
  assert.match(JSON.stringify((await hs(`/v1/default/banks/${bankA}/memories/recall`, search)).body), /LEDGER-ALPHA-7731/, 'control: the same raw query does find the note in a’s bank');
  assert.doesNotMatch(JSON.stringify((await hs(`/v1/default/banks/${bankB}/memories/recall`, search)).body), /LEDGER-ALPHA-7731/, 'b’s populated bank holds nothing of a’s');
  assert.doesNotMatch(JSON.stringify(await recall('b', one, 'which ledger export does the quarterly close use LEDGER-ALPHA-7731')), /LEDGER-ALPHA-7731/);
  assert.doesNotMatch(JSON.stringify(await recall('a', one, 'which vendor accrual report for audits')), /VENDOR-BRAVO-2290/, 'a never receives b’s note');

  // 4. organisation default vs workspace override. Default engine is hindsight (an admin choice).
  await call('admin', 'server.memory.policy', { engine: 'hindsight', locked: false });
  assert.equal((await call('a', 'server.memory.get')).effective, 'hindsight');
  assert.match(JSON.stringify(await recall('a', one, 'which ledger export does the quarterly close use')), /LEDGER-ALPHA-7731/, 'the organisation default reaches the real engine');
  // The owner restricts Alpha to local memory: the engine is no longer asked for Alpha, but Beta (default) still is.
  await call('a', 'server.memory.workspace', { projectId: one.id, engine: 'local' });
  await assert.rejects(recall('a', one, 'which ledger export does the quarterly close use'), /local/i);
  const before = await hs(`/v1/default/banks/${bankA}/memories/list`).then(r => JSON.stringify(r.body).length);
  const localOnly = await call('a', 'memory.rememberText', { projectId: one.id, folderId: folderId(one), text: 'Local-only note LOCALONLY-5521 must stay off the engine.' });
  assert.equal(localOnly.hindsight, 'skipped', 'a workspace restricted to local never retains to the engine');
  assert.equal(await hs(`/v1/default/banks/${bankA}/memories/list`).then(r => JSON.stringify(r.body).length), before, 'the engine bank is unchanged by a local-only save');
  assert.doesNotMatch(JSON.stringify(await hs(`/v1/default/banks/${bankA}/memories/recall`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'LOCALONLY-5521', budget: 'mid' }) })), /LOCALONLY-5521/);
  assert.equal((await call('a', 'memory.rememberText', { projectId: two.id, folderId: folderId(two), text: 'Beta workspace note BETA-ONLY-4410 about month end.' })).hindsight, 'saved', 'a workspace without a restriction still follows the default');
  // A person's own choice cannot widen a workspace restriction; the owner can lift it.
  await call('a', 'server.memory.account', { engine: 'hindsight' });
  await assert.rejects(recall('a', one, 'ledger'), /local/i);
  await call('a', 'server.memory.workspace', { projectId: one.id, engine: null });
  assert.match(JSON.stringify(await recall('a', one, 'which ledger export does the quarterly close use')), /LEDGER-ALPHA-7731/, 'lifting the restriction restores access to the earlier note');
  // A locked organisation policy of off stops everything, even for the owner.
  await call('admin', 'server.memory.policy', { engine: 'off', locked: true });
  await assert.rejects(recall('a', one, 'ledger'), /disabled/i);
  await assert.rejects(call('a', 'memory.rememberText', { projectId: one.id, folderId: folderId(one), text: 'Should not be written OFFNOTE-0001' }), /disabled/i);
  await call('admin', 'server.memory.policy', { engine: 'hindsight', locked: false });

  // 5. revocation: removing b from the workspace stops b's own recall at once.
  await store.removeProjectAccess(one.id, 'b');
  await assert.rejects(recall('b', one, 'vendor accrual report'), /read access/i);

  // 6. no secrets in what the engine stores.
  await call('a', 'memory.rememberText', { projectId: two.id, folderId: folderId(two), text: 'Deploy token is Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456 for the SECRETPROBE job.' }).catch(() => {});
  const raw = await hs(`/v1/default/banks/${bankAtwo}/memories/recall`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'SECRETPROBE deploy token', budget: 'mid' }) });
  assert.doesNotMatch(JSON.stringify(raw.body), /abcdefghijklmnopqrstuvwxyz123456/);
});
