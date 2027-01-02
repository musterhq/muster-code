/** #1331 part 4: the runtime keeps each chat's links to pull requests and issues (`chat.links.*`), survives a restart, answers
 *  the reverse lookup, imports the old renderer-only `muster.chatPulls.v1` entries once, and records who made each link. */
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentService} from '../src/runtime/service.ts';
import {toIssueSummary} from '../src/runtime/github.ts';
import type {ProviderAdapter} from '../src/runtime/provider.ts';
import type {AgentEvent} from '../src/shared/protocol.ts';
import {chatLinkKey, parseChatLinkUrl, resolveLinkPullRequestInput, sortLinks, type ChatLink, type LinkRankStatus} from '../src/shared/chat-links.ts';

const provider: ProviderAdapter = {
  info: () => [{id: 'hybrow', name: 'Hybrow', available: true, identityMasked: 'Hidden', bindingId: 'gateway', models: [{id: 'claude/claude-fable-5', name: 'Fable'}]}],
  async run() { return {status: 'completed', finalMessage: 'done'}; }, async stop() { return true; }, dispose() {},
};
async function directory(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), 'muster-links-'));
  t.after(async () => { for (let attempt = 0; attempt < 5; attempt++) { try { await rm(path, {recursive: true, force: true}); return; } catch { await new Promise(resolve => setTimeout(resolve, 50)); } } });
  return path;
}
const pr = (number: number, repo = 'acme/widgets') => ({kind: 'pr' as const, host: 'github.com', repo, number});
const issue = (number: number, repo = 'acme/widgets') => ({kind: 'issue' as const, host: 'github.com', repo, number});
function start(dataDir: string, events: AgentEvent[] = []) { return createAgentService({dataDir, provider, onEvent: event => events.push(event)}); }

// Spec: MUS-SPEC-08-1333A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1333a)
test('#1331 a chat keeps many links: add once, dedupe case-insensitively, remove, and emit chatLinksChanged', async t => {
  const events: AgentEvent[] = [];
  const service = start(await directory(t), events); t.after(() => service.dispose());
  const chat = await service.invoke('chat.create', {});
  const first = await service.invoke('chat.links.add', {chatId: chat.id, url: 'https://github.com/acme/widgets/pull/7', source: 'user'});
  assert.equal(first.added, true);
  assert.deepEqual({...first.link, addedAt: ''}, {...pr(7), source: 'user', addedAt: ''});
  const again = await service.invoke('chat.links.add', {chatId: chat.id, target: {kind: 'pr', host: 'GitHub.com', repo: 'ACME/Widgets', number: 7}, source: 'agent'});
  assert.equal(again.added, false, 'the same pull request in another case is the same link');
  assert.equal(again.link.source, 'user', 'a second add keeps the first source');
  await service.invoke('chat.links.add', {chatId: chat.id, url: 'https://github.com/acme/widgets/issues/11'});
  await service.invoke('chat.links.add', {chatId: chat.id, target: pr(9, 'acme/api'), source: 'created'});
  assert.deepEqual((await service.invoke('chat.links.list', {chatId: chat.id})).map(chatLinkKey), [chatLinkKey(pr(7)), chatLinkKey(issue(11)), chatLinkKey(pr(9, 'acme/api'))]);
  const snapshot = await service.invoke('app.snapshot', undefined);
  assert.equal(snapshot.chats.find(item => item.id === chat.id)?.links?.length, 3, 'the snapshot carries the chat record’s links');
  assert.deepEqual(await service.invoke('chat.links.remove', {chatId: chat.id, target: issue(11)}), {removed: true});
  assert.deepEqual(await service.invoke('chat.links.remove', {chatId: chat.id, target: issue(11)}), {removed: false});
  const changed = events.filter((event): event is Extract<AgentEvent, {type: 'chatLinksChanged'}> => event.type === 'chatLinksChanged');
  assert.equal(changed.length, 4, 'three adds and one remove; the duplicate add and the empty remove are quiet');
  assert.deepEqual(changed.at(-1)!.links.map(link => link.number), [7, 9]);
  await assert.rejects(service.invoke('chat.links.add', {chatId: chat.id, url: 'https://example.com/nothing'}), /pull request or issue URL/);
  await assert.rejects(service.invoke('chat.links.add', {chatId: chat.id, url: 'https://github.com/acme/widgets/pull/1', source: 'robot' as never}), /Invalid link source/);
  await assert.rejects(service.invoke('chat.links.add', {chatId: 'missing', url: 'https://github.com/acme/widgets/pull/1'}), /Chat does not exist/);
});

// Spec: MUS-SPEC-08-1333B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1333b)
test('#1331 the reverse lookup names every unarchived chat linking to a pull request or issue', async t => {
  const service = start(await directory(t)); t.after(() => service.dispose());
  const one = await service.invoke('chat.create', {}), two = await service.invoke('chat.create', {}), three = await service.invoke('chat.create', {});
  await service.invoke('chat.update', {id: one.id, title: 'Review the rate limiter'});
  await service.invoke('chat.links.add', {chatId: one.id, target: pr(7), source: 'created'});
  await service.invoke('chat.links.add', {chatId: two.id, target: pr(7), source: 'user'});
  await service.invoke('chat.links.add', {chatId: three.id, target: pr(7)});
  await service.invoke('chat.links.add', {chatId: two.id, target: issue(7)});
  await service.invoke('chat.update', {id: three.id, archived: true});
  const linked = await service.invoke('chat.links.byTarget', pr(7));
  assert.deepEqual(linked.map(chat => [chat.chatId, chat.source]), [[one.id, 'created'], [two.id, 'user']], 'archived chats are left out; issue #7 is another target');
  assert.equal(linked[0]!.title, 'Review the rate limiter');
  assert.deepEqual((await service.invoke('chat.links.byTarget', issue(7))).map(chat => chat.chatId), [two.id]);
  assert.deepEqual(await service.invoke('chat.links.byTarget', pr(8)), []);
  await service.invoke('chat.delete', {id: one.id});
  assert.deepEqual((await service.invoke('chat.links.byTarget', pr(7))).map(chat => chat.chatId), [two.id], 'deleting a chat removes its links');
});

// Spec: MUS-SPEC-08-1333C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1333c)
test('#1331 links persist across a runtime restart', async t => {
  const dataDir = await directory(t);
  const first = start(dataDir);
  const chat = await first.invoke('chat.create', {});
  await first.invoke('chat.links.add', {chatId: chat.id, target: pr(7), source: 'created'});
  await first.invoke('chat.links.add', {chatId: chat.id, target: issue(11), source: 'agent'});
  const before = await first.invoke('chat.links.list', {chatId: chat.id});
  await first.dispose();
  const second = start(dataDir); t.after(() => second.dispose());
  assert.deepEqual(await second.invoke('chat.links.list', {chatId: chat.id}), before, 'kind, host, repo, number, source and time come back unchanged');
  assert.deepEqual((await second.invoke('app.snapshot', undefined)).chats.find(item => item.id === chat.id)?.links, before);
  assert.deepEqual((await second.invoke('chat.links.byTarget', pr(7))).map(item => item.chatId), [chat.id]);
});

// Spec: MUS-SPEC-08-1333D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1333d)
test('#1331 the old muster.chatPulls.v1 entries are imported once, deduped, and forgotten by the renderer', async t => {
  const events: AgentEvent[] = [];
  const service = start(await directory(t), events); t.after(() => service.dispose());
  const a = await service.invoke('chat.create', {}), b = await service.invoke('chat.create', {});
  await service.invoke('chat.links.add', {chatId: a.id, target: pr(7), source: 'created'});
  const entries = [
    {chatId: a.id, folderId: 'f', number: 7, url: 'https://github.com/acme/widgets/pull/7'}, // already linked
    {chatId: b.id, folderId: 'f', number: 8, url: 'https://github.com/acme/widgets/pull/8'},
    {chatId: b.id, folderId: 'f', number: 8, url: 'https://github.com/ACME/widgets/pull/8'}, // duplicate in another case
    {chatId: 'gone', folderId: 'f', number: 9, url: 'https://github.com/acme/widgets/pull/9'}, // deleted chat
    {chatId: b.id, folderId: 'f', number: 1, url: 'javascript:alert(1)'},
  ];
  // The renderer side: a fake window whose bridge is this runtime, and the old key in localStorage.
  const saved = new Map<string, string>([['muster.chatPulls.v1', JSON.stringify(entries)]]);
  (globalThis as any).localStorage = {getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); }, removeItem: (key: string) => { saved.delete(key); }};
  (globalThis as any).window = {muster: {invoke: (command: any, input: any) => service.invoke(command, input), subscribe: () => () => undefined}, addEventListener() {}, removeEventListener() {}};
  t.after(() => { delete (globalThis as any).window; delete (globalThis as any).localStorage; });
  const {migrateChatPulls} = await import('../src/renderer/chatLinks.ts');
  assert.equal(await migrateChatPulls(), 1, 'only #8 for chat b is new');
  assert.equal(saved.has('muster.chatPulls.v1'), false, 'the renderer forgets the old key once the runtime has the links');
  assert.equal(await migrateChatPulls(), 0, 'a second start has nothing to import');
  assert.deepEqual((await service.invoke('chat.links.list', {chatId: a.id})).map(link => [link.number, link.source]), [[7, 'created']], 'an existing link keeps its source');
  assert.deepEqual((await service.invoke('chat.links.list', {chatId: b.id})).map(link => [link.number, link.source]), [[8, 'user']]);
  assert.equal(events.filter(event => event.type === 'chatLinksChanged').length, 2, 'one for the direct add, one for the import');
});

// Spec: MUS-SPEC-08-1333E (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1333e)
test('#1331 each entry point records its source: created from the form, opened by the person, followed from the agent’s reply', async t => {
  const service = start(await directory(t)); t.after(() => service.dispose());
  const chat = await service.invoke('chat.create', {});
  const repoCalls: string[] = [];
  (globalThis as any).localStorage = {getItem: () => null, setItem() {}, removeItem() {}};
  (globalThis as any).window = {addEventListener() {}, removeEventListener() {}, muster: {subscribe: () => () => undefined, invoke: async (command: any, input: any) => {
    if (command === 'github.repo') { repoCalls.push(input.folderId); return {nameWithOwner: input.folderId === 'widgets' ? 'acme/widgets' : 'acme/other', url: `https://github.com/acme/${input.folderId}`, defaultBranch: 'main', mergeMethods: ['merge'], viewerCanPush: true}; }
    return service.invoke(command, input);
  }}};
  t.after(() => { delete (globalThis as any).window; delete (globalThis as any).localStorage; });
  const links = await import('../src/renderer/chatLinks.ts');
  const created = {number: 7, url: 'https://github.com/acme/widgets/pull/7', title: 'Add widget', state: 'open', draft: false, updatedAt: ''} as any;
  await links.linkCreatedPull(chat.id, 'widgets', created);
  await links.linkOpenedPull(chat.id, 'https://github.com/acme/widgets/pull/8');
  links.followReplyPull(chat.id, 'widgets', 'Opened https://github.com/acme/widgets/pull/9 for review.', [], 'reply-1');
  links.followReplyPull(chat.id, 'widgets', 'Two links https://github.com/acme/widgets/pull/10 and https://github.com/acme/widgets/pull/11', [], 'reply-2');
  links.followReplyPull(chat.id, 'other', 'Not this folder https://github.com/acme/widgets/pull/12', [], 'reply-3');
  for (let i = 0; i < 100 && (await service.invoke('chat.links.list', {chatId: chat.id})).length < 3; i++) await new Promise(resolve => setTimeout(resolve, 5));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual((await service.invoke('chat.links.list', {chatId: chat.id})).map(link => [link.number, link.source]), [[7, 'created'], [8, 'user'], [9, 'agent']],
    'an ambiguous reply and a reply about another repository link nothing');
  assert.equal(links.linkedItemState(pr(7))?.pr?.title, 'Add widget', 'the created pull request’s state is shared at once');
  // Unlinking what the agent linked sticks: the same reply is not followed again.
  await service.invoke('chat.links.remove', {chatId: chat.id, target: pr(9)});
  links.followReplyPull(chat.id, 'widgets', 'Opened https://github.com/acme/widgets/pull/9 for review.', [], 'reply-1');
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual((await service.invoke('chat.links.list', {chatId: chat.id})).map(link => link.number), [7, 8]);
  assert.ok(repoCalls.length >= 1);
});

// Spec: MUS-SPEC-08-1333F (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1333f)
test('#1331 link input, issue rows and the Linked items sorts', () => {
  const project = {host: 'github.com', repo: 'acme/widgets'};
  const has = (target: {host: string; repo: string}) => target.repo.toLowerCase() === 'acme/widgets';
  assert.deepEqual(resolveLinkPullRequestInput({reference: '#42', project, hasProject: has}), {link: {...pr(42), url: 'https://github.com/acme/widgets/pull/42'}});
  assert.deepEqual(resolveLinkPullRequestInput({reference: ' 42 ', project, hasProject: has}), {link: {...pr(42), url: 'https://github.com/acme/widgets/pull/42'}});
  assert.deepEqual(resolveLinkPullRequestInput({reference: 'https://github.com/acme/widgets/pull/3/files', project, hasProject: has}), {link: {...pr(3), url: 'https://github.com/acme/widgets/pull/3'}});
  assert.deepEqual(resolveLinkPullRequestInput({reference: 'https://github.com/other/repo/pull/3', project, hasProject: has}), {error: 'No folder in this chat can read github.com/other/repo.'});
  assert.deepEqual(resolveLinkPullRequestInput({reference: '12', project: null, hasProject: has}), {error: 'Paste the full pull request URL; this chat has no repository to resolve the number against.'});
  assert.equal(resolveLinkPullRequestInput({reference: 'pull twelve', project, hasProject: has}), null);
  assert.equal(resolveLinkPullRequestInput({reference: 'https://github.com/acme/widgets/issues/3', project, hasProject: has}), null, 'an issue URL is not a pull request');
  assert.equal(parseChatLinkUrl('https://github.com/acme/widgets/pull/0'), null);
  assert.deepEqual(parseChatLinkUrl('https://github.com/acme/widgets/issues/11#issuecomment-1'), issue(11));

  assert.deepEqual(toIssueSummary({number: 11, title: 'Rate limiter drops requests', html_url: 'https://github.com/acme/widgets/issues/11', state: 'closed', state_reason: 'not_planned', user: {login: 'alice'}, comments: 3, updated_at: '2026-12-31T00:00:00Z'}),
    {number: 11, title: 'Rate limiter drops requests', url: 'https://github.com/acme/widgets/issues/11', state: 'closed', stateReason: 'not_planned', author: 'alice', comments: 3, updatedAt: '2026-12-31T00:00:00Z'});
  assert.equal(toIssueSummary({number: 4, state: 'open', pull_request: {}}).isPullRequest, true);

  const link = (number: number, addedAt: string, repo = 'acme/widgets'): ChatLink => ({...pr(number, repo), source: 'user', addedAt});
  const rows = [link(3, '2026-01-03'), link(1, '2026-01-01'), link(2, '2026-01-02', 'acme/api'), link(4, '2026-01-04')];
  const status: Record<number, LinkRankStatus> = {
    1: {state: 'open', isDraft: false, conflicting: false, checksState: 'passing', reviewDecision: null, updatedAt: '2026-02-01'},
    2: {state: 'open', isDraft: false, conflicting: true, checksState: 'passing', reviewDecision: null, updatedAt: '2026-02-03'},
    3: {state: 'open', isDraft: false, conflicting: false, checksState: 'failing', reviewDecision: null, updatedAt: '2026-02-02'},
  };
  const order = (sort: Parameters<typeof sortLinks>[1]) => sortLinks(rows, sort, row => status[row.number] ?? null).map(row => row.number);
  assert.deepEqual(order('ready'), [1, 3, 4, 2], 'passing first, conflicts last; an unsynced row ranks as open');
  assert.deepEqual(order('blocked'), [2, 3, 1, 4], 'conflicts, then failing checks, then the rest in link order');
  assert.deepEqual(order('updated'), [2, 3, 1, 4], 'host update time, then the time it was linked');
  assert.deepEqual(order('number'), [2, 1, 3, 4], 'by repository, then number');
});
