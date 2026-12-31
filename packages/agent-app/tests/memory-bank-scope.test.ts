/** #1235: on a shared memory server, a repository's bank is an explicit Personal or Team choice per folder and Project. */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AgentStore} from '../src/runtime/store.ts';
import {createDomainHooks} from '../src/runtime/domains/hooks.ts';
import {createMemoryDomainWith,type MemoryDomainOptions} from '../src/runtime/domains/memory.ts';
import {createMemoryIdentity} from '../src/runtime/memory-identity.ts';
import type {DomainContext} from '../src/runtime/domains/types.ts';
import type {MemoryEntry} from '../src/shared/protocol.ts';
import type {HindsightClientLike} from '../src/runtime/hindsight-service.ts';

const REPO='git@github.com:acme/app.git', TEAM_BANK='repo-5ea3e9f8f39c0fad5a852e01';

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
const box = {isEncryptionAvailable: () => true, encryptString: (text: string) => Buffer.from(text), decryptString: (data: Buffer) => data.toString()};

/** One in-process memory server: one list of notes per bank, shared by every profile pointed at it. */
function engine() {
  const banks = new Map<string, string[]>();
  const client: HindsightClientLike = {
    retain: async (input: any) => { const list = banks.get(input.scope.id) ?? []; list.push(...input.items.map((item: {content: string}) => item.content)); banks.set(input.scope.id, list); return {bankId: input.scope.id, success: true, itemsCount: input.items.length, isAsync: false}; },
    recall: async (input: any) => ({bankId: input.scope.id, results: (banks.get(input.scope.id) ?? []).map((text, index) => ({id: `${input.scope.id}-${index}`, text, type: 'world', score: 0.9}))}),
    reflect: async () => ({bankId: 'bank', text: 'answer'}),
  } as unknown as HindsightClientLike;
  return {banks, client};
}

async function profile(t: TestContext, options: {email: string; server: ReturnType<typeof engine>; env?: Record<string, string | undefined>; folderBefore?: boolean; memoryAccess?: DomainContext['memoryAccess']}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-bank-scope-'));
  const store = new AgentStore(dataDir);
  t.after(async () => { store.close(); await rm(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}); });
  const remotes: Record<string, string> = {};
  const addFolder = async (name: string, remote?: string) => {
    const path = join(dataDir, name); await mkdir(path, {recursive: true});
    if (remote) remotes[path] = remote;
    return store.addFolder(path, name);
  };
  const identity = createMemoryIdentity({env: {}, user: () => 'unused@host', git: (args, cwd) => args.includes('user.email') ? options.email : cwd ? remotes[cwd] : undefined});
  const before = options.folderBefore ? await addFolder('app', REPO) : undefined;
  const projectBefore = before ? store.createProject('Launch 0.4', '', [before.id]) : undefined;
  const entries: MemoryEntry[] = [];
  const runtime = createDomainHooks();
  const context: DomainContext = {
    memoryAccess: options.memoryAccess, dataDir, store, db: () => store.database(), emit() {}, emitSnapshot() {},
    folderFor: id => { const found = store.folder(id); if (!found) throw new Error('Folder does not exist.'); return found; },
    invoke: (async (command: string, input: Record<string, unknown>) => {
      if (command === 'memory.list') return entries.filter(entry => entry.scopes.some(scope => input.folderId ? scope.id === input.folderId : scope.kind === 'user'));
      if (command === 'memory.add') {
        const entry: MemoryEntry = {id: `mem_${entries.length + 1}`, kind: String(input.kind), summary: String(input.summary), observedAt: new Date().toISOString(), confidence: 1, provenance: input.provenance as string[], scopes: input.scopes as MemoryEntry['scopes'], redactionState: 'none'};
        entries.push(entry); return entry;
      }
      throw new Error(`unexpected ${command}`);
    }) as DomainContext['invoke'],
    hooks: runtime.hooks,
  };
  const make = () => createMemoryDomainWith({env: options.env ?? {HINDSIGHT_API_URL: 'http://memory.shared'}, identity, core, createClient: () => options.server.client, secretBox: () => box, recallTimeoutMs: 500})(context);
  let domain = make();
  t.after(() => domain.dispose?.());
  const call = async (command: string, input: Record<string, unknown> = {}): Promise<any> => domain.handlers[command]!(input);
  const restart = () => { domain.dispose?.(); domain = make(); };
  const recall = async (folderId: string, prompt: string) => (await runtime.contributePrompt({chat: store.createChat({folderId, model: 'm', mode: 'agent'}), folder: store.folder(folderId), prompt})).text;
  return {store, identity, before, projectBefore, addFolder, call, restart, recall, dataDir};
}

/** The bank a note landed in on the shared server. */
const bankOf = (server: ReturnType<typeof engine>, text: string) => [...server.banks].find(([, notes]) => notes.includes(text))?.[0];

// Spec: MUS-SPEC-11-1235B (docs/spec/clauses/11-memory.md#mus-spec-11-1235b)
test('an existing memory server keeps existing folders on their team bank, new folders start Personal, and the choice moves saves', async t => {
  const server = engine();
  const p = await profile(t, {email: 'asha@example.com', server, folderBefore: true});
  const old = p.before!;
  // The folder that existed when the server was already set up: unchanged, Team.
  let status = await p.call('memory.status', {folderId: old.id});
  assert.equal(status.bankScope, 'team', 'an existing folder keeps its team bank');
  assert.equal(status.sharing, 'team');
  await p.call('memory.rememberText', {folderId: old.id, text: 'Old folder note'});
  assert.equal(bankOf(server, 'Old folder note'), TEAM_BANK, 'notes keep going to the bank they always went to');

  // A clone added after the update starts Personal.
  const fresh = await p.addFolder('app-2', 'https://github.com/acme/app');
  status = await p.call('memory.status', {folderId: fresh.id});
  assert.equal(status.bankScope, 'personal');
  assert.equal(status.sharing, 'private');
  await p.call('memory.rememberText', {folderId: fresh.id, text: 'New folder note'});
  assert.equal(bankOf(server, 'New folder note'), p.identity.folder(fresh, 'personal').id);
  assert.notEqual(bankOf(server, 'New folder note'), TEAM_BANK);

  // Switching changes where the next note goes; nothing moves.
  status = await p.call('memory.scope.set', {folderId: old.id, scope: 'personal'});
  assert.equal(status.bankScope, 'personal');
  assert.equal(status.sharing, 'private');
  await p.call('memory.rememberText', {folderId: old.id, text: 'After switching to Personal'});
  assert.notEqual(bankOf(server, 'After switching to Personal'), TEAM_BANK);
  assert.deepEqual(server.banks.get(TEAM_BANK), ['Old folder note'], 'the team bank keeps its notes');
  assert.equal((await p.call('memory.scope.set', {folderId: fresh.id, scope: 'team'})).bankScope, 'team');

  // A restart keeps both choices and does not pin anything new to Team.
  p.restart();
  assert.equal((await p.call('memory.status', {folderId: old.id})).bankScope, 'personal');
  assert.equal((await p.call('memory.status', {folderId: fresh.id})).bankScope, 'team');
  const third = await p.addFolder('app-3', REPO);
  p.restart();
  assert.equal((await p.call('memory.status', {folderId: third.id})).bankScope, 'personal', 'only folders that existed at the update are pinned');
  await p.call('memory.scope.set', {folderId: old.id, scope: 'team'});
  await p.call('memory.rememberText', {folderId: old.id, text: 'Back on Team'});
  assert.equal(bankOf(server, 'Back on Team'), TEAM_BANK, 'switching back reaches the old team bank again');

  // Projects are pinned the same way; one created after the update starts Personal.
  const pinnedProject = `project:${p.projectBefore!.id}`;
  assert.equal((await p.call('memory.status', {folderId: pinnedProject})).bankScope, 'team');
  await p.call('memory.rememberText', {folderId: pinnedProject, text: 'Project note on Team'});
  assert.equal(bankOf(server, 'Project note on Team'), p.identity.project({id: p.projectBefore!.id, name: 'Launch 0.4'}, old, 'team').id);
  const newProject = `project:${p.store.createProject('Launch 0.4', '', [fresh.id]).id}`;
  assert.equal((await p.call('memory.status', {folderId: newProject})).bankScope, 'personal');
  assert.equal((await p.call('memory.status', {folderId: newProject})).sharing, 'private');
  assert.equal((await p.call('memory.scope.set', {folderId: newProject, scope: 'team'})).sharing, 'team');

  // The choice only applies where a repository bank exists.
  const plain = await p.addFolder('notes');
  assert.equal((await p.call('memory.status', {folderId: plain.id})).bankScope, undefined, 'no remote: no choice to make');
  assert.equal((await p.call('memory.status', {})).bankScope, undefined, 'Personal memory: no choice to make');
  await assert.rejects(p.call('memory.scope.set', {folderId: plain.id, scope: 'team'}), /repository/);
  await assert.rejects(p.call('memory.scope.set', {scope: 'team'}));
  await assert.rejects(p.call('memory.scope.set', {folderId: 'personal', scope: 'team'}));
  await assert.rejects(p.call('memory.scope.set', {folderId: old.id, scope: 'everyone'}));

  // A profile that sets up a memory server only after the update starts every folder on Personal.
  const later = await profile(t, {email: 'asha@example.com', server, env: {}, folderBefore: true});
  await later.call('memory.config.set', {endpoint: 'http://memory.shared', autoRecall: true, autoRetain: 'ask'});
  assert.equal((await later.call('memory.status', {folderId: later.before!.id})).bankScope, 'personal');

  // A team can default every unchosen repository to Team with MUSTER_MEMORY_BANK_SCOPE; an explicit choice still wins.
  const managed = await profile(t, {email: 'asha@example.com', server, env: {HINDSIGHT_API_URL: 'http://memory.shared', MUSTER_MEMORY_BANK_SCOPE: 'team'}});
  const managedFolder = await managed.addFolder('app', REPO);
  assert.equal((await managed.call('memory.status', {folderId: managedFolder.id})).bankScope, 'team');
  await managed.call('memory.rememberText', {folderId: managedFolder.id, text: 'Managed team note'});
  assert.equal(bankOf(server, 'Managed team note'), TEAM_BANK);
  assert.equal((await managed.call('memory.scope.set', {folderId: managedFolder.id, scope: 'personal'})).bankScope, 'personal');

  // Muster Server accounts are private per account already: no choice.
  const hosted = await profile(t, {email: 'asha@example.com', server, folderBefore: true, memoryAccess: () => ({account: 'a', engine: 'auto'})});
  assert.equal((await hosted.call('memory.status', {folderId: hosted.before!.id})).bankScope, undefined);
  await assert.rejects(hosted.call('memory.scope.set', {folderId: hosted.before!.id, scope: 'team'}));
});

// Spec: MUS-SPEC-11-1235C (docs/spec/clauses/11-memory.md#mus-spec-11-1235c)
test('two people on one memory server with the same repository share notes only when both choose Team', async t => {
  const server = engine();
  const asha = await profile(t, {email: 'asha@example.com', server}), ben = await profile(t, {email: 'ben@example.org', server});
  const a = await asha.addFolder('app', 'git@github.com:Acme/App.git'), b = await ben.addFolder('src-app', 'https://github.com/acme/app');
  await asha.call('memory.rememberText', {folderId: a.id, text: 'Asha personal: interviewing at Globex on Friday'});
  await ben.call('memory.rememberText', {folderId: b.id, text: 'Ben personal: build cache lives in /tmp/ben'});
  assert.doesNotMatch(await ben.recall(b.id, 'What is happening on Friday at Globex?'), /Globex on Friday/, 'Personal: Ben never recalls Asha\'s note');
  assert.doesNotMatch(await asha.recall(a.id, 'Where does the build cache live?'), /tmp\/ben/, 'Personal: Asha never recalls Ben\'s note');

  await asha.call('memory.scope.set', {folderId: a.id, scope: 'team'});
  await ben.call('memory.scope.set', {folderId: b.id, scope: 'team'});
  await asha.call('memory.rememberText', {folderId: a.id, text: 'Team: releases are cut on Thursdays'});
  await ben.call('memory.rememberText', {folderId: b.id, text: 'Team: run pnpm test before pushing'});
  const benContext = await ben.recall(b.id, 'When are releases cut?');
  assert.match(benContext, /releases are cut on Thursdays/, 'Team: both chose it, so the note is shared');
  assert.doesNotMatch(benContext, /Globex/, 'Team never reveals what was saved on Personal');
  const ashaContext = await asha.recall(a.id, 'What should I run before pushing?');
  assert.match(ashaContext, /run pnpm test before pushing/);
  assert.doesNotMatch(ashaContext, /tmp\/ben/);
});
