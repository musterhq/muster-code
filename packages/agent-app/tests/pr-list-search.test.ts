/** #1331: the Pull requests screen's search against a mocked GitHub (no network, no gh) and a fake GitLab forge. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, test} from 'node:test';
import {buildPullRequestQuery, searchPullRequests, searchTerms, setGitHubTransport, toPullRequestRow, type GitHubRequest, type GitHubResponse} from '../src/runtime/github.ts';
import {githubForge} from '../src/runtime/forge/index.ts';
import type {Forge} from '../src/runtime/forge/types.ts';
import {resetPullRequestCache} from '../src/runtime/git-local.ts';
import {searchAcrossForges} from '../src/runtime/pull-request-search.ts';
import {isCommandName} from '../src/main/commands.ts';

const roots: string[] = [];
afterEach(async () => { setGitHubTransport(); resetPullRequestCache(); await Promise.all(roots.splice(0).map(root => rm(root, {recursive: true, force: true}))); });

const git = (cwd: string, args: string[]) => new Promise<string>((resolve, reject) => execFile('git', args, {cwd, env: {...process.env, GIT_TERMINAL_PROMPT: '0'}}, (error, stdout, stderr) => error ? reject(new Error(stderr)) : resolve(String(stdout))));
/** An empty repository whose origin reads as github.com/<slug>. Nothing is ever pushed. */
async function repo(slug: string): Promise<string> {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), 'muster-1331-')));
  roots.push(dir);
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['remote', 'add', 'origin', `https://github.com/${slug}.git`]);
  return dir;
}

const node = (extra: Record<string, unknown> = {}) => ({
  number: 4, title: 'Fix crash when the config file is empty', url: 'https://github.com/acme/widgets/pull/4', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE',
  reviewDecision: 'CHANGES_REQUESTED', createdAt: '2026-12-30T10:00:00Z', updatedAt: '2026-12-31T10:00:00Z', additions: 32, deletions: 30, viewerDidAuthor: false,
  headRefName: 'fix/empty-config', baseRefName: 'main', author: {login: 'alice', avatarUrl: 'https://avatars.example/alice', name: 'Alice'},
  labels: {nodes: [{name: 'bug', color: 'd73a4a', description: 'Something is broken'}, {name: 'priority: high', color: 'b60205', description: null}]},
  reviewRequests: {nodes: [{requestedReviewer: {login: 'Rev'}}, {requestedReviewer: {}}]},
  commits: {nodes: [{commit: {statusCheckRollup: {state: 'FAILURE'}}}]}, repository: {nameWithOwner: 'acme/widgets'}, ...extra,
});

/** A GraphQL search answer: `r<i>` per alias, in the order the query named the repositories. */
function mockSearch(answer: (variables: Record<string, unknown>) => {data?: unknown; errors?: unknown}) {
  const calls: GitHubRequest[] = [];
  setGitHubTransport(async (_cwd, request): Promise<GitHubResponse> => {
    calls.push(request);
    if (request.path !== 'graphql') return {status: 404, headers: {}, body: {message: 'Not Found'}};
    return {status: 200, headers: {}, body: answer((request.body as {variables: Record<string, unknown>}).variables)};
  });
  return calls;
}

// Spec: MUS-SPEC-08-1331A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331a)
test('#1331 the search query names the repository, each state, each involvement and the filters, and drops scope qualifiers from the words', () => {
  const base = {repository: 'acme/widgets', involvement: 'all' as const};
  assert.equal(buildPullRequestQuery({...base, state: 'open'}), 'is:pr repo:acme/widgets is:open sort:updated-desc');
  assert.equal(buildPullRequestQuery({...base, state: 'closed'}), 'is:pr repo:acme/widgets is:closed is:unmerged sort:updated-desc', 'closed means closed without merging');
  assert.equal(buildPullRequestQuery({...base, state: 'merged'}), 'is:pr repo:acme/widgets is:merged sort:updated-desc');
  assert.equal(buildPullRequestQuery({...base, state: 'all'}), 'is:pr repo:acme/widgets sort:updated-desc');
  assert.equal(buildPullRequestQuery({...base, state: 'open', involvement: 'reviewing'}), 'is:pr repo:acme/widgets is:open review-requested:@me sort:updated-desc');
  assert.equal(buildPullRequestQuery({...base, state: 'open', involvement: 'authored'}), 'is:pr repo:acme/widgets is:open author:@me sort:updated-desc');
  assert.equal(buildPullRequestQuery({...base, state: 'open', involvement: 'watching'}), 'is:pr repo:acme/widgets is:open sort:updated-desc', 'Watching is the app’s own list: the host search is unscoped');
  assert.equal(buildPullRequestQuery({...base, state: 'open', q: 'label:bug crash', filters: {labels: ['priority: "high"'], author: '@alice', draft: 'hide', review: 'changes-requested', checks: 'failing'}}),
    'is:pr repo:acme/widgets is:open label:"priority: high" author:"alice" draft:false review:changes_requested status:failure sort:updated-desc label:bug crash');
  assert.equal(searchTerms('repo:evil/other org:evil -repo:x is:issue type:issue fix sort:created-asc'), 'fix', 'words can narrow the search but never leave these repositories');
  assert.throws(() => buildPullRequestQuery({repository: 'acme/widgets is:issue', state: 'open', involvement: 'all'}), /can’t be searched/);
});

// Spec: MUS-SPEC-08-1331B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331b)
test('#1331 a search row maps state, checks, conflicts, review, labels, author and your review request', () => {
  const row = toPullRequestRow(node(), 'f1', 'rev')!;
  assert.deepEqual(row, {
    folderId: 'f1', host: 'github.com', repository: 'acme/widgets', number: 4, title: 'Fix crash when the config file is empty', url: 'https://github.com/acme/widgets/pull/4',
    state: 'open', isDraft: false, mergeability: 'mergeable', reviewDecision: 'changes-requested', checksState: 'failing',
    createdAt: '2026-12-30T10:00:00Z', updatedAt: '2026-12-31T10:00:00Z', additions: 32, deletions: 30,
    author: {login: 'alice', avatarUrl: 'https://avatars.example/alice', name: 'Alice'},
    labels: [{name: 'bug', color: 'd73a4a', description: 'Something is broken'}, {name: 'priority: high', color: 'b60205'}],
    viewerReviewRequested: true, viewerDidAuthor: false, headBranch: 'fix/empty-config', baseBranch: 'main',
  }, 'the review request matches the viewer whatever the case, and a team request (no login) is skipped');
  const merged = toPullRequestRow(node({state: 'MERGED', mergeable: 'CONFLICTING', reviewDecision: null, commits: {nodes: [{commit: {statusCheckRollup: null}}]}, author: null, labels: {nodes: []}}), 'f1', '')!;
  assert.equal(merged.state, 'merged'); assert.equal(merged.mergeability, 'conflicting'); assert.equal(merged.author, null);
  assert.equal('reviewDecision' in merged, false); assert.equal('checksState' in merged, false, 'no checks reported is not “passing”');
  assert.equal(merged.viewerReviewRequested, false);
  assert.equal(toPullRequestRow(node({state: 'CLOSED', commits: {nodes: [{commit: {statusCheckRollup: {state: 'PENDING'}}}]}}), 'f1', 'rev')!.checksState, 'pending');
  assert.equal(toPullRequestRow({title: 'An issue'}, 'f1', 'rev'), null, 'a node that is not a pull request is dropped');
});

// Spec: MUS-SPEC-08-1331C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331c)
test('#1331 several repositories share one request with an alias each; one failing alias leaves the others and load more follows cursors', async () => {
  const widgets = await repo('acme/widgets'), gadgets = await repo('acme/gadgets'), twin = await repo('acme/widgets');
  let failGadgets = true;
  const calls = mockSearch(variables => ({
    data: {viewer: {login: 'rev'}, r0: failGadgets ? null : {pageInfo: {hasNextPage: false, endCursor: null}, nodes: [node({number: 9, url: 'https://github.com/acme/gadgets/pull/9', repository: {nameWithOwner: 'acme/gadgets'}})]},
      r1: {pageInfo: {hasNextPage: !variables.a1, endCursor: 'W1'}, nodes: [node(), node({number: variables.a1 ? 2 : 5, url: `https://github.com/acme/widgets/pull/${variables.a1 ? 2 : 5}`})]}},
    ...(failGadgets ? {errors: [{type: 'NOT_FOUND', path: ['r0'], message: 'Could not resolve to a Repository'}]} : {}),
  }));
  const result = await searchPullRequests([{root: widgets, folderId: 'w'}, {root: gadgets, folderId: 'g'}, {root: twin, folderId: 'w2'}], {folderIds: [], state: 'open', involvement: 'all', q: 'crash'});
  assert.equal(calls.length, 1, 'one request for every repository of the account');
  const {query, variables} = calls[0]!.body as {query: string; variables: Record<string, unknown>};
  assert.match(query, /r0:search\(query:\$q0,type:ISSUE,first:\$first,after:\$a0\)/); assert.match(query, /r1:search\(query:\$q1/); assert.doesNotMatch(query, /r2:/, 'two folders on one repository read it once');
  assert.equal(variables.first, 99);
  assert.equal(variables.q0, 'is:pr repo:acme/gadgets is:open sort:updated-desc crash'); assert.equal(variables.q1, 'is:pr repo:acme/widgets is:open sort:updated-desc crash');
  assert.deepEqual(result.rows.map(row => [row.folderId, row.repository, row.number]), [['w', 'acme/widgets', 4], ['w', 'acme/widgets', 5]]);
  assert.deepEqual(result.errors, [{folderId: 'g', repository: 'acme/gadgets', message: 'Not found on GitHub, or this account can’t see it.'}], 'the failing repository is named; the others still answer');
  assert.deepEqual(result.cursors, {'acme/widgets': 'W1'}); assert.deepEqual(result.viewers, {'github.com': 'rev'});

  failGadgets = false;
  const more = await searchPullRequests([{root: widgets, folderId: 'w'}, {root: gadgets, folderId: 'g'}], {folderIds: [], state: 'open', involvement: 'all', q: 'crash', cursors: result.cursors});
  const next = calls.at(-1)!.body as {query: string; variables: Record<string, unknown>};
  assert.doesNotMatch(next.query, /r1:/, 'load more reads only the repository that had more');
  assert.equal(next.variables.q0, 'is:pr repo:acme/widgets is:open sort:updated-desc crash'); assert.equal(next.variables.a0, 'W1');
  assert.deepEqual(more.errors, []);
  for (const name of ['github.pr.search', 'github.repo.labels', 'github.repo.authors']) assert.ok(isCommandName(name), name);
});

// Spec: MUS-SPEC-08-1331D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331d)
test('#1331 a GitLab folder falls back to its open list and is reported as open only, beside a GitHub folder', async () => {
  const widgets = await repo('acme/widgets');
  mockSearch(() => ({data: {viewer: {login: 'rev'}, r0: {pageInfo: {hasNextPage: false, endCursor: null}, nodes: [node()]}}}));
  const gitlab = {
    kind: 'gitlab',
    repo: async () => ({nameWithOwner: 'group/app', url: 'https://gitlab.com/group/app', defaultBranch: 'main', mergeMethods: ['merge'], viewerCanPush: true, forge: 'gitlab'}),
    list: async () => ({available: true, items: [
      {number: 5, title: 'Add widget', url: 'https://gitlab.com/group/app/-/merge_requests/5', state: 'OPEN', headRefName: 'feature/widget', isDraft: true},
      {number: 6, title: 'Tidy docs', url: 'https://gitlab.com/group/app/-/merge_requests/6', state: 'OPEN', headRefName: 'docs', isDraft: false},
    ]}),
  } as unknown as Forge;
  const folders = [{folderId: 'w', path: widgets, forge: githubForge}, {folderId: 'l', path: '/gitlab-app', forge: gitlab}];
  const open = await searchAcrossForges(folders, {folderIds: [], state: 'open', involvement: 'all'});
  assert.deepEqual(open.openOnly, ['group/app']);
  assert.deepEqual(open.rows.map(row => [row.host, row.repository, row.number, row.state, row.isDraft]), [['github.com', 'acme/widgets', 4, 'open', false], ['gitlab.com', 'group/app', 5, 'open', true], ['gitlab.com', 'group/app', 6, 'open', false]]);
  const words = await searchAcrossForges(folders, {folderIds: [], state: 'open', involvement: 'all', q: 'widget label:x', refresh: true});
  assert.deepEqual(words.rows.filter(row => row.host === 'gitlab.com').map(row => row.number), [5], 'the words filter the open list; a qualifier it can’t read is ignored');
  const merged = await searchAcrossForges(folders, {folderIds: [], state: 'merged', involvement: 'all'});
  assert.deepEqual(merged.rows.filter(row => row.host === 'gitlab.com'), [], 'an open-only host lists nothing for merged');
  assert.deepEqual(merged.openOnly, ['group/app'], 'and still says why');
});

// Spec: MUS-SPEC-08-1331E (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331e)
test('#1331 a search is kept for 30 seconds, asked again after that or on refresh, and a failed read is not kept', async t => {
  const widgets = await repo('acme/widgets');
  let fail = true;
  const calls = mockSearch(() => fail ? {data: {viewer: {login: 'rev'}, r0: null}, errors: [{type: 'RATE_LIMITED', path: ['r0'], message: 'API rate limit exceeded'}]} : {data: {viewer: {login: 'rev'}, r0: {pageInfo: {hasNextPage: false}, nodes: [node()]}}});
  const now = Date.now();
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  const read = (refresh = false) => searchPullRequests([{root: widgets, folderId: 'w'}], {folderIds: [], state: 'open', involvement: 'all', refresh});
  const failed = await read();
  assert.equal(failed.errors[0]?.message, 'GitHub rate limit reached. Try again in a few minutes.');
  fail = false;
  const retried = await read();
  assert.equal(calls.length, 2, 'the failed answer was not kept: the next read asks again'); assert.deepEqual(retried.errors, []);
  await read();
  assert.equal(calls.length, 2, 'a second read inside 30 s is served from the cache');
  clock = now + 29_000; await read(); assert.equal(calls.length, 2);
  clock = now + 31_000; await read(); assert.equal(calls.length, 3, 'after 30 s it asks again');
  await read(true); assert.equal(calls.length, 4, 'refresh always asks');
});
