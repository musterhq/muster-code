/*
 * Hindsight privacy for hosted (server) memory, handoff 1222 item 7.
 * Everything here runs against an in-process fake Hindsight engine that keeps one store per bank and records which bank each call touched.
 * No network, no real account. A real Hindsight deployment is outside this file's reach (see the spec cases' Known gaps).
 */
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test, type TestContext} from 'node:test';
import {AgentStore} from '../src/runtime/store.ts';
import {createAgentService} from '../src/runtime/service.ts';
import {createDomainHooks} from '../src/runtime/domains/hooks.ts';
import {createMemoryDomainWith, type MemoryDomainOptions} from '../src/runtime/domains/memory.ts';
import {createMemoryIdentity} from '../src/runtime/memory-identity.ts';
import {hostedBank} from '../src/runtime/memory-context.ts';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {buildSync} from 'esbuild';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {DomainContext} from '../src/runtime/domains/types.ts';
import type {MemoryEntry} from '../src/shared/protocol.ts';
import type {HindsightClientLike} from '../src/runtime/hindsight-service.ts';

const identity = createMemoryIdentity({env: {}, git: () => undefined, user: () => 'tester@host'});
const core = {
  HindsightClient: class { constructor(_config: unknown) {} },
  HindsightConfigError: class extends Error {},
  resolveHindsightConfig: (env: Record<string, string | undefined> = {}) => {
    const baseUrl = env.HINDSIGHT_API_URL?.replace(/\/+$/, '');
    if (!baseUrl) throw new Error('Hindsight is not configured.');
    return {baseUrl, apiKey: env.HINDSIGHT_API_KEY, timeoutMs: 1_000, maxResponseBytes: 1_000_000, maxRequestBytes: 1_000_000};
  },
  hindsightBankId: (scope: {kind: string; id: string}) => `bank-${scope.kind}-${scope.id}`,
} as unknown as NonNullable<MemoryDomainOptions['core']>;
const box = {isEncryptionAvailable: () => true, encryptString: (text: string) => Buffer.from(`enc:${[...text].reverse().join('')}`), decryptString: (data: Buffer) => [...data.toString().slice(4)].reverse().join('')};

type Access = ReturnType<NonNullable<DomainContext['memoryAccess']>>;

/** A Hindsight engine that holds one list of texts per bank and remembers every bank it was asked about. */
function fakeEngine(behaviour: {fail?: () => boolean; beforeAnswer?: () => void | Promise<void>} = {}) {
  const banks = new Map<string, string[]>(), touched: Array<{call: string; bank: string}> = [];
  const key = (scope: {kind: string; id: string}) => `${scope.kind}:${scope.id}`;
  const client = {
    retain: async (input: any) => {
      touched.push({call: 'retain', bank: key(input.scope)});
      if (behaviour.fail?.()) throw new Error('engine unreachable');
      const list = banks.get(key(input.scope)) ?? []; banks.set(key(input.scope), list);
      for (const item of input.items) list.push(item.content);
      return {bankId: key(input.scope), success: true, itemsCount: input.items.length, isAsync: false};
    },
    recall: async (input: any) => {
      touched.push({call: 'recall', bank: key(input.scope)});
      await behaviour.beforeAnswer?.();
      if (behaviour.fail?.()) throw new Error('engine unreachable');
      return {bankId: key(input.scope), results: (banks.get(key(input.scope)) ?? []).map((text, i) => ({id: `h${i}`, text}))};
    },
    reflect: async (input: any) => {
      touched.push({call: 'reflect', bank: key(input.scope)});
      await behaviour.beforeAnswer?.();
      if (behaviour.fail?.()) throw new Error('engine unreachable');
      const basedOn = (banks.get(key(input.scope)) ?? []).map((text, i) => ({id: `h${i}`, text}));
      return {bankId: key(input.scope), text: basedOn.map(entry => entry.text).join(' / '), basedOn};
    },
  } as unknown as HindsightClientLike;
  return {client, banks, touched, everything: () => JSON.stringify([...banks.values()])};
}

/** The memory domain as the hosted server runs it: one runtime, the person arrives through `memoryAccess`. Local notes are kept per account, as the runtime's private root does. */
async function hosted(t: TestContext, access: () => Access, engine = fakeEngine()) {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-memory-privacy-'));
  const store = new AgentStore(dataDir);
  t.after(async () => { store.close(); await rm(dataDir, {recursive: true, force: true}); });
  const folder = store.addFolder(dataDir, 'Shared checkout');
  const project = store.createProject('Finance', '', [folder.id]);
  const chat = store.createChat({folderId: folder.id, model: 'm', mode: 'agent'});
  const notes = new Map<string, MemoryEntry[]>();
  const hooks = createDomainHooks();
  const context: DomainContext = {
    memoryAccess: access, dataDir, store, db: () => store.database(), emit() {}, emitSnapshot() {},
    folderFor: id => { const found = store.folder(id); if (!found) throw new Error('Folder does not exist.'); return found; },
    invoke: (async (command: string, input: Record<string, unknown>) => {
      const mine = notes.get(access().account) ?? []; notes.set(access().account, mine);
      if (command === 'memory.list') return mine.filter(entry => entry.scopes.some(scope => input.folderId ? scope.id === input.folderId : scope.kind === 'user'));
      if (command === 'memory.add') {
        const entry = {id: `mem_${mine.length + 1}_${access().account.slice(0, 4)}`, kind: String(input.kind), summary: String(input.summary), observedAt: new Date().toISOString(), confidence: 1, provenance: input.provenance, scopes: input.scopes} as MemoryEntry;
        mine.push(entry); return entry;
      }
      throw new Error(`unexpected ${command}`);
    }) as DomainContext['invoke'],
    hooks: hooks.hooks,
  };
  const domain = createMemoryDomainWith({env: {HINDSIGHT_API_URL: 'http://memory.local'}, identity, core, createClient: () => engine.client, secretBox: () => box, recallTimeoutMs: 400})(context);
  t.after(() => domain.dispose?.());
  const call = async (command: string, input: Record<string, unknown> = {}): Promise<any> => domain.handlers[command]!(input);
  return {call, store, folder, project, chat, engine, hooks, dataDir};
}

const alice: Access = {account: 'acct-alice-finance', engine: 'auto'};
const bob: Access = {account: 'acct-bob-finance', engine: 'auto'};
const admin: Access = {account: 'acct-admin-finance', engine: 'auto'};

// Spec: MUS-SPEC-11-1225A (docs/spec/clauses/11-memory.md#mus-spec-11-1225a)
test('one person\'s private memory is never recalled, reflected, browsed or contributed to a run for another person or an administrator', async t => {
  let who: Access = alice;
  const f = await hosted(t, () => who);
  await f.call('memory.config.set', {autoRecall: true, autoRetain: 'verified'});
  const secret = 'ALICE-ONLY quarterly budget is 4.2M';
  await f.call('memory.rememberText', {text: secret});
  await f.call('memory.rememberText', {folderId: f.folder.id, text: 'ALICE-ONLY folder note about the budget'});
  assert.match(f.engine.everything(), /ALICE-ONLY quarterly/);
  const prompt = () => f.hooks.contributePrompt({chat: f.chat, folder: f.folder, prompt: 'what is the budget'});
  assert.match(JSON.stringify(await prompt()), /ALICE-ONLY/, 'the owner does get their own memory');
  for (const other of [bob, admin]) {
    who = other;
    f.engine.touched.length = 0;
    const seen = JSON.stringify([
      await f.call('memory.browse', {query: 'budget'}), await f.call('memory.browse', {folderId: f.folder.id, query: 'budget'}),
      await f.call('memory.recall', {query: 'budget'}), await f.call('memory.recall', {folderId: f.folder.id, query: 'budget'}),
      await f.call('memory.reflect', {query: 'budget', requestId: 'r1'}), await f.call('memory.list', {}).catch(() => null),
      await prompt(),
    ]);
    assert.doesNotMatch(seen, /ALICE-ONLY|4\.2M/);
  }
  // The engine was only ever asked about banks that belong to the caller. Alice's own banks are keyed by her account; nobody else's calls name them.
  const owned = (access: Access) => new Set(['personal', f.folder.id, `project:${f.project.id}`].map(id => { const bank = hostedBank(access.account, id); return `${bank.kind}:${bank.id}`; }));
  for (const [person, mine] of [[bob, owned(bob)], [admin, owned(admin)]] as const) {
    who = person; f.engine.touched.length = 0;
    await f.call('memory.recall', {query: 'budget'}); await f.call('memory.recall', {folderId: f.folder.id, query: 'budget'});
    await f.call('memory.reflect', {query: 'budget', requestId: 'r9'}); await prompt();
    assert.ok(f.engine.touched.length > 0);
    for (const call of f.engine.touched) assert.ok(mine.has(call.bank), `${person.account} reached ${call.bank}`);
  }
});

// Spec: MUS-SPEC-11-1225B (docs/spec/clauses/11-memory.md#mus-spec-11-1225b)
test('work with no signed-in person (scheduled, background, watch) has no memory access at all', async t => {
  // The memory core ships as a built bundle beside the runtime; point at it (MUSTER_CORE_MEMORY_DIR overrides, e.g. a build made elsewhere).
  const here = dirname(fileURLToPath(import.meta.url)), dist = process.env.MUSTER_CORE_MEMORY_DIR ?? resolve(here, '../dist/runtime');
  if (!existsSync(join(dist, 'core-memory.cjs'))) { t.skip(`the built memory core is missing: ${dist}`); return; }
  Object.assign(globalThis, {__dirname: dist, __filename: join(dist, 'service.cjs')});
  // The memory core falls back to $HOME/.muster when its working folder is missing. A scratch HOME keeps any such write out of a real profile, and proves none happens.
  const home = await mkdtemp(join(tmpdir(), 'muster-memory-home-')), realHome = process.env.HOME;
  process.env.HOME = home;
  t.after(async () => { process.env.HOME = realHome; await rm(home, {recursive: true, force: true}); });
  t.after(() => { delete (globalThis as Record<string, unknown>).__dirname; delete (globalThis as Record<string, unknown>).__filename; });
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-memory-background-'));
  t.after(() => rm(dataDir, {recursive: true, force: true}));
  let who: Access = alice;
  const service = createAgentService({dataDir, memoryAccess: () => who, provider: {info: () => [], run: async () => ({status: 'completed' as const, finalMessage: ''}), stop: async () => true, dispose() {}} as never, onEvent() {}});
  t.after(() => service.dispose());
  const note = await service.invoke('memory.rememberText' as never, {text: 'ALICE-ONLY private note'} as never);
  assert.ok(note);
  // Real runtime, real private roots: a second person and an administrator see none of it.
  for (const other of [bob, admin]) {
    who = other;
    assert.doesNotMatch(JSON.stringify(await service.invoke('memory.browse' as never, {} as never)), /ALICE-ONLY/);
    assert.doesNotMatch(JSON.stringify(await service.invoke('memory.list' as never, {} as never)), /ALICE-ONLY/);
  }
  // Nobody signed in: what a scheduled run, a connector wake-up or any work outside a request sees.
  who = {account: '', engine: 'off'};
  for (const command of ['memory.rememberText', 'memory.browse', 'memory.list', 'memory.recall', 'memory.reflect', 'memory.status', 'memory.share', 'memory.directives.list'])
    await assert.rejects(service.invoke(command as never, {text: 'x', query: 'x', requestId: 'r', projectId: 'p'} as never), /disabled/i, command);
  who = alice;
  assert.match(JSON.stringify(await service.invoke('memory.browse' as never, {} as never)), /ALICE-ONLY/, 'the owner still has it afterwards');
  assert.equal(existsSync(join(home, '.muster')), false, 'private memory never falls back to the server account\'s shared home folder');
});

// Spec: MUS-SPEC-11-1225C (docs/spec/clauses/11-memory.md#mus-spec-11-1225c)
test('a failing or unreachable engine never moves a private write or recall to another scope, engine or the workspace bank', async t => {
  let down = true, who: Access = {...alice, engine: 'hindsight'};
  const f = await hosted(t, () => who, fakeEngine({fail: () => down}));
  await f.call('memory.config.set', {autoRecall: true, autoRetain: 'verified'});
  const saved = await f.call('memory.rememberText', {text: 'ALICE-ONLY plan while the engine is down'});
  assert.equal(saved.hindsight, 'failed');
  assert.match(saved.error, /kept in local memory/);
  assert.deepEqual([...f.engine.banks.keys()], [], 'nothing was written to any bank while the engine was down');
  assert.ok(f.engine.touched.every(call => call.call === 'retain'), 'only the private retain was attempted');
  const attempted = new Set(f.engine.touched.map(call => call.bank));
  assert.equal(attempted.size, 1, 'the write was attempted against exactly one bank (the person\'s own), never retried elsewhere');
  who = {...bob, engine: 'hindsight'};
  const projectId = f.project.id;
  assert.deepEqual((await f.call('memory.browse', {folderId: `project:${projectId}`})).records, [], 'nothing reached the workspace-shared bank');
  assert.doesNotMatch(JSON.stringify(await f.call('memory.browse', {})), /ALICE-ONLY/);
  who = {...alice, engine: 'hindsight'};
  // Recall with the engine down uses only the person's own local notes and never asks another bank.
  f.engine.touched.length = 0;
  assert.match(JSON.stringify(await f.hooks.contributePrompt({chat: f.chat, folder: f.folder, prompt: 'what is the plan'})), /ALICE-ONLY/);
  const own = new Set(['personal', f.folder.id, `project:${f.project.id}`].map(id => { const bank = hostedBank(alice.account, id); return `${bank.kind}:${bank.id}`; }));
  assert.ok(f.engine.touched.length > 0);
  for (const call of f.engine.touched) assert.ok(own.has(call.bank), `recall went to ${call.bank}`);
  // A workspace limited to local memory, or memory switched off, makes no engine call at all.
  for (const engine of ['local', 'off'] as const) {
    who = {...alice, engine}; f.engine.touched.length = 0; down = false;
    await f.call('memory.rememberText', {text: `ALICE-ONLY note while ${engine}`}).catch(() => null);
    await f.hooks.contributePrompt({chat: f.chat, folder: f.folder, prompt: 'what is the plan'});
    assert.deepEqual(f.engine.touched, [], `engine ${engine} made no Hindsight call`);
  }
});

// Spec: MUS-SPEC-11-1225D (docs/spec/clauses/11-memory.md#mus-spec-11-1225d)
test('access revoked while an engine call is in flight stops the answer from reaching the caller', async t => {
  let allowed = true;
  const access = (): Access => ({...alice, projectId: undefined, valid: async () => allowed});
  const engine = fakeEngine({beforeAnswer: () => { allowed = false; }});
  const f = await hosted(t, access, engine);
  await f.call('memory.config.set', {autoRecall: true, autoRetain: 'verified'});
  allowed = true;
  await f.call('memory.rememberText', {text: 'ALICE-ONLY quarterly budget'});
  for (const [command, input] of [['memory.recall', {query: 'budget'}], ['memory.reflect', {query: 'budget', requestId: 'r2'}], ['memory.browse', {query: 'budget'}]] as const) {
    allowed = true;
    let outcome: string;
    try { outcome = JSON.stringify(await f.call(command, {...input})); } catch (error) { outcome = `refused: ${(error as Error).message}`; }
    assert.doesNotMatch(outcome, /ALICE-ONLY/, `${command} returned memory after access was revoked`);
  }
  allowed = true;
  assert.deepEqual((await f.hooks.contributePrompt({chat: f.chat, folder: f.folder, prompt: 'budget'})).sources, [], 'a run is refused too');
});

/** The vendored engine client exactly as the app bundles it (its sources use .js specifiers, so it is bundled, not imported). */
function bundledHindsightCore(): NonNullable<MemoryDomainOptions['core']> {
  const compiled = buildSync({entryPoints: [join(import.meta.dirname, '../vendor/muster-runtime/packages/core/src/hindsight.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, define: {'import.meta.url': JSON.stringify(import.meta.url)}}).outputFiles[0]!.text;
  const loaded = {exports: {} as Record<string, unknown>};
  new Function('require', 'module', 'exports', compiled)(createRequire(import.meta.url), loaded, loaded.exports);
  return loaded.exports as unknown as NonNullable<MemoryDomainOptions['core']>;
}

/** A Hindsight engine over HTTP: it keeps what it retained per bank and answers recall in its own wire format, with a new id per copy. */
async function httpEngine(t: TestContext) {
  const banks = new Map<string, Record<string, unknown>[]>(), deletes: string[] = [];
  let next = 0;
  const server = createServer((request, response) => {
    let raw = '';
    request.on('data', chunk => { raw += chunk; });
    request.on('end', () => {
      const url = request.url ?? '', bank = /\/banks\/([^/]+)\//.exec(url)?.[1] ?? '';
      response.setHeader('content-type', 'application/json');
      if (request.method === 'DELETE') { deletes.push(url); response.statusCode = 500; response.end('{}'); return; }
      if (url.endsWith('/memories')) {
        const list = banks.get(bank) ?? []; banks.set(bank, list);
        for (const item of (JSON.parse(raw) as {items: Record<string, unknown>[]}).items) list.push({...item, id: `hs-${++next}`});
        response.end(JSON.stringify({success: true, items_count: 1, is_async: false})); return;
      }
      if (url.endsWith('/memories/recall')) {
        const results = (banks.get(bank) ?? []).map(item => ({id: item.id, text: item.content, type: 'world', document_id: item.document_id, mentioned_at: item.timestamp, metadata: item.metadata, tags: item.tags}));
        response.end(JSON.stringify({results})); return;
      }
      response.statusCode = 404; response.end('{}');
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return {endpoint: `http://127.0.0.1:${(server.address() as {port: number}).port}`, banks, deletes};
}

// Spec: MUS-SPEC-11-1279A (docs/spec/clauses/11-memory.md#mus-spec-11-1279a)
test('a deleted note\'s engine copy (same document_id) never reaches the run context', async t => {
  const engine = await httpEngine(t);
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-memory-engine-delete-'));
  const store = new AgentStore(dataDir);
  t.after(async () => { store.close(); await rm(dataDir, {recursive: true, force: true}); });
  const folder = store.addFolder(dataDir, 'Billing');
  const chat = store.createChat({folderId: folder.id, model: 'm', mode: 'agent'});
  const notes: MemoryEntry[] = [];
  const hooks = createDomainHooks();
  const context: DomainContext = {
    dataDir, store, db: () => store.database(), emit() {}, emitSnapshot() {},
    folderFor: id => { const found = store.folder(id); if (!found) throw new Error('Folder does not exist.'); return found; },
    invoke: (async (command: string, input: Record<string, unknown>) => {
      if (command === 'memory.list') return notes.filter(entry => entry.scopes.some(scope => input.folderId ? scope.id === input.folderId : scope.kind === 'user'));
      if (command === 'memory.add') {
        const entry = {id: `mem_${notes.length + 1}`, kind: String(input.kind), summary: String(input.summary), observedAt: new Date().toISOString(), confidence: 1, provenance: input.provenance, scopes: input.scopes, redactionState: 'none'} as MemoryEntry;
        notes.push(entry); return entry;
      }
      throw new Error(`unexpected ${command}`);
    }) as DomainContext['invoke'],
    hooks: hooks.hooks,
  };
  const domain = createMemoryDomainWith({env: {HINDSIGHT_API_URL: engine.endpoint}, identity, core: bundledHindsightCore(), secretBox: () => box, recallTimeoutMs: 2_000})(context);
  t.after(() => domain.dispose?.());
  const call = async (command: string, input: Record<string, unknown> = {}): Promise<any> => domain.handlers[command]!(input);
  const prompt = async () => JSON.stringify(await hooks.contributePrompt({chat, folder, prompt: 'Which port does the API server use in development?'}));

  const old = await call('memory.rememberText', {folderId: folder.id, text: 'The API server runs on port 8080 in development.'});
  assert.equal(old.hindsight, 'saved');
  assert.match(JSON.stringify(await call('memory.recall', {folderId: folder.id, query: 'port'})), /port 8080/, 'the engine holds its own copy, under its own id');
  assert.match(await prompt(), /port 8080/);
  assert.deepEqual(await call('memory.delete', {folderId: folder.id, id: old.local.id}), {deleted: true});
  assert.doesNotMatch(await prompt(), /8080/, 'the engine copy of a deleted note never reaches a run');
  assert.doesNotMatch(JSON.stringify(await call('memory.browse', {folderId: folder.id, query: 'port'})), /8080/);
  assert.doesNotMatch(JSON.stringify(await call('memory.recall', {folderId: folder.id, query: 'port'})), /8080/);
  assert.deepEqual((await call('memory.deletes.list', {folderId: folder.id})).deletes.map((row: {documentId: string}) => row.documentId), [old.local.id], 'the engine document delete is queued');

  // A correction replaces the old note everywhere, its engine copy included.
  const wrong = await call('memory.rememberText', {folderId: folder.id, text: 'The API server listens on port 4000 in development.'});
  await call('memory.correct', {folderId: folder.id, id: wrong.local.id, source: 'local', text: 'The API server listens on port 3000 in development.'});
  const after = await prompt();
  assert.doesNotMatch(after, /4000/, 'the corrected note\'s engine copy is not recalled');
  assert.match(after, /port 3000/);
});

// Spec: MUS-SPEC-11-1225E (docs/spec/clauses/11-memory.md#mus-spec-11-1225e)
test('a published workspace note can be withdrawn by the person who published it and by nobody else', async t => {
  let who: Access = {...alice, projectId: undefined, team: undefined};
  let project = '';
  const f = await hosted(t, () => ({...who, team: 'team-finance', projectId: project}));
  project = f.project.id;
  const folderId = `project:${project}`;
  await f.call('memory.rememberText', {folderId, text: 'ALICE-ONLY draft'});
  const published = await f.call('memory.share', {projectId: project, text: 'Release Friday', kind: 'fact', sourceId: 'private', provenance: ['x']});
  who = bob;
  assert.deepEqual((await f.call('memory.browse', {folderId})).records.map((r: any) => r.text), ['Release Friday']);
  await assert.rejects(f.call('memory.unshare', {projectId: project, id: published.local.id}), /publish|withdraw|not/i, 'another person cannot withdraw it');
  assert.equal((await f.call('memory.browse', {folderId})).records.length, 1);
  who = alice;
  assert.deepEqual(await f.call('memory.unshare', {projectId: project, id: published.local.id}), {withdrawn: true});
  who = bob;
  assert.deepEqual((await f.call('memory.browse', {folderId})).records, []);
  who = alice;
  await assert.rejects(f.call('memory.unshare', {projectId: project, id: published.local.id}), /not/i, 'withdrawing twice is refused, not silently accepted');
  assert.match(JSON.stringify(await f.call('memory.browse', {folderId})), /ALICE-ONLY draft/, 'her private note is untouched');
  await assert.rejects(f.call('memory.unshare', {projectId: project, id: 'no-such-id'}), /not/i);
});
