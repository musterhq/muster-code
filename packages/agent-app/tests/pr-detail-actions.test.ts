/** #1331: the detail panel's writes and its richer read, against a mocked GitHub transport: no network, no real
 *  repositories. Rename and close send `PATCH /pulls/{n}`; update-branch is pinned to the head shown and its refusals
 *  read plainly; a branch is deleted only once its pull request is merged or closed. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, test} from 'node:test';
import {
  GitHubError, convertToDraft, deleteBranch, getPullRequestDetail, listChecks, mergeRules, setAutoMerge, setGitHubTransport, updateBranch, updatePullRequest,
  type GitHubRequest, type GitHubResponse,
} from '../src/runtime/github.ts';
import {GITHUB_COMMANDS} from '../src/shared/domains/github-protocol.ts';
import {isCommandName} from '../src/main/commands.ts';

const roots: string[] = [];
afterEach(async () => { setGitHubTransport(); await Promise.all(roots.splice(0).map(root => rm(root, {recursive: true, force: true}))); });

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => execFile('git', args, {cwd, env: {...process.env, GIT_TERMINAL_PROMPT: '0'}}, (error, stdout, stderr) => error ? reject(new Error(`git ${args.join(' ')}: ${stderr}`)) : resolve(String(stdout))));
}
/** A repository whose origin reads as github.com/acme/widgets; nothing is pushed or fetched. */
async function repo(): Promise<string> {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), 'muster-1331-'))); roots.push(dir);
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['remote', 'add', 'origin', 'https://github.com/acme/widgets.git']);
  return dir;
}
const ok = (body: unknown, status = 200): GitHubResponse => ({status, headers: {}, body});
const fail = (status: number, message: string): GitHubResponse => ({status, headers: {}, body: {message}});
function mockGitHub(route: (request: GitHubRequest) => GitHubResponse | undefined) {
  const calls: GitHubRequest[] = [];
  setGitHubTransport(async (_cwd, request) => { calls.push(request); return route(request) ?? fail(404, 'Not Found'); });
  return calls;
}
const REPO = {full_name: 'acme/widgets', html_url: 'https://github.com/acme/widgets', default_branch: 'main', allow_merge_commit: false, allow_squash_merge: true, allow_rebase_merge: true,
  allow_auto_merge: true, permissions: {admin: false, maintain: false, push: true, triage: true, pull: true}};
const rawPull = (extra: Record<string, unknown> = {}) => ({number: 7, node_id: 'PR_7', title: 'Add widget', body: 'Body', html_url: 'https://github.com/acme/widgets/pull/7', state: 'open', draft: false,
  user: {login: 'octo', avatar_url: 'https://avatars.example/octo.png'}, head: {ref: 'feature/widget', sha: 'abc1234', repo: {full_name: 'octo/widgets'}}, base: {ref: 'main', sha: 'base999'},
  mergeable: true, mergeable_state: 'behind', additions: 3, deletions: 1, changed_files: 1, commits: 1, requested_reviewers: [], auto_merge: null,
  created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-02T00:00:00Z', ...extra});

// Spec: MUS-SPEC-08-1332C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332c)
test('#1331 rename, close and reopen send PATCH bodies; the detail read adds behind-by, permissions and capabilities with GETs only', async () => {
  const dir = await repo();
  let state = 'open';
  const calls = mockGitHub(request => {
    if (request.method === 'GET' && request.path === 'repos/acme/widgets') return ok(REPO);
    if (request.method === 'GET' && request.path === 'repos/acme/widgets/pulls/7') return ok(rawPull({state}));
    if (request.method === 'GET' && request.path.startsWith('repos/acme/widgets/compare/main...abc1234')) return ok({behind_by: 3, ahead_by: 1});
    if (request.method === 'PATCH' && request.path === 'repos/acme/widgets/pulls/7') { state = (request.body as {state?: string}).state ?? state; return ok(rawPull({...(request.body as object), state})); }
    return undefined;
  });
  const detail = await getPullRequestDetail(dir, 7);
  assert.equal(detail.behindBy, 3);
  assert.deepEqual(detail.viewerPermissions, {merge: true, write: true, triage: true});
  assert.deepEqual(detail.capabilities, {mergeMethods: ['squash', 'rebase'], autoMerge: true, updateBranch: true, deleteBranch: true});
  assert.equal(detail.avatarUrl, 'https://avatars.example/octo.png');
  assert.equal(detail.headRepo, 'octo/widgets');
  assert.equal(detail.autoMerge, null, 'auto-merge is reported off');
  assert.ok(calls.every(call => call.method === 'GET'), 'the detail read stays GET-only, so background polling never POSTs');

  const renamed = await updatePullRequest(dir, 7, {title: '  Add the widget  '});
  assert.deepEqual(calls.at(-1), {method: 'PATCH', path: 'repos/acme/widgets/pulls/7', body: {title: 'Add the widget'}});
  assert.equal(renamed.title, 'Add the widget');
  await updatePullRequest(dir, 7, {state: 'closed'});
  assert.deepEqual(calls.at(-1)!.body, {state: 'closed'});
  await updatePullRequest(dir, 7, {state: 'open', body: 'New body'});
  assert.deepEqual(calls.at(-1)!.body, {body: 'New body', state: 'open'});
  await assert.rejects(updatePullRequest(dir, 7, {}), /Nothing to change/);
  await assert.rejects(updatePullRequest(dir, 7, {state: 'merged'}), /Choose open or closed/);
  await assert.rejects(updatePullRequest(dir, 7, {title: '   '}), /Enter a title/);
  assert.ok(GITHUB_COMMANDS['github.pr.update'] && isCommandName('github.pr.update') && isCommandName('github.pr.updateBranch') && isCommandName('github.pr.deleteBranch'));
});

// Spec: MUS-SPEC-08-1332D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332d)
test('#1331 update branch sends the head shown as expected_head_sha and its 409 and 422 refusals read in plain words', async () => {
  const dir = await repo();
  let refuse: GitHubResponse | undefined;
  const calls = mockGitHub(request => {
    if (request.method === 'GET' && request.path === 'repos/acme/widgets/pulls/7') return ok(rawPull());
    if (request.method === 'PUT' && request.path === 'repos/acme/widgets/pulls/7/update-branch') return refuse ?? ok({message: 'Updating pull request branch.'}, 202);
    if (request.method === 'POST' && request.path === 'graphql') return ok({data: {updatePullRequestBranch: {pullRequest: {id: 'PR_7'}}}});
    return undefined;
  });
  assert.deepEqual(await updateBranch(dir, 7, 'merge', 'abc1234'), {ok: true});
  assert.deepEqual(calls.at(-1), {method: 'PUT', path: 'repos/acme/widgets/pulls/7/update-branch', body: {expected_head_sha: 'abc1234'}});
  await updateBranch(dir, 7, 'rebase', 'abc1234');
  const mutation = calls.at(-1)!.body as {query: string; variables: Record<string, unknown>};
  assert.match(mutation.query, /updatePullRequestBranch\(input:\{pullRequestId:\$id,expectedHeadOid:\$sha,updateMethod:REBASE\}\)/);
  assert.deepEqual(mutation.variables, {id: 'PR_7', sha: 'abc1234'});

  refuse = fail(422, 'expected head sha didn’t match current head ref.');
  await assert.rejects(updateBranch(dir, 7, 'merge', 'abc1234'), (error: Error) => error instanceof GitHubError && error.message === 'New commits were pushed to this pull request since you loaded it. Load the new commits, then update the branch.');
  refuse = fail(422, 'merge conflict between base and head');
  await assert.rejects(updateBranch(dir, 7, 'merge', 'abc1234'), {message: 'The base branch can’t be merged into this branch cleanly. Resolve the conflicts first.'});
  refuse = fail(409, '');
  await assert.rejects(updateBranch(dir, 7, 'merge', 'abc1234'), {message: 'GitHub couldn’t update this branch. Refresh the pull request and try again.'});
  refuse = fail(403, 'Must have push access');
  await assert.rejects(updateBranch(dir, 7, 'merge', 'abc1234'), {message: 'GitHub refused: Must have push access'}, 'other refusals keep their own words');
  await assert.rejects(updateBranch(dir, 7, 'squash', 'abc1234'), /Choose merge or rebase/);
  await assert.rejects(updateBranch(dir, 7, 'merge', ''), /Enter the head commit/);
});

// Spec: MUS-SPEC-08-1332E (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332e)
test('#1331 delete branch refuses an open pull request and deletes the head ref in the head repository once merged', async () => {
  const dir = await repo();
  let state = 'open', merged = false;
  const calls = mockGitHub(request => {
    if (request.method === 'GET' && request.path === 'repos/acme/widgets/pulls/7') return ok(rawPull({state, merged, head: {ref: 'feature/widget', sha: 'abc1234', repo: {full_name: 'acme/widgets'}}}));
    if (request.method === 'DELETE' && request.path === 'repos/acme/widgets/git/refs/heads/feature/widget') return {status: 204, headers: {}, body: null};
    if (request.method === 'POST' && request.path === 'graphql') return ok({data: {}});
    return undefined;
  });
  await assert.rejects(deleteBranch(dir, 7), (error: Error) => error instanceof GitHubError && error.code === 'validation' && /Merge or close the pull request before deleting its branch/.test(error.message));
  assert.ok(!calls.some(call => call.method === 'DELETE'), 'nothing is deleted while the pull request is open');
  state = 'closed'; merged = true;
  assert.deepEqual(await deleteBranch(dir, 7), {ok: true});
  assert.deepEqual(calls.at(-1), {method: 'DELETE', path: 'repos/acme/widgets/git/refs/heads/feature/widget'});

  // Convert to draft and auto-merge are GraphQL mutations on the PR's node.
  state = 'open'; merged = false;
  await convertToDraft(dir, 7);
  assert.match((calls.filter(call => call.path === 'graphql').at(-1)!.body as {query: string}).query, /convertPullRequestToDraft/);
  await setAutoMerge(dir, 7, true, 'squash', 'abc1234');
  assert.deepEqual((calls.filter(call => call.path === 'graphql').at(-1)!.body as {variables: unknown}).variables, {id: 'PR_7', method: 'SQUASH', sha: 'abc1234'});
  await setAutoMerge(dir, 7, false);
  assert.match((calls.filter(call => call.path === 'graphql').at(-1)!.body as {query: string}).query, /disablePullRequestAutoMerge/);
});

// Spec: MUS-SPEC-08-1332F (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332f)
test('#1331 unresolved threads block a merge only where the base branch requires resolution, and checks can stay on the reviewed head', async () => {
  const dir = await repo();
  let requires = true;
  const calls = mockGitHub(request => {
    if (request.method === 'POST' && request.path === 'graphql') return ok({data: {repository: {pullRequest: {baseRef: {branchProtectionRule: requires ? {requiresConversationResolution: true} : null}, reviewThreads: {nodes: [{isResolved: true}, {isResolved: false}]}}}}});
    if (request.method === 'GET' && request.path === 'repos/acme/widgets/pulls/7') return ok(rawPull({head: {ref: 'feature/widget', sha: 'bbb2222'}}));
    if (request.method === 'GET' && /commits\/[0-9a-f]+\/check-runs/.test(request.path)) return ok({total_count: 1, check_runs: [{id: 1, name: 'build', status: 'completed', conclusion: 'success'}]});
    if (request.method === 'GET' && /commits\/[0-9a-f]+\/status/.test(request.path)) return ok({statuses: []});
    return undefined;
  });
  assert.deepEqual(await mergeRules(dir, 7), {requiresConversationResolution: true, unresolvedThreads: 1, unresolvedThreadsBlockMerge: true});
  requires = false;
  assert.deepEqual(await mergeRules(dir, 7, true), {requiresConversationResolution: false, unresolvedThreads: 1, unresolvedThreadsBlockMerge: false});
  const pinned = await listChecks(dir, 7, true, 'aaa1111');
  assert.equal(pinned.headSha, 'aaa1111', 'the reviewed head keeps its checks while a newer push waits');
  assert.ok(calls.some(call => call.path.includes('commits/aaa1111/check-runs')));
  assert.equal((await listChecks(dir, 7, true)).headSha, 'bbb2222', 'without a pin the latest head is read');
});
