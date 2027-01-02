/** #1331 part 5 (spec group 1341): the pull request Timeline's activity read, the reviewer and label writes, the candidate
 *  read and the review pinned to the head on screen, against a mocked GitHub transport. No network, no real gh. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, test} from 'node:test';
import {setGitHubTransport, submitReview, type GitHubRequest, type GitHubResponse} from '../src/runtime/github.ts';
import {pullRequestActivity, pullRequestCandidates, removeReviewers, setPullRequestLabels, toActivityEvent} from '../src/runtime/github-pr-activity.ts';
import {resetPullRequestCache} from '../src/runtime/git-local.ts';

const roots: string[] = [];
afterEach(async () => { setGitHubTransport(); resetPullRequestCache(); await Promise.all(roots.splice(0).map(root => rm(root, {recursive: true, force: true}))); });
const git = (cwd: string, args: string[]) => new Promise<void>((resolve, reject) => execFile('git', args, {cwd}, error => error ? reject(error) : resolve()));
async function repo(): Promise<string> {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), 'muster-1341-'))); roots.push(dir);
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['remote', 'add', 'origin', 'https://github.com/acme/widgets.git']);
  return dir;
}
type Route = (request: GitHubRequest) => GitHubResponse | undefined;
function mockGitHub(...routes: Route[]) {
  const calls: GitHubRequest[] = [];
  setGitHubTransport(async (_cwd, request) => {
    calls.push(request);
    for (const route of routes) { const response = route(request); if (response) return response; }
    return {status: 404, headers: {}, body: {message: 'Not Found'}};
  });
  return calls;
}
const ok = (body: unknown, status = 200): GitHubResponse => ({status, headers: {}, body});
const on = (method: string, pattern: RegExp, respond: (request: GitHubRequest) => GitHubResponse): Route => request => request.method === method && pattern.test(request.path) ? respond(request) : undefined;
const graphqlOf = (request: GitHubRequest) => (request.body as {query: string}).query;
const pull = (sha: string) => ({number: 7, node_id: 'PR_7', title: 'Add widget', body: '', html_url: 'https://github.com/acme/widgets/pull/7', state: 'open', draft: false, user: {login: 'octo'},
  head: {ref: 'feature/widget', sha}, base: {ref: 'main', repo: {owner: {login: 'acme'}}}, requested_reviewers: [{login: 'rev'}], requested_teams: [{slug: 'core'}], created_at: '', updated_at: ''});

const actor = {login: 'alice', avatarUrl: 'https://avatars.example/alice'};
const TIMELINE = {repository: {pullRequest: {timelineItems: {pageInfo: {hasPreviousPage: true}, nodes: [
  {__typename: 'PullRequestCommit', id: 'PRC_1', commit: {oid: 'aaa1111bbbb', messageHeadline: 'Add the widget', committedDate: '2027-01-01T10:00:00Z', additions: 12, deletions: 3, authors: {nodes: [{name: 'Alice', user: actor}, {name: 'Pair Programmer', user: null}]}}},
  {__typename: 'HeadRefForcePushedEvent', id: 'FP_1', createdAt: '2027-01-01T11:00:00Z', actor, beforeCommit: {oid: 'aaa1111bbbb'}, afterCommit: {oid: 'ccc3333dddd'}},
  {__typename: 'LabeledEvent', id: 'L_1', createdAt: '2027-01-01T11:01:00Z', actor, label: {name: 'needs review'}},
  {__typename: 'UnlabeledEvent', id: 'L_2', createdAt: '2027-01-01T11:02:00Z', actor, label: {name: 'wip'}},
  {__typename: 'AssignedEvent', id: 'A_1', createdAt: '2027-01-01T11:03:00Z', actor, assignee: {login: 'bob'}},
  {__typename: 'UnassignedEvent', id: 'A_2', createdAt: '2027-01-01T11:04:00Z', actor, assignee: {login: 'carol'}},
  {__typename: 'ReviewRequestedEvent', id: 'R_1', createdAt: '2027-01-01T11:05:00Z', actor, requestedReviewer: {slug: 'core', organization: {login: 'acme'}}},
  {__typename: 'ReviewRequestRemovedEvent', id: 'R_2', createdAt: '2027-01-01T11:06:00Z', actor, requestedReviewer: {login: 'dave'}},
  {__typename: 'RenamedTitleEvent', id: 'T_1', createdAt: '2027-01-01T11:07:00Z', actor, currentTitle: 'Add the widget <b>now</b>'},
  {__typename: 'CrossReferencedEvent', id: 'X_1', createdAt: '2027-01-01T11:08:00Z', actor, source: {__typename: 'Issue', number: 11, url: 'https://github.com/acme/widgets/issues/11', repository: {nameWithOwner: 'acme/widgets'}}},
  {__typename: 'ReadyForReviewEvent', id: 'RR_1', createdAt: '2027-01-01T11:09:00Z', actor},
  {__typename: 'ClosedEvent', id: 'C_1', createdAt: '2027-01-01T12:00:00Z', actor},
  {__typename: 'ReopenedEvent', id: 'C_2', createdAt: '2027-01-01T12:01:00Z', actor},
  {__typename: 'MergedEvent', id: 'M_1', createdAt: '2027-01-01T13:00:00Z', actor},
  {__typename: 'SubscribedEvent', id: 'S_1', createdAt: '2027-01-01T13:01:00Z', actor},
]}}}};

// Spec: MUS-SPEC-08-1341A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1341a)
test('#1331 the activity read maps commits, force-pushes, label, assignee and reviewer changes, state changes, renames and references, and is cached until a write', async () => {
  const dir = await repo();
  const calls = mockGitHub(on('POST', /^graphql$/, request => ok({data: /timelineItems/.test(graphqlOf(request)) ? TIMELINE : {}})),
    on('GET', /issues\/7$/, () => ok({labels: []})), on('POST', /issues\/7\/labels$/, () => ok([{name: 'bug', color: 'd73a4a'}])));
  const activity = await pullRequestActivity(dir, 7);
  assert.equal(activity.truncated, true, 'older events exist');
  assert.deepEqual(activity.events.map(event => [event.kind, event.detail]), [
    ['commit', null], ['force-pushed', null], ['labeled', 'needs review'], ['unlabeled', 'wip'], ['assigned', 'bob'], ['unassigned', 'carol'],
    ['review-requested', 'acme/core'], ['review-request-removed', 'dave'], ['renamed', 'Add the widget <b>now</b>'], ['referenced', 'acme/widgets#11'],
    ['ready-for-review', null], ['closed', null], ['reopened', null], ['merged', null],
  ], 'an event kind with no words (SubscribedEvent) is dropped; titles stay plain text');
  assert.deepEqual(activity.events[0]!.commit, {oid: 'aaa1111bbbb', headline: 'Add the widget', additions: 12, deletions: 3,
    authors: [{login: 'alice', avatarUrl: 'https://avatars.example/alice'}, {login: 'Pair Programmer', avatarUrl: null}]});
  assert.equal(activity.events[0]!.createdAt, '2027-01-01T10:00:00Z', 'a commit is placed at its commit time');
  assert.deepEqual(activity.events[1]!.forcePush, {before: 'aaa1111bbbb', after: 'ccc3333dddd'});
  assert.deepEqual(activity.events[9]!.reference, {repository: 'acme/widgets', number: 11, kind: 'issue', url: 'https://github.com/acme/widgets/issues/11'});
  assert.equal(toActivityEvent({__typename: 'LabeledEvent', createdAt: 'x'}), null, 'an event without an id is dropped');
  const reads = () => calls.filter(call => call.method === 'POST' && call.path === 'graphql' && /timelineItems/.test(graphqlOf(call))).length;
  assert.equal(reads(), 1);
  await pullRequestActivity(dir, 7);
  assert.equal(reads(), 1, 'a second read within 15 s is served from the cache');
  await pullRequestActivity(dir, 7, true);
  assert.equal(reads(), 2, 'Refresh bypasses the cache');
  await setPullRequestLabels(dir, 7, ['bug']);
  await pullRequestActivity(dir, 7);
  assert.equal(reads(), 3, 'a write drops the pull request’s cached reads');
});

// Spec: MUS-SPEC-08-1341B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1341b)
test('#1331 labels are set by adding and removing the difference, a label name is URL-encoded, and the same labels send only the read', async () => {
  const dir = await repo();
  let current = [{name: 'bug', color: 'd73a4a'}, {name: 'needs review/qa', color: 'fbca04'}];
  const calls = mockGitHub(
    on('GET', /^repos\/acme\/widgets\/issues\/7$/, () => ok({labels: current})),
    on('POST', /^repos\/acme\/widgets\/issues\/7\/labels$/, request => { current = [...current, ...(request.body as {labels: string[]}).labels.map(name => ({name, color: null as unknown as string}))]; return ok(current); }),
    on('DELETE', /^repos\/acme\/widgets\/issues\/7\/labels\//, request => { const name = decodeURIComponent(request.path.split('/labels/')[1]!); current = current.filter(label => label.name !== name); return ok(current); }));
  const result = await setPullRequestLabels(dir, 7, ['BUG', 'docs']);
  const writes = calls.filter(call => call.method !== 'GET').map(call => `${call.method} ${call.path}`);
  assert.deepEqual(writes, ['POST repos/acme/widgets/issues/7/labels', 'DELETE repos/acme/widgets/issues/7/labels/needs%20review%2Fqa'], 'one add, one remove; case does not count as a change');
  assert.deepEqual(calls.find(call => call.method === 'POST')!.body, {labels: ['docs']});
  assert.deepEqual(result.labels.map(label => label.name), ['bug', 'docs']);
  calls.length = 0;
  await setPullRequestLabels(dir, 7, ['docs', 'bug']);
  assert.deepEqual(calls.map(call => call.method), ['GET'], 'the same labels in another order send only the read');
  await assert.rejects(setPullRequestLabels(dir, 7, 'bug'), /Choose the labels/);
});

// Spec: MUS-SPEC-08-1341C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1341c)
test('#1331 a review is pinned to the head on screen: the same head is sent as commit_id, a moved head is refused and nothing is posted', async () => {
  const dir = await repo();
  let head = 'aaa1111bbbb';
  const calls = mockGitHub(on('GET', /pulls\/7$/, () => ok(pull(head))), on('POST', /pulls\/7\/reviews$/, () => ok({id: 1})));
  await submitReview(dir, 7, 'APPROVE', '', 'aaa1111bbbb');
  assert.deepEqual(calls.find(call => call.method === 'POST')!.body, {event: 'APPROVE', commit_id: 'aaa1111bbbb'});
  head = 'ccc3333dddd';
  calls.length = 0;
  await assert.rejects(submitReview(dir, 7, 'REQUEST_CHANGES', 'Please add a test.', 'aaa1111bbbb'),
    (error: Error) => /New commits were pushed to this pull request since you loaded it\. The head is now ccc3333, not aaa1111\./.test(error.message));
  assert.equal(calls.filter(call => call.method === 'POST').length, 0, 'no review is sent against the new head');
  await submitReview(dir, 7, 'COMMENT', 'Looks fine');
  assert.deepEqual(calls.find(call => call.method === 'POST')!.body, {event: 'COMMENT', commit_id: 'ccc3333dddd', body: 'Looks fine'}, 'without a pin the current head is reviewed, as before');
});

// Spec: MUS-SPEC-08-1341D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1341d)
test('#1331 reviewer candidates list people and teams, teams drop out when GitHub refuses them, and a review request is taken back for people and teams', async () => {
  const dir = await repo();
  let teamsRefused = false;
  const calls = mockGitHub(
    on('POST', /^graphql$/, () => ok({data: {repository: {labels: {pageInfo: {hasNextPage: false}, nodes: [{name: 'bug', color: 'd73a4a', description: 'Something is broken'}]},
      assignableUsers: {pageInfo: {hasNextPage: true}, nodes: [{login: 'rev', name: 'Rev', avatarUrl: null}, {login: 'octo', name: null, avatarUrl: 'https://avatars.example/octo'}]}}}})),
    on('GET', /^repos\/acme\/widgets\/teams/, () => teamsRefused ? ok({message: 'Must have admin rights'}, 403) : ok([{slug: 'core', name: 'Core team'}])),
    on('GET', /pulls\/7$/, () => ok(pull('aaa1111bbbb'))),
    on('DELETE', /pulls\/7\/requested_reviewers$/, () => ok({})));
  const candidates = await pullRequestCandidates(dir, 7);
  assert.deepEqual(candidates.labels, [{name: 'bug', color: 'd73a4a', description: 'Something is broken'}]);
  assert.deepEqual(candidates.reviewers.map(reviewer => `${reviewer.kind}:${reviewer.login}`), ['user:rev', 'user:octo', 'team:acme/core']);
  assert.equal(candidates.truncated, true, 'more people exist than the first page');
  teamsRefused = true;
  const people = await pullRequestCandidates(dir, 7, true);
  assert.deepEqual(people.reviewers.map(reviewer => reviewer.kind), ['user', 'user'], 'no teams when the host refuses that read');
  const pr = await removeReviewers(dir, 7, ['@rev', 'acme/core']);
  assert.deepEqual(calls.find(call => call.method === 'DELETE')!.body, {reviewers: ['rev'], team_reviewers: ['core']});
  assert.deepEqual(pr.requestedTeams, ['acme/core'], 'requested teams read as org/slug');
  await assert.rejects(removeReviewers(dir, 7, ['bad name!']), /Choose the people or teams/);
});
