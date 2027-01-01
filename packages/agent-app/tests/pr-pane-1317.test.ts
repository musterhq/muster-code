/** #1317 PR pane: a pushed head doesn't swap silently and a stale merge is refused plainly; the CI banner follows the
 *  newest check results; your own PR only offers Comment and GitHub's review refusals read as plain words.
 *  GitHub is a mocked transport: no network, no real repositories. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, test} from 'node:test';
import {listFiles, mergePullRequest, repoInfo, setGitHubTransport, submitReview, type GitHubRequest, type GitHubResponse} from '../src/runtime/github.ts';
import {ciBannerTitle, latestChecks, pinReviewedHead, reviewEvents, viewerIsAuthor} from '../src/renderer/pullRequestReview.ts';
import {cleanIpcError} from '../src/renderer/components/resourceErrors.ts';
import type {GitHubPullRequest} from '../src/shared/domains/github-protocol.ts';

const roots: string[] = [];
afterEach(async () => { setGitHubTransport(); await Promise.all(roots.splice(0).map(root => rm(root, {recursive: true, force: true}))); });

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => execFile('git', args, {cwd, env: {...process.env, GIT_TERMINAL_PROMPT: '0'}}, (error, stdout, stderr) => error ? reject(new Error(`git ${args.join(' ')}: ${stderr}`)) : resolve(String(stdout))));
}
/** A repository whose origin reads as github.com/acme/widgets; nothing is pushed. */
async function repo(): Promise<string> {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), 'muster-1317-'))); roots.push(dir);
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['remote', 'add', 'origin', 'https://github.com/acme/widgets.git']);
  return dir;
}
const ok = (body: unknown, status = 200): GitHubResponse => ({status, headers: {}, body});
function mockGitHub(route: (request: GitHubRequest) => GitHubResponse | undefined) {
  const calls: GitHubRequest[] = [];
  setGitHubTransport(async (_cwd, request) => { calls.push(request); return route(request) ?? {status: 404, headers: {}, body: {message: 'Not Found'}}; });
  return calls;
}
const REPO = {full_name: 'acme/widgets', html_url: 'https://github.com/acme/widgets', default_branch: 'main', allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: true, permissions: {push: true}};
const rawPull = {number: 7, node_id: 'PR_7', title: 'Add widget', body: '', html_url: 'https://github.com/acme/widgets/pull/7', state: 'open', draft: false,
  user: {login: 'Octo'}, head: {ref: 'feature/widget', sha: 'abc123'}, base: {ref: 'main'}, mergeable: true, mergeable_state: 'clean', additions: 3, deletions: 1, changed_files: 1, commits: 1,
  requested_reviewers: [], created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-02T00:00:00Z'};
const pr = (extra: Partial<GitHubPullRequest> = {}): GitHubPullRequest => ({number: 7, nodeId: 'n', title: 'Add widget', body: '', url: 'u', state: 'open', draft: false, author: 'octo',
  headRef: 'feature/widget', headSha: 'aaa', baseRef: 'main', mergeable: true, mergeableState: 'clean', additions: 3, deletions: 1, changedFiles: 1, commits: 1, requestedReviewers: [], createdAt: '', updatedAt: '', ...extra});

// Spec: MUS-SPEC-08-1317A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1317a)
test('#1317 a pushed head keeps the reviewed commits on screen and a merge on the old head is refused in plain words', async () => {
  const reviewed = pr();
  const latest = pr({headSha: 'bbb', commits: 2, additions: 9, deletions: 4, changedFiles: 3, mergeableState: 'unstable', title: 'Add widget (v2)'});
  const pinned = pinReviewedHead(latest, reviewed);
  assert.equal(pinned.newHead, 'bbb', 'the new head is reported, not adopted');
  assert.equal(pinned.shown.headSha, 'aaa', 'the pane keeps the head the user loaded, so Merge sends it');
  assert.deepEqual([pinned.shown.commits, pinned.shown.additions, pinned.shown.deletions, pinned.shown.changedFiles], [1, 3, 1, 1]);
  assert.equal(pinned.shown.title, 'Add widget (v2)', 'everything else is current');
  assert.deepEqual(pinReviewedHead(latest, latest), {shown: latest}, 'loading the new commits clears the notice');
  assert.deepEqual(pinReviewedHead(latest, undefined), {shown: latest}, 'the first load is the reviewed head');
  assert.equal(pinReviewedHead({...latest, state: 'merged'}, reviewed).newHead, undefined, 'a merged PR shows as it is now');

  const dir = await repo();
  let remoteHead = 'aaa';
  const calls = mockGitHub(request => {
    if (request.method === 'GET' && request.path === 'repos/acme/widgets') return ok(REPO);
    if (request.method === 'GET' && request.path === 'repos/acme/widgets/pulls/7') return ok({...rawPull, head: {ref: 'feature/widget', sha: remoteHead}});
    if (request.method === 'GET' && request.path.startsWith('repos/acme/widgets/pulls/7/files')) return ok([{filename: remoteHead === 'aaa' ? 'a.ts' : 'b.ts', status: 'modified', additions: 1, deletions: 0}]);
    if (request.method === 'PUT' && request.path.endsWith('pulls/7/merge'))
      return (request.body as {sha: string}).sha === 'bbb' ? ok({merged: true, sha: 'm1', message: 'Pull Request successfully merged'}) : {status: 409, headers: {}, body: {message: 'Head branch was modified. Review and try the merge again.'}};
    return undefined;
  });
  assert.deepEqual((await listFiles(dir, 7)).items.map(file => file.path), ['a.ts']);
  remoteHead = 'bbb';
  const kept = await listFiles(dir, 7, true, 'aaa');
  assert.deepEqual([kept.headSha, kept.items.map(file => file.path)], ['bbb', ['b.ts']], 'Refresh reads the latest head');
  assert.deepEqual((await listFiles(dir, 7, false, 'aaa')).items.map(file => file.path), ['a.ts'], 'the reviewed head keeps its files after a push');
  await assert.rejects(mergePullRequest(dir, 7, 'squash', 'aaa'), (error: Error) => {
    assert.equal(error.message, 'New commits were pushed to this pull request since you loaded it. Load the new commits and review them before you merge.');
    return true;
  });
  assert.deepEqual(calls.find(call => call.method === 'PUT')!.body, {merge_method: 'squash', sha: 'aaa'}, 'the reviewed head is the one GitHub checks');
  assert.equal((await mergePullRequest(dir, 7, 'squash', 'bbb')).merged, true, 'after loading the new head the merge goes through');
});

// Spec: MUS-SPEC-08-1317B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1317b)
test('#1317 the CI banner title and tone follow the newest check results, not the failure that raised it', () => {
  const failing = {passed: 2, failed: 2, pending: 0, skipped: 0}, fixed = {passed: 4, failed: 0, pending: 0, skipped: 0};
  assert.deepEqual(latestChecks({summary: failing, at: 100}, {checks: fixed, at: 200}), {summary: fixed, fromRepair: true}, 'a repair reading newer than the poll wins');
  assert.deepEqual(latestChecks({summary: fixed, at: 300}, {checks: failing, at: 200}), {summary: fixed, fromRepair: false}, 'a poll newer than the repair wins');
  assert.deepEqual(latestChecks({summary: failing, headSha: 'old', at: 300}, {checks: fixed, headSha: 'fix', replaced: ['old'], at: 200}), {summary: fixed, fromRepair: true}, 'a later poll still about the head the repair pushed over is older news');
  assert.deepEqual(latestChecks({summary: failing, headSha: 'new', at: 300}, {checks: fixed, headSha: 'fix', replaced: ['old'], at: 200}), {summary: failing, fromRepair: false}, 'a poll of a head pushed after the repair wins');
  assert.deepEqual(latestChecks({summary: failing, at: 100}, {at: 200}), {summary: failing, fromRepair: false}, 'a repair with no reading yet changes nothing');
  assert.deepEqual(latestChecks(undefined, {checks: fixed, at: 1}), {summary: fixed, fromRepair: true});
  assert.equal(latestChecks(undefined, undefined), undefined);
  assert.equal(ciBannerTitle(failing, '#7'), '2 checks failing on #7');
  assert.equal(ciBannerTitle({...failing, failed: 1}, '#7'), '1 check failing on #7');
  assert.equal(ciBannerTitle({passed: 1, failed: 0, pending: 3, skipped: 0}, '#7'), '3 checks running on #7');
  assert.equal(ciBannerTitle(fixed, '#7'), 'All checks passing on #7');
  assert.equal(ciBannerTitle({passed: 0, failed: 0, pending: 0, skipped: 2}, '!7'), 'No checks failing on !7');
});

// Spec: MUS-SPEC-08-1317C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1317c)
test('#1317 on your own PR only Comment is offered and GitHub review refusals read as plain words', async () => {
  assert.equal(viewerIsAuthor({author: 'Octo'}, 'octo'), true, 'logins compare without case');
  assert.equal(viewerIsAuthor({author: 'octo'}, 'rev'), false);
  assert.equal(viewerIsAuthor({author: 'octo'}, undefined), false, 'an unknown viewer keeps every outcome');
  assert.deepEqual(reviewEvents(true).map(([id]) => id), ['COMMENT']);
  assert.deepEqual(reviewEvents(false).map(([id]) => id), ['COMMENT', 'APPROVE', 'REQUEST_CHANGES']);

  const dir = await repo();
  let refusal = 'Can not approve your own pull request';
  mockGitHub(request => {
    if (request.method === 'GET' && request.path === 'repos/acme/widgets') return ok(REPO);
    if (request.method === 'POST' && request.path === 'graphql' && /viewer\s*\{\s*login/.test((request.body as {query: string}).query)) return ok({data: {viewer: {login: 'octo'}}});
    if (request.method === 'GET' && request.path === 'repos/acme/widgets/pulls/7') return ok(rawPull);
    if (request.method === 'POST' && request.path.endsWith('pulls/7/reviews')) return {status: 422, headers: {}, body: {message: 'Unprocessable Entity', errors: [refusal]}};
    return undefined;
  });
  assert.equal((await repoInfo(dir)).viewerLogin, undefined, 'a plain repository read stays GET-only');
  assert.equal((await repoInfo(dir, false, true)).viewerLogin, 'octo', 'asked for, the repository read names the signed-in account');
  const message = async (event: string, body = 'note') => { try { await submitReview(dir, 7, event, body); return ''; } catch (error) { return cleanIpcError(new Error(`github.pr.review: GitHubError: ${(error as Error).message}`)); } };
  assert.equal(await message('APPROVE', ''), 'You can’t approve your own pull request. Leave a comment instead.');
  refusal = 'Review Can not request changes on your own pull request';
  assert.equal(await message('REQUEST_CHANGES'), 'You can’t request changes on your own pull request. Leave a comment instead.');
  refusal = 'User can only have one pending review per pull request';
  assert.equal(await message('COMMENT'), 'You already have a pending review on this pull request. Submit or discard it on GitHub, then try again.');
  refusal = 'Something else';
  assert.equal(await message('COMMENT'), 'GitHub didn’t accept this review. Refresh the pull request and try again.');
  assert.equal(cleanIpcError(new Error('github.pr.review: GitHubError: Unprocessable Entity')), 'Unprocessable Entity', 'the error class name never reaches the user');
});
