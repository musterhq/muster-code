/** #1368: one folder whose path was deleted must not break the Pull requests and Issues screens for the other folders. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, test} from 'node:test';
import {setGitHubTransport, type GitHubRequest, type GitHubResponse} from '../src/runtime/github.ts';
import {resetPullRequestCache} from '../src/runtime/git-local.ts';
import {createGitHubDomain} from '../src/runtime/domains/github.ts';
import {forgeFor, githubForge} from '../src/runtime/forge/index.ts';

const roots: string[] = [];
afterEach(async () => { setGitHubTransport(); resetPullRequestCache(); await Promise.all(roots.splice(0).map(root => rm(root, {recursive: true, force: true}))); });

const git = (cwd: string, args: string[]) => new Promise<string>((resolve, reject) => execFile('git', args, {cwd, env: {...process.env, GIT_TERMINAL_PROMPT: '0'}}, (error, stdout, stderr) => error ? reject(new Error(stderr)) : resolve(String(stdout))));
/** An empty repository whose origin reads as github.com/<slug>. Nothing is ever pushed. */
async function repo(slug: string): Promise<string> {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), 'muster-1368-')));
  roots.push(dir);
  await git(dir, ['init', '-q', '-b', 'main']);
  await git(dir, ['remote', 'add', 'origin', `https://github.com/${slug}.git`]);
  return dir;
}
/** A folder that existed once: made, then deleted, as when the user removes it outside Muster. */
async function gone(): Promise<string> {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), 'muster-1368-gone-')));
  await rm(dir, {recursive: true, force: true});
  return dir;
}

const pull = {
  number: 4, title: 'Fix crash when the config file is empty', url: 'https://github.com/acme/widgets/pull/4', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE',
  reviewDecision: null, createdAt: '2026-12-30T10:00:00Z', updatedAt: '2026-12-31T10:00:00Z', additions: 3, deletions: 1, viewerDidAuthor: false,
  headRefName: 'fix/empty-config', baseRefName: 'main', author: {login: 'alice', avatarUrl: null, name: 'Alice'}, labels: {nodes: []},
  reviewRequests: {nodes: []}, commits: {nodes: []}, repository: {nameWithOwner: 'acme/widgets'},
};
const issue = {
  number: 11, title: 'Rate limiter drops requests after sleep', url: 'https://github.com/acme/widgets/issues/11', state: 'OPEN', stateReason: null,
  createdAt: '2026-12-30T10:00:00Z', updatedAt: '2026-12-31T10:00:00Z', closedAt: null, author: {login: 'alice', avatarUrl: null, name: 'Alice'},
  assignees: {nodes: []}, labels: {nodes: []}, comments: {totalCount: 0}, repository: {nameWithOwner: 'acme/widgets'},
};
/** GitHub answers one search alias per repository it was asked about, with the given node. */
function mockGitHub(item: unknown) {
  const calls: GitHubRequest[] = [];
  setGitHubTransport(async (_cwd, request): Promise<GitHubResponse> => {
    calls.push(request);
    if (request.path !== 'graphql') return {status: 404, headers: {}, body: {message: 'Not Found'}};
    return {status: 200, headers: {}, body: {data: {viewer: {login: 'rev'}, r0: {pageInfo: {hasNextPage: false, endCursor: null}, nodes: [item]}}}};
  });
  return calls;
}
const domainWith = (paths: Record<string, string>) => createGitHubDomain({folderFor: (id: string) => {
  if (!(id in paths)) throw new Error('Unknown folder');
  return {id, name: id, path: paths[id]};
}, emit: () => undefined} as never);

// Spec: MUS-SPEC-08-1368A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1368a)
test('#1368 the Pull requests search lists the other folders when one folder path is gone, and names the missing folder', async () => {
  const widgets = await repo('acme/widgets'), missing = await gone();
  mockGitHub(pull);
  const domain = domainWith({gone: missing, w: widgets});
  const result = await domain.handlers['github.pr.search']!({folderIds: ['gone', 'w'], state: 'open', involvement: 'all'}) as {rows: Array<{folderId: string; number: number}>; errors: Array<{folderId: string; message: string}>};
  assert.deepEqual(result.rows.map(row => [row.folderId, row.number]), [['w', 4]], 'the folder that still exists lists its pull request');
  assert.deepEqual(result.errors.map(error => error.folderId), ['gone'], 'only the missing folder reports a problem');
  assert.match(result.errors[0]!.message, /no longer exists/);
  assert.doesNotMatch(result.errors[0]!.message, /ENOENT|realpath/, 'the message is in plain words');
  assert.equal(await forgeFor(missing), githubForge, 'a single-folder command on the missing folder picks a forge instead of throwing');
});

// Spec: MUS-SPEC-08-1368B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1368b)
test('#1368 the Issues search lists the other folders when one folder path is gone, and names the missing folder', async () => {
  const widgets = await repo('acme/widgets'), missing = await gone();
  mockGitHub(issue);
  const domain = domainWith({gone: missing, w: widgets});
  const result = await domain.handlers['github.issue.search']!({folderIds: ['gone', 'w'], state: 'open', involvement: 'all'}) as {rows: Array<{folderId: string; number: number}>; errors: Array<{folderId: string; message: string}>};
  assert.deepEqual(result.rows.map(row => [row.folderId, row.number]), [['w', 11]], 'the folder that still exists lists its issue');
  assert.deepEqual(result.errors.map(error => error.folderId), ['gone'], 'only the missing folder reports a problem');
  assert.match(result.errors[0]!.message, /no longer exists/);
  const labels = await Promise.resolve(domain.handlers['github.repo.labels']!({folderIds: ['gone', 'w']})).catch((cause: unknown) => cause);
  assert.ok(!(labels instanceof Error), `the label list for the filter bar still answers: ${labels instanceof Error ? labels.message : ''}`);
});
