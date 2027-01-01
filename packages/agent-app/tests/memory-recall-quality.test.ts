/*
 * Recall precision of the default install (no memory engine), measured through the real run contributor.
 * Synthetic notes only: 8 personal (5 preferences) and 16 for one repository, and 18 requests, each labelled with the notes a
 * careful person would want the agent to see. Same fixture as the #1279 engine audit's harness.
 */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {AgentStore} from '../src/runtime/store.ts';
import {createDomainHooks} from '../src/runtime/domains/hooks.ts';
import {createMemoryDomainWith} from '../src/runtime/domains/memory.ts';
import {createMemoryIdentity} from '../src/runtime/memory-identity.ts';
import type {DomainContext} from '../src/runtime/domains/types.ts';
import type {MemoryEntry} from '../src/shared/protocol.ts';
import type {MemorySaveResult} from '../src/shared/domains/memory-protocol.ts';

type Kind = 'fact' | 'preference' | 'decision' | 'lesson';

// Spec: MUS-SPEC-11-1279B (docs/spec/clauses/11-memory.md#mus-spec-11-1279b)
test('saved preferences no longer crowd out the notes a request needs', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-recall-quality-'));
  await mkdir(join(dataDir, 'workspace-memory'), {recursive: true}); // local memory exists, so recall joins runs
  const store = new AgentStore(dataDir);
  t.after(async () => { store.close(); await rm(dataDir, {recursive: true, force: true}); });
  const folder = store.addFolder(dataDir, 'billing-api');
  const chat = store.createChat({folderId: folder.id, model: 'm', mode: 'agent'});
  let n = 0;
  const entry = (scope: 'p' | 'f', kind: Kind, summary: string, daysAgo = 3): MemoryEntry => ({
    id: `${scope}${++n}`, summary, kind, confidence: 1, redactionState: 'none', provenance: ['Manual entry'],
    scopes: [scope === 'p' ? {kind: 'user', id: 'local'} : {kind: 'workspace', id: folder.id}], observedAt: new Date(Date.now() - daysAgo * 864e5).toISOString(),
  });
  const personal = [
    entry('p', 'preference', 'I prefer pnpm over npm for JavaScript projects.'),
    entry('p', 'preference', 'Write commit messages in the imperative mood, under 72 characters.'),
    entry('p', 'preference', 'Keep pull request descriptions to five bullets or fewer.'),
    entry('p', 'preference', 'Answer in British English spelling.'),
    entry('p', 'fact', 'My working hours are 9:00 to 17:30 Europe/Berlin.'),
    entry('p', 'fact', 'My GitHub handle is asha-dev.'),
    entry('p', 'preference', 'Use tabs, not spaces, in Go files.'),
    entry('p', 'fact', 'I am on call for the billing service every second week.'),
  ];
  const repo = [
    entry('f', 'fact', 'The API server runs on port 8080 in development.', 60),
    entry('f', 'fact', 'The API server now runs on port 3000 in development (moved from 8080).', 1),
    entry('f', 'fact', 'Database migrations live in db/migrations and run with make migrate.'),
    entry('f', 'fact', 'Database migrations live in db/migrations and are run with `make migrate`.'),
    entry('f', 'decision', 'We decided to use Postgres 16, not MySQL, for the billing service.'),
    entry('f', 'fact', 'Feature flags are read from config/flags.yaml at startup.'),
    entry('f', 'lesson', 'Run the test suite with pnpm test -- --runInBand; parallel runs flake on CI.'),
    entry('f', 'fact', 'The staging deploy uses the deploy-staging GitHub workflow and needs approval from ops.'),
    entry('f', 'fact', 'Background jobs run on BullMQ with Redis 7; the queue is named billing-jobs.'),
    entry('f', 'decision', 'Monetary amounts are stored as integer cents, never floats.'),
    entry('f', 'fact', 'The frontend is a Vite React app under web/; start it with pnpm dev.'),
    entry('f', 'lesson', 'Playwright end-to-end tests need the API running first; start it with make api.'),
    entry('f', 'fact', 'Logs are shipped to Loki; query them with the logcli tool.'),
    entry('f', 'fact', 'Environment variables are loaded from .env.local, which is git-ignored.'),
    entry('f', 'decision', 'Authentication uses short-lived JWTs (15 minutes) with refresh tokens in an httpOnly cookie.'),
    entry('f', 'fact', 'The OpenAPI spec lives in api/openapi.yaml and generates the TypeScript client.'),
  ];
  const all = [...personal, ...repo];
  const id = (start: string) => all.find(note => note.summary.startsWith(start))!.id;
  const requests: [string, string[]][] = [
    ['Which port does the API server use in development?', [id('The API server now')]],
    ['How do I run database migrations?', [id('Database migrations live in db/migrations and run'), id('Database migrations live in db/migrations and are')]],
    ['How do I run the tests?', [id('Run the test suite'), id('Playwright end-to-end')]],
    ['The e2e tests fail to connect, what should I check?', [id('Playwright end-to-end')]],
    ['Add a new column for the invoice total', [id('Monetary amounts'), id('Database migrations live in db/migrations and run'), id('We decided to use Postgres')]],
    ['Deploy this branch to staging', [id('The staging deploy')]],
    ['Why is the billing job queue backing up?', [id('Background jobs run on BullMQ')]],
    ['Start the frontend dev server', [id('The frontend is a Vite')]],
    ['Where are the logs for yesterday\'s outage?', [id('Logs are shipped to Loki')]],
    ['Add a feature flag for the new checkout', [id('Feature flags are read')]],
    ['Users get logged out after 15 minutes, is that expected?', [id('Authentication uses short-lived')]],
    ['Regenerate the API client after changing an endpoint', [id('The OpenAPI spec')]],
    ['Set up a new JavaScript package in this repo', [id('I prefer pnpm')]],
    ['Write the commit message for this change', [id('Write commit messages')]],
    ['Open a pull request for this fix', [id('Keep pull request descriptions'), id('Write commit messages')]],
    ['Which database are we using?', [id('We decided to use Postgres')]],
    ['continue', []],
    ['Fix the typo in the README', []],
  ];
  const hooks = createDomainHooks();
  const context: DomainContext = {
    dataDir, store, db: () => store.database(), emit() {}, emitSnapshot() {},
    folderFor: folderId => { const found = store.folder(folderId); if (!found) throw new Error('Folder does not exist.'); return found; },
    invoke: (async (command: string, input: Record<string, unknown>) => {
      if (command === 'memory.list') return all.filter(note => note.scopes.some(scope => input.folderId ? scope.id === input.folderId : scope.kind === 'user'));
      throw new Error(`unexpected ${command}`);
    }) as DomainContext['invoke'],
    hooks: hooks.hooks,
  };
  const domain = createMemoryDomainWith({env: {}, identity: createMemoryIdentity({env: {}, git: () => undefined, user: () => 'tester@host'})})(context);
  t.after(() => domain.dispose?.());

  const ids = (text: string) => [...text.matchAll(/ · id ([pf]\d+)\b/g)].map(match => match[1]!);
  let relevant = 0, factSlots = 0, found = 0, wanted = 0;
  const preferences = new Set(personal.filter(note => note.kind === 'preference').map(note => note.id));
  const runs: {request: string; gold: string[]; picked: string[]; extra: string[]}[] = [];
  for (const [request, gold] of requests) {
    const {text} = await hooks.contributePrompt({chat, folder, prompt: request});
    // Notes chosen for this request come first; standing preferences, if any, follow on their own line and take no note slot.
    const [notes = '', standing = ''] = text.split(/\nStanding preferences\b/);
    const picked = ids(notes), extra = ids(standing);
    runs.push({request, gold, picked, extra});
    factSlots += picked.length; relevant += picked.filter(note => gold.includes(note)).length;
    wanted += gold.length; found += gold.filter(note => picked.includes(note) || extra.includes(note)).length;
  }
  const precision = relevant / factSlots;
  assert.ok(precision >= 0.4, `precision of the recalled notes is ${precision.toFixed(2)} over ${factSlots} notes (needs 0.40 or more)`);
  assert.ok(found / wanted >= 0.6, `recall of the wanted notes is ${(found / wanted).toFixed(2)} (needs 0.60 or more)`);
  for (const {request, gold, picked, extra} of runs) {
    if (request === 'continue' || request.startsWith('Fix the typo')) assert.ok(picked.length + extra.length <= 2, `"${request}" injects at most two notes (got ${picked.length + extra.length})`);
    assert.ok(picked.every(note => !preferences.has(note) || gold.includes(note)), `"${request}": a preference that shares no word with the request takes no note slot (got ${picked.join(', ')})`);
    assert.ok(extra.length <= 2, `"${request}": at most two standing preferences ride along (got ${extra.length})`);
    assert.ok(extra.every(note => preferences.has(note)), `"${request}": only preferences ride along unmatched`);
  }
  assert.ok(ids((await hooks.contributePrompt({chat, folder, prompt: 'Write the commit message for this change'})).text.split(/\nStanding preferences\b/)[0]!).includes(id('Write commit messages')), 'a preference that matches the request is recalled as a note');
});

// Spec: MUS-SPEC-11-1301A (docs/spec/clauses/11-memory.md#mus-spec-11-1301a)
test('a later topic in a chat is recalled, a contradicting pair never rides together, and saving the same text twice gives duplicateOf', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'muster-recall-1301-'));
  await mkdir(join(dataDir, 'workspace-memory'), {recursive: true});
  const store = new AgentStore(dataDir);
  t.after(async () => { store.close(); await rm(dataDir, {recursive: true, force: true}); });
  const folder = store.addFolder(dataDir, 'billing-api');
  const chat = store.createChat({folderId: folder.id, model: 'm', mode: 'agent'});
  const scope = {kind: 'workspace', id: folder.id};
  const note = (id: string, summary: string, daysAgo: number, kind: Kind = 'fact'): MemoryEntry => ({id, summary, kind, confidence: 1, redactionState: 'none', provenance: ['Manual entry'], scopes: [scope], observedAt: new Date(Date.now() - daysAgo * 864e5).toISOString()});
  const notes: MemoryEntry[] = [
    note('old-port', 'The API server runs on port 8080 in development.', 60),
    note('new-port', 'The API server runs on port 3000 in development.', 1),
    note('tests', 'The test suite runs with pnpm test -- --runInBand.', 3, 'lesson'),
    note('server', 'The API server logs go to logs/api.log in development.', 2),
    note('deploy', 'The staging deploy needs approval from ops.', 4),
  ];
  const hooks = createDomainHooks();
  const context: DomainContext = {
    dataDir, store, db: () => store.database(), emit() {}, emitSnapshot() {},
    folderFor: folderId => { const found = store.folder(folderId); if (!found) throw new Error('Folder does not exist.'); return found; },
    invoke: (async (command: string, input: Record<string, unknown>) => {
      if (command === 'memory.list') return notes.filter(entry => entry.scopes.some(s => input.folderId ? s.id === input.folderId : s.kind === 'user'));
      if (command === 'memory.add') { const entry: MemoryEntry = {id: `mem_${notes.length + 1}`, kind: String(input.kind), summary: String(input.summary), observedAt: new Date().toISOString(), confidence: 1, provenance: input.provenance as string[], scopes: input.scopes as MemoryEntry['scopes'], redactionState: 'none'}; notes.push(entry); return entry; }
      throw new Error(`unexpected ${command}`);
    }) as DomainContext['invoke'],
    hooks: hooks.hooks,
  };
  const domain = createMemoryDomainWith({env: {}, identity: createMemoryIdentity({env: {}, git: () => undefined, user: () => 'tester@host'})})(context);
  t.after(() => domain.dispose?.());
  const ids = (text: string) => [...text.matchAll(/ · id ([\w-]+)/g)].map(match => match[1]!);

  // Turn 1 asked about the server port; turn 2 asks about tests. The current message's words outweigh the earlier ones.
  store.appendItem(chat.id, 'user', 'Which port does the API server use in development?');
  const turn1 = (await hooks.contributePrompt({chat, folder, prompt: 'Which port does the API server use in development?'})).text;
  store.appendItem(chat.id, 'user', 'How do I run the tests?');
  const turn2 = (await hooks.contributePrompt({chat, folder, prompt: 'How do I run the tests?'})).text;
  assert.ok(ids(turn2).includes('tests'), `turn 2 recalls the test-suite note (got ${ids(turn2).join(', ')})`);
  assert.ok(ids(turn2).indexOf('tests') < ids(turn2).indexOf('server'), `and ranks it ahead of a note that matches only the earlier question (got ${ids(turn2).join(', ')})`);

  for (const text of [turn1, turn2]) assert.ok(!(ids(text).includes('old-port') && ids(text).includes('new-port')), 'the 8080 and 3000 notes never ride together');
  assert.ok(ids(turn1).includes('new-port') && !ids(turn1).includes('old-port'), 'the newest of the two is kept');
  assert.match(turn1, /port 3000 in development\. \(replaces an older note\)/);
  assert.doesNotMatch(turn1, /8080/);
  assert.match(turn1, /1 older contradicting note left out/);

  const first = await domain.handlers['memory.rememberText']!({folderId: folder.id, text: 'Invoices are numbered per customer, starting at 1000.'}) as MemorySaveResult;
  assert.equal(first.duplicateOf, undefined);
  const again = await domain.handlers['memory.rememberText']!({folderId: folder.id, text: 'Invoices are numbered per customer, starting at 1000.'}) as MemorySaveResult;
  assert.equal(again.duplicateOf, first.local!.id, 'the second save names the note that already says it');
  assert.equal(again.local!.id, first.local!.id);
  assert.equal(notes.filter(entry => entry.summary.startsWith('Invoices')).length, 1, 'no second copy is stored');
  const other = await domain.handlers['memory.rememberText']!({text: 'Invoices are numbered per customer, starting at 1000.'}) as MemorySaveResult;
  assert.equal(other.duplicateOf, undefined, 'a note in another scope is not a duplicate');
});
