/** #1331: the Issues screen's engine against a mocked GitHub (no network, no gh) and a GitLab folder. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {afterEach, test} from 'node:test';
import {setGitHubTransport, type GitHubRequest, type GitHubResponse} from '../src/runtime/github.ts';
import {
  addIssueComment, buildIssueQuery, diffNames, getIssue, searchIssues, setIssueAssignees, setIssueLabels, setIssueState, stateBody, toIssueDetail, toIssueRow, toIssueState, updateIssue,
} from '../src/runtime/github-issues.ts';
import {githubForge} from '../src/runtime/forge/index.ts';
import {gitlabForge} from '../src/runtime/forge/gitlab.ts';
import {resetPullRequestCache} from '../src/runtime/git-local.ts';
import {searchIssuesAcrossForges} from '../src/runtime/issue-search.ts';
import {createGitHubDomain} from '../src/runtime/domains/github.ts';
import {isCommandName} from '../src/main/commands.ts';

const roots: string[] = [];
afterEach(async () => {
  setGitHubTransport(); resetPullRequestCache();
  for (const root of roots.splice(0)) {
    for (let attempt = 0; ; attempt++) {
      try { await rm(root, {recursive: true, force: true}); break; } catch (error) { if (attempt >= 4) throw error; await delay(50 * (attempt + 1)); }
    }
  }
});

const git = (cwd: string, args: string[]) => new Promise<string>((resolve, reject) => execFile('git', args, {cwd, env: {...process.env, GIT_TERMINAL_PROMPT: '0'}}, (error, stdout, stderr) => error ? reject(new Error(stderr)) : resolve(String(stdout))));
/** An empty repository whose origin reads as `<remote>`. Nothing is ever pushed. */
async function repo(remote: string): Promise<string> {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), 'muster-1340-')));
  roots.push(dir);
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['config', 'gc.auto', '0']);
  await git(dir, ['remote', 'add', 'origin', remote]);
  return dir;
}
const github = (slug: string) => repo(`https://github.com/${slug}.git`);

const node = (extra: Record<string, unknown> = {}) => ({
  number: 11, title: 'Rate limiter drops requests after sleep', url: 'https://github.com/acme/widgets/issues/11', state: 'OPEN', stateReason: null,
  createdAt: '2026-12-30T10:00:00Z', updatedAt: '2026-12-31T10:00:00Z', closedAt: null, author: {login: 'alice', avatarUrl: 'https://avatars.example/alice', name: 'Alice'},
  assignees: {nodes: [{login: 'bob', name: 'Bob', avatarUrl: null}]}, labels: {nodes: [{name: 'bug', color: 'd73a4a', description: 'Something is broken'}]},
  comments: {totalCount: 3}, repository: {nameWithOwner: 'acme/widgets'}, ...extra,
});

function mock(answer: (request: GitHubRequest) => GitHubResponse | Promise<GitHubResponse>) {
  const calls: GitHubRequest[] = [];
  setGitHubTransport(async (_cwd, request) => { calls.push(request); return answer(request); });
  return calls;
}
const ok = (body: unknown): GitHubResponse => ({status: 200, headers: {}, body});

// Spec: MUS-SPEC-08-1340A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340a)
test('#1331 the issue search query names the repository, the state, the involvement, labels, assignee and order, and drops scope qualifiers', () => {
  const base = {repository: 'acme/widgets', involvement: 'all' as const};
  assert.equal(buildIssueQuery({...base, state: 'open'}), 'is:issue repo:acme/widgets is:open sort:updated-desc');
  assert.equal(buildIssueQuery({...base, state: 'closed'}), 'is:issue repo:acme/widgets is:closed sort:updated-desc');
  assert.equal(buildIssueQuery({...base, state: 'all', sort: 'created'}), 'is:issue repo:acme/widgets sort:created-desc');
  assert.equal(buildIssueQuery({...base, state: 'open', involvement: 'assigned'}), 'is:issue repo:acme/widgets is:open assignee:@me sort:updated-desc');
  assert.equal(buildIssueQuery({...base, state: 'open', involvement: 'authored'}), 'is:issue repo:acme/widgets is:open author:@me sort:updated-desc');
  assert.equal(buildIssueQuery({...base, state: 'open', involvement: 'mentioned'}), 'is:issue repo:acme/widgets is:open mentions:@me sort:updated-desc');
  assert.equal(buildIssueQuery({...base, state: 'open', labels: ['good "first" issue', 'bug', 7], assignee: '@bob', q: 'repo:evil/other is:pr sleep org:x crash'}),
    'is:issue repo:acme/widgets is:open label:"good first issue" label:"bug" assignee:"bob" sort:updated-desc sleep crash');
  assert.throws(() => buildIssueQuery({...base, state: 'open', repository: 'acme/wid gets'}), /can’t be searched/);
});

// Spec: MUS-SPEC-08-1340B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340b)
test('#1331 an issue row maps its state and close reason, author, assignees, labels and comment count; a pull request node is dropped', () => {
  const open = toIssueRow(node(), 'f')!;
  assert.deepEqual(open, {
    folderId: 'f', host: 'github.com', repository: 'acme/widgets', number: 11, title: 'Rate limiter drops requests after sleep', url: 'https://github.com/acme/widgets/issues/11',
    state: {category: 'open', name: 'Open'}, createdAt: '2026-12-30T10:00:00Z', updatedAt: '2026-12-31T10:00:00Z', closedAt: null,
    author: {login: 'alice', avatarUrl: 'https://avatars.example/alice', name: 'Alice'}, assignees: [{login: 'bob', avatarUrl: null, name: 'Bob'}],
    labels: [{name: 'bug', color: 'd73a4a', description: 'Something is broken'}], commentCount: 3,
  });
  assert.deepEqual(toIssueRow(node({state: 'CLOSED', stateReason: 'NOT_PLANNED', closedAt: '2026-12-31T11:00:00Z'}), 'f')!.state, {category: 'closed', name: 'Not planned', closeReason: 'not-planned'});
  assert.deepEqual(toIssueState('CLOSED', 'COMPLETED'), {category: 'closed', name: 'Completed', closeReason: 'completed'});
  assert.deepEqual(toIssueState('CLOSED', 'DUPLICATE'), {category: 'closed', name: 'Duplicate', closeReason: 'duplicate'});
  assert.deepEqual(toIssueState('CLOSED', null), {category: 'closed', name: 'Closed'}, 'a closed issue with no reason is plain Closed');
  assert.deepEqual(toIssueState('OPEN', 'REOPENED'), {category: 'open', name: 'Open'});
  assert.equal(toIssueRow(node({url: 'https://github.com/acme/widgets/pull/4'}), 'f'), null, 'a pull request is not an issue');
  assert.equal(toIssueRow(node({author: null, assignees: null, labels: null, comments: null}), 'f')!.commentCount, 0);
});

// Spec: MUS-SPEC-08-1340C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340c)
test('#1331 two repositories share one request with an alias each; a failing alias leaves the other; Load more follows its cursor', async () => {
  const widgets = await github('acme/widgets'), gadgets = await github('acme/gadgets');
  const calls = mock(request => {
    const variables = (request.body as {variables: Record<string, unknown>}).variables;
    if (variables.a0) return ok({data: {viewer: {login: 'bob'}, r0: {pageInfo: {hasNextPage: false, endCursor: null}, nodes: [node({number: 14, title: 'Older', url: 'https://github.com/acme/widgets/issues/14'})]}}});
    return ok({data: {viewer: {login: 'bob'}, r0: null, r1: {pageInfo: {hasNextPage: true, endCursor: 'c1'}, nodes: [node()]}}, errors: [{path: ['r0'], type: 'NOT_FOUND', message: 'Could not resolve'}]});
  });
  const targets = [{root: widgets, folderId: 'w'}, {root: gadgets, folderId: 'g'}];
  const first = await searchIssues(targets, {folderIds: [], state: 'open', involvement: 'all'});
  assert.equal(calls.length, 1, 'one request for both repositories');
  const query = (calls[0]!.body as {query: string; variables: Record<string, unknown>});
  assert.match(query.query, /r0:search\(query:\$q0,type:ISSUE/); assert.match(query.query, /r1:search\(query:\$q1/);
  assert.equal(query.variables.first, 50);
  assert.equal(query.variables.q0, 'is:issue repo:acme/gadgets is:open sort:updated-desc', 'repositories in name order');
  assert.deepEqual(first.rows.map(row => [row.folderId, row.number]), [['w', 11]]);
  assert.deepEqual(first.errors, [{folderId: 'g', repository: 'acme/gadgets', message: 'Not found on GitHub, or this account can’t see it.'}]);
  assert.deepEqual(first.cursors, {'acme/widgets': 'c1'});
  assert.deepEqual(first.trackers, [{tracker: 'github', host: 'github.com', folderIds: ['w', 'g'], configured: true}], 'both folders are on the tracker, even the failing one');
  assert.deepEqual(first.viewers, {'github.com': 'bob'});
  const more = await searchIssues(targets, {folderIds: [], state: 'open', involvement: 'all', cursors: first.cursors});
  const next = calls.at(-1)!.body as {variables: Record<string, unknown>};
  assert.deepEqual(Object.keys(next.variables).sort(), ['a0', 'first', 'q0'], 'only the repository with more is read');
  assert.equal(next.variables.a0, 'c1');
  assert.deepEqual(more.rows.map(row => row.number), [14]);
});

// Spec: MUS-SPEC-08-1340D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340d)
test('#1331 an issue search is kept for 30 seconds, asked again on refresh, and a failed read is never kept', async () => {
  const widgets = await github('acme/widgets');
  let fail = true;
  const calls = mock(() => fail ? {status: 502, headers: {}, body: {message: 'Bad gateway'}} : ok({data: {viewer: {login: 'bob'}, r0: {pageInfo: {hasNextPage: false}, nodes: [node()]}}}));
  const input = {folderIds: [], state: 'open' as const, involvement: 'all' as const};
  const targets = [{root: widgets, folderId: 'w'}];
  const failed = await searchIssues(targets, input);
  assert.equal(failed.errors[0]!.message, 'GitHub is having trouble right now. Try again shortly.');
  fail = false;
  await searchIssues(targets, input);
  assert.equal(calls.length, 2, 'the failure was not kept');
  await searchIssues(targets, input);
  assert.equal(calls.length, 2, 'a good answer is reused');
  await searchIssues(targets, {...input, refresh: true});
  assert.equal(calls.length, 3, 'refresh asks again');
  await searchIssues(targets, {...input, q: 'sleep'});
  assert.equal(calls.length, 4, 'other words are another search');
  const realNow = Date.now;
  try { Date.now = () => realNow() + 31_000; await searchIssues(targets, input); } finally { Date.now = realNow; }
  assert.equal(calls.length, 5, 'asked again after 30 s');
});

const DETAIL = {
  viewer: {login: 'bob'},
  repository: {viewerPermission: 'TRIAGE', issue: {
    ...node({state: 'CLOSED', stateReason: 'COMPLETED', closedAt: '2026-12-31T12:00:00Z'}), body: 'After sleep every request is rejected.', locked: false,
    viewerCanUpdate: true, viewerCanClose: true, viewerCanReopen: true,
    reactionGroups: [{content: 'THUMBS_UP', viewerHasReacted: true, reactors: {totalCount: 2}}, {content: 'HEART', viewerHasReacted: false, reactors: {totalCount: 0}}],
    comments: {totalCount: 120, pageInfo: {hasPreviousPage: true, startCursor: 'before-1'}, nodes: [
      {id: 'IC_1', author: {login: 'bob', avatarUrl: null}, body: 'I can reproduce this on Linux too.', createdAt: '2026-12-30T11:00:00Z', url: 'https://github.com/acme/widgets/issues/11#issuecomment-1', isMinimized: false, reactionGroups: []},
      {id: 'IC_2', author: {login: 'spam', avatarUrl: null}, body: 'buy now', createdAt: '2026-12-30T12:00:00Z', url: null, isMinimized: true, reactionGroups: []},
    ]},
    closedByPullRequestsReferences: {nodes: [{number: 1, title: 'Add a token-bucket rate limiter', url: 'https://github.com/acme/widgets/pull/1', state: 'MERGED', isDraft: false, repository: {nameWithOwner: 'acme/widgets'}}]},
    timelineItems: {nodes: [
      {__typename: 'LabeledEvent', id: 'E1', createdAt: '2026-12-30T10:05:00Z', actor: {login: 'alice', avatarUrl: null}, label: {name: 'bug'}},
      {__typename: 'AssignedEvent', id: 'E2', createdAt: '2026-12-30T10:06:00Z', actor: {login: 'alice', avatarUrl: null}, assignee: {login: 'bob', name: 'Bob'}},
      {__typename: 'RenamedTitleEvent', id: 'E3', createdAt: '2026-12-30T10:07:00Z', actor: {login: 'alice', avatarUrl: null}, currentTitle: 'Rate limiter drops requests after sleep'},
      {__typename: 'CrossReferencedEvent', id: 'E4', createdAt: '2026-12-30T10:08:00Z', actor: {login: 'bob', avatarUrl: null}, source: {__typename: 'PullRequest', number: 1, title: 'Add a token-bucket rate limiter', url: 'https://github.com/acme/widgets/pull/1', state: 'MERGED', isDraft: false, repository: {nameWithOwner: 'acme/widgets'}}},
      {__typename: 'CrossReferencedEvent', id: 'E5', createdAt: '2026-12-30T10:09:00Z', actor: {login: 'bob', avatarUrl: null}, source: {__typename: 'PullRequest', number: 7, title: 'Docs: note the sleep bug', url: 'https://github.com/acme/docs/pull/7', state: 'OPEN', isDraft: true, repository: {nameWithOwner: 'acme/docs'}}},
      {__typename: 'ClosedEvent', id: 'E6', createdAt: '2026-12-31T12:00:00Z', actor: {login: 'bob', avatarUrl: null}, stateReason: 'NOT_PLANNED'},
      {__typename: 'PinnedEvent', id: 'E7', createdAt: '2026-12-31T12:00:00Z'},
    ]},
  }},
};

// Spec: MUS-SPEC-08-1340E (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340e)
test('#1331 the issue detail maps reactions, comments, closing and mentioning pull requests, events and permissions', () => {
  const detail = toIssueDetail(DETAIL, 'f');
  assert.equal(detail.repository, 'acme/widgets');
  assert.deepEqual(detail.state, {category: 'closed', name: 'Completed', closeReason: 'completed'});
  assert.deepEqual(detail.reactions, [{content: 'THUMBS_UP', count: 2, viewerHasReacted: true}], 'reactions nobody gave are left out');
  assert.deepEqual(detail.comments.map(comment => comment.id), ['IC_1'], 'a hidden comment is left out');
  assert.equal(detail.commentsCursor, 'before-1'); assert.equal(detail.commentCount, 120);
  assert.deepEqual(detail.linkedPullRequests.map(link => [link.repository, link.number, link.state, link.closesIssue]), [['acme/widgets', 1, 'merged', true], ['acme/docs', 7, 'open', false]],
    'the closing pull request leads and a pull request that only mentions the issue follows, once');
  assert.deepEqual(detail.events.map(event => [event.kind, event.detail]), [['labeled', 'bug'], ['assigned', 'bob'], ['renamed', 'Rate limiter drops requests after sleep'],
    ['referenced', 'acme/widgets#1'], ['referenced', 'acme/docs#7'], ['closed', 'not planned']], 'an event kind with no words is left out');
  assert.deepEqual(detail.events[3]!.reference, {repository: 'acme/widgets', number: 1, kind: 'pull-request', url: 'https://github.com/acme/widgets/pull/1'});
  assert.deepEqual(detail.permissions, {comment: true, edit: true, setState: true, labels: true, assignees: true});
  assert.deepEqual(detail.states.map(state => state.name), ['Open', 'Completed', 'Not planned', 'Duplicate']);
  const reader = toIssueDetail({...DETAIL, repository: {...DETAIL.repository, viewerPermission: 'READ', issue: {...DETAIL.repository.issue, locked: true, viewerCanUpdate: false, viewerCanReopen: false}}}, 'f');
  assert.deepEqual(reader.permissions, {comment: false, edit: false, setState: false, labels: false, assignees: false}, 'a reader of a locked issue can do nothing');
  assert.throws(() => toIssueDetail({repository: {issue: null}}, 'f'), /Not found on GitHub/);
});

// Spec: MUS-SPEC-08-1340F (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340f)
test('#1331 reading an issue is one GraphQL query, cached 30 seconds, and a write drops it', async () => {
  const widgets = await github('acme/widgets');
  const calls = mock(request => {
    if (request.path === 'graphql') return ok({data: DETAIL});
    if (request.method === 'POST') return ok({id: 5, node_id: 'IC_5', user: {login: 'bob'}, body: 'Thanks', created_at: '2026-12-31T13:00:00Z', html_url: 'https://github.com/acme/widgets/issues/11#issuecomment-5'});
    return {status: 404, headers: {}, body: {message: 'Not Found'}};
  });
  const detail = await getIssue(widgets, 11);
  assert.equal(detail.title, 'Rate limiter drops requests after sleep');
  assert.equal(calls.length, 1); assert.equal(calls[0]!.method, 'POST'); assert.equal(calls[0]!.path, 'graphql');
  assert.match((calls[0]!.body as {query: string}).query, /^query\(/, 'a query, never a mutation');
  await getIssue(widgets, 11);
  assert.equal(calls.length, 1, 'kept for 30 s');
  const comment = await addIssueComment(widgets, 11, '  Thanks  ');
  assert.deepEqual(calls.at(-1), {method: 'POST', path: 'repos/acme/widgets/issues/11/comments', body: {body: 'Thanks'}});
  assert.equal(comment.id, 'IC_5');
  await getIssue(widgets, 11);
  assert.equal(calls.filter(call => call.path === 'graphql').length, 2, 'the comment dropped the cached detail');
  await assert.rejects(addIssueComment(widgets, 11, '   '), /Enter a comment/);
  await assert.rejects(getIssue(widgets, 0), /Choose an issue/);
});

// Spec: MUS-SPEC-08-1340G (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340g)
test('#1331 state changes send the close reason, reopen, refuse to change a closed reason, and edits send only what changed', async () => {
  assert.deepEqual(stateBody('completed'), {state: 'closed', state_reason: 'completed'});
  assert.deepEqual(stateBody('not-planned'), {state: 'closed', state_reason: 'not_planned'});
  assert.deepEqual(stateBody('duplicate'), {state: 'closed', state_reason: 'duplicate'});
  assert.deepEqual(stateBody('open'), {state: 'open'});
  assert.throws(() => stateBody('merged' as never), /Choose a state/);
  const widgets = await github('acme/widgets');
  let current: Record<string, unknown> = {state: 'open', state_reason: null};
  const calls = mock(request => {
    if (request.method === 'GET') return ok(current);
    if (request.method === 'PATCH') { const body = request.body as Record<string, unknown>; current = {...current, ...body}; return ok({...current, title: body.title ?? 'T', body: body.body ?? ''}); }
    return {status: 404, headers: {}, body: {}};
  });
  assert.deepEqual(await setIssueState(widgets, 11, 'not-planned'), {state: {category: 'closed', name: 'Not planned', closeReason: 'not-planned'}});
  assert.deepEqual(calls.at(-1), {method: 'PATCH', path: 'repos/acme/widgets/issues/11', body: {state: 'closed', state_reason: 'not_planned'}});
  const patches = () => calls.filter(call => call.method === 'PATCH').length;
  await assert.rejects(setIssueState(widgets, 11, 'completed'), /cannot change why a closed issue was closed/);
  assert.equal(patches(), 1, 'nothing is sent when GitHub would ignore it');
  await setIssueState(widgets, 11, 'open');
  assert.deepEqual(calls.at(-1)!.body, {state: 'open'});
  await setIssueState(widgets, 11, 'open');
  assert.equal(patches(), 2, 'reopening an open issue sends nothing');
  await updateIssue(widgets, 11, {title: '  New title '});
  assert.deepEqual(calls.at(-1)!.body, {title: 'New title'});
  await updateIssue(widgets, 11, {body: ''});
  assert.deepEqual(calls.at(-1)!.body, {body: ''}, 'a description can be emptied');
  await assert.rejects(updateIssue(widgets, 11, {title: ' '}), /Enter a title/);
  await assert.rejects(updateIssue(widgets, 11, {}), /Nothing to change/);
});

// Spec: MUS-SPEC-08-1340H (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340h)
test('#1331 labels and assignees are set by adding and removing the difference, and an assignee GitHub skipped is reported', async () => {
  assert.deepEqual(diffNames(['bug', 'Docs'], ['docs', 'enhancement']), {add: ['enhancement'], remove: ['bug']}, 'names compare without case');
  const widgets = await github('acme/widgets');
  let labels = [{name: 'bug', color: 'd73a4a'}, {name: 'docs', color: '0075ca'}];
  let assignees = [{login: 'bob'}];
  const calls = mock(request => {
    if (request.method === 'GET') return ok({labels, assignees});
    if (request.path.endsWith('/labels') && request.method === 'POST') { labels = [...labels, ...(request.body as {labels: string[]}).labels.map(name => ({name, color: 'a2eeef'}))]; return ok(labels); }
    if (request.path.includes('/labels/') && request.method === 'DELETE') { const name = decodeURIComponent(request.path.split('/labels/')[1]!); labels = labels.filter(label => label.name !== name); return ok(labels); }
    if (request.path.endsWith('/assignees') && request.method === 'POST') { assignees = [...assignees, ...(request.body as {assignees: string[]}).assignees.filter(login => login !== 'stranger').map(login => ({login}))]; return ok({assignees}); }
    if (request.path.endsWith('/assignees') && request.method === 'DELETE') { const gone = (request.body as {assignees: string[]}).assignees; assignees = assignees.filter(user => !gone.includes(user.login)); return ok({assignees}); }
    return {status: 404, headers: {}, body: {}};
  });
  const result = await setIssueLabels(widgets, 11, ['docs', 'good first issue']);
  assert.deepEqual(calls.filter(call => call.method !== 'GET').map(call => [call.method, call.path, call.body]), [
    ['POST', 'repos/acme/widgets/issues/11/labels', {labels: ['good first issue']}],
    ['DELETE', 'repos/acme/widgets/issues/11/labels/bug', undefined],
  ]);
  assert.deepEqual(result.labels.map(label => label.name), ['docs', 'good first issue']);
  calls.length = 0;
  const people = await setIssueAssignees(widgets, 11, ['alice']);
  assert.deepEqual(calls.filter(call => call.method !== 'GET').map(call => [call.method, call.path, call.body]), [
    ['POST', 'repos/acme/widgets/issues/11/assignees', {assignees: ['alice']}],
    ['DELETE', 'repos/acme/widgets/issues/11/assignees', {assignees: ['bob']}],
  ]);
  assert.deepEqual(people.assignees.map(actor => actor.login), ['alice']);
  await assert.rejects(setIssueAssignees(widgets, 11, ['alice', 'stranger']), /GitHub did not assign everyone/);
  calls.length = 0;
  await setIssueLabels(widgets, 11, ['docs', 'good first issue']);
  assert.deepEqual(calls.map(call => call.method), ['GET'], 'no change, no write');
});

// Spec: MUS-SPEC-08-1340I (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340i)
test('#1331 a GitLab folder is named as a tracker issues are not read from, and its issue commands are refused naming GitLab', async () => {
  const widgets = await github('acme/widgets'), lab = await repo('https://gitlab.com/acme/tools.git');
  mock(() => ok({data: {viewer: {login: 'bob'}, r0: {pageInfo: {hasNextPage: false}, nodes: [node()]}}}));
  const result = await searchIssuesAcrossForges([
    {folderId: 'w', path: widgets, forge: githubForge},
    {folderId: 'l', path: lab, forge: gitlabForge},
  ], {folderIds: [], state: 'open', involvement: 'all'});
  assert.deepEqual(result.rows.map(row => row.number), [11]);
  assert.deepEqual(result.trackers, [
    {tracker: 'github', host: 'github.com', folderIds: ['w'], configured: true},
    {tracker: 'gitlab', host: 'gitlab.com', folderIds: ['l'], configured: false, detail: 'Issues on GitLab are not shown in Muster yet. Open the repository on GitLab to see them.'},
  ]);
  assert.equal(gitlabForge.issues, undefined);
  const domain = createGitHubDomain({folderFor: (id: string) => ({id, name: id, path: id === 'l' ? lab : widgets}), emit: () => undefined} as never);
  await assert.rejects(Promise.resolve(domain.handlers['github.issue.get']!({folderId: 'l', number: 1})), /Issues on GitLab are not shown in Muster yet/);
  await assert.rejects(Promise.resolve(domain.handlers['github.issue.comment']!({folderId: 'l', number: 1, body: 'hi'})), /Issues on GitLab/);
  for (const name of ['github.issue.search', 'github.issue.get', 'github.issue.comments', 'github.issue.candidates', 'github.issue.comment', 'github.issue.setState', 'github.issue.update', 'github.issue.labels', 'github.issue.assignees']) {
    assert.ok(isCommandName(name), `${name} is a runtime command`);
  }
});
