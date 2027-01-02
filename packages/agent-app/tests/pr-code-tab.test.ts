/** #1331 part 6: the pull request Code tab's runtime side, against a real runtime (fresh data directory) and a mocked GitHub
 *  transport: no network, no real repositories, synthetic data only. The scope picker's reads are GET-only and cached;
 *  Viewed marks and the pending review are kept in the runtime and survive a restart; a Viewed mark reads "changed" after a
 *  newer commit changes the file; every pending comment goes in one review on the head shown, and a moved head refuses it. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test, type TestContext} from 'node:test';
import {createAgentService} from '../src/runtime/service.ts';
import {setGitHubTransport, type GitHubRequest, type GitHubResponse} from '../src/runtime/github.ts';
import {buildReviewSubmission} from '../src/runtime/github-pr-code.ts';
import type {ProviderAdapter} from '../src/runtime/provider.ts';
import {
  canSubmitReview, countViewedFiles, isFileChangedSinceViewed, isFileViewed, lineDraftLabel, pendingReviewBlock, reviewSummaryPlaceholder, startOrExtendDraft,
  toFileViewedStates, viewedRange,
} from '../src/renderer/components/pulls/pullRequestCodeTab.logic.ts';

const provider: ProviderAdapter = {
  info: () => [{id: 'hybrow', name: 'Hybrow', available: true, identityMasked: 'Hidden', bindingId: 'gateway', models: [{id: 'claude/claude-fable-5', name: 'Fable'}]}],
  async run() { return {status: 'completed', finalMessage: 'done'}; }, async stop() { return true; }, dispose() {},
};
function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => execFile('git', args, {cwd, env: {...process.env, GIT_TERMINAL_PROMPT: '0'}}, (error, stdout, stderr) => error ? reject(new Error(`git ${args.join(' ')}: ${stderr}`)) : resolve(String(stdout))));
}
async function directory(t: TestContext, prefix: string) {
  const path = realpathSync(await mkdtemp(join(tmpdir(), prefix)));
  t.after(async () => { for (let attempt = 0; attempt < 5; attempt++) { try { await rm(path, {recursive: true, force: true}); return; } catch { await new Promise(resolve => setTimeout(resolve, 50)); } } });
  return path;
}
/** A data directory and a repository whose origin reads as github.com/acme/widgets; nothing is pushed or fetched. */
async function setup(t: TestContext) {
  const dataDir = await directory(t, 'muster-1342-data-'), repo = await directory(t, 'muster-1342-repo-');
  await git(repo, ['init', '-q', '-b', 'main']);
  await git(repo, ['remote', 'add', 'origin', 'https://github.com/acme/widgets.git']);
  t.after(() => setGitHubTransport());
  return {dataDir, repo};
}
function start(dataDir: string) { return createAgentService({dataDir, provider, onEvent() {}}); }
const ok = (body: unknown, status = 200): GitHubResponse => ({status, headers: {}, body});
const fail = (status: number, message: string): GitHubResponse => ({status, headers: {}, body: {message}});

/** A fake GitHub for PR #7. `head` and the files' blobs move when the test pushes. */
function fakeGitHub() {
  const state = {head: 'aaa1111', blob: 'blob-a1', author: 'octo', refuseReview: undefined as GitHubResponse | undefined};
  const calls: GitHubRequest[] = [];
  const pull = () => ({number: 7, node_id: 'PR_7', title: 'Add widget', body: 'Body', html_url: 'https://github.com/acme/widgets/pull/7', state: 'open', draft: false,
    user: {login: state.author}, head: {ref: 'feature/widget', sha: state.head, repo: {full_name: 'acme/widgets'}}, base: {ref: 'main', sha: 'base999'},
    mergeable: true, mergeable_state: 'clean', additions: 4, deletions: 1, changed_files: 2, commits: 2, requested_reviewers: [], created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z'});
  const commit = (sha: string, message: string) => ({sha, commit: {message, author: {name: 'Octo', date: '2027-01-01T00:00:00Z'}, committer: {date: '2027-01-01T00:00:00Z'}}, author: {login: 'octo'}});
  setGitHubTransport(async (_cwd, request) => {
    calls.push(request);
    const {method, path} = request;
    if (method === 'GET' && path === 'repos/acme/widgets/pulls/7') return ok(pull());
    if (method === 'GET' && path === 'repos/acme/widgets/pulls/7/files?per_page=100&page=1') return ok([
      {filename: 'src/widget.ts', status: 'modified', additions: 3, deletions: 1, sha: state.blob, patch: '@@ -1,2 +1,4 @@\n export const a = 1;\n-export const b = 2;\n+export const b = 3;\n+export const c = 4;\n+export const d = 5;'},
      {filename: 'README.md', status: 'modified', additions: 1, deletions: 0, sha: 'blob-readme', patch: '@@ -1 +1,2 @@\n # Widgets\n+More words.'},
    ]);
    if (method === 'GET' && path === 'repos/acme/widgets/pulls/7/commits?per_page=100&page=1') return ok([
      commit('aaa0000', 'Start the widget\n\nLonger body.'), commit('aaa1111', 'Finish the widget'), commit('bbb2222', 'A push after the one on screen'),
    ]);
    if (method === 'GET' && path === 'repos/acme/widgets/commits/aaa0000') return ok({sha: 'aaa0000', files: [{filename: 'src/widget.ts', status: 'added', additions: 2, deletions: 0, sha: 'blob-a0', patch: '@@ -0,0 +1,2 @@\n+export const a = 1;\n+export const b = 2;'}]});
    if (method === 'POST' && path === 'repos/acme/widgets/pulls/7/reviews') return state.refuseReview ?? ok({id: 99, state: 'COMMENTED'});
    return fail(404, 'Not Found');
  });
  return {state, calls};
}

// Spec: MUS-SPEC-08-1342A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342a)
test('#1331 the scope picker reads the commits up to the head shown and one commit’s files, GET-only and cached', async t => {
  const {dataDir, repo} = await setup(t);
  const service = start(dataDir); t.after(() => service.dispose());
  const folder = await service.invoke('folder.add', {path: repo});
  const {calls} = fakeGitHub();
  const commits = await service.invoke('github.pr.commits', {folderId: folder.id, number: 7, headSha: 'aaa1111'});
  assert.deepEqual(commits.items.map(item => [item.sha, item.subject, item.author]), [['aaa0000', 'Start the widget', 'octo'], ['aaa1111', 'Finish the widget', 'octo']],
    'the list stops at the head on screen; the later push is left out, and only the subject line is kept');
  assert.equal(commits.truncated, false);
  const one = await service.invoke('github.pr.commitFiles', {folderId: folder.id, number: 7, sha: 'aaa0000'});
  assert.deepEqual(one.items.map(file => [file.path, file.status, file.sha]), [['src/widget.ts', 'added', 'blob-a0']]);
  assert.match(one.items[0]!.patch ?? '', /\+export const b = 2;/);
  const all = await service.invoke('github.pr.files', {folderId: folder.id, number: 7, headSha: 'aaa1111'});
  assert.deepEqual(all.items.map(file => file.sha), ['blob-a1', 'blob-readme'], 'the whole change carries each file’s blob');
  const before = calls.length;
  await service.invoke('github.pr.commits', {folderId: folder.id, number: 7, headSha: 'aaa1111'});
  await service.invoke('github.pr.commitFiles', {folderId: folder.id, number: 7, sha: 'aaa0000'});
  assert.equal(calls.length, before, 'a second read within the cache window asks GitHub nothing');
  await service.invoke('github.pr.commitFiles', {folderId: folder.id, number: 7, sha: 'aaa0000', refresh: true});
  assert.equal(calls.length, before + 1, 'refresh reads again');
  assert.ok(calls.every(call => call.method === 'GET'), 'the scope picker never writes');
  await assert.rejects(service.invoke('github.pr.commitFiles', {folderId: folder.id, number: 7, sha: 'not a sha'}), /Choose a commit/);
});

// Spec: MUS-SPEC-08-1342B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342b)
test('#1331 Viewed marks are kept in the runtime across a restart and read as changed once a newer commit changes the file', async t => {
  const {dataDir, repo} = await setup(t);
  let service = start(dataDir);
  const folder = await service.invoke('folder.add', {path: repo});
  const {state, calls} = fakeGitHub();
  await service.invoke('github.pr.files', {folderId: folder.id, number: 7, headSha: 'aaa1111'});
  assert.deepEqual(await service.invoke('github.pr.viewed', {folderId: folder.id, number: 7, headSha: 'aaa1111'}), {headSha: 'aaa1111', files: []});
  const marked = await service.invoke('github.pr.setViewed', {folderId: folder.id, number: 7, headSha: 'aaa1111', files: [{path: 'src/widget.ts', viewed: true}, {path: 'README.md', viewed: true}]});
  assert.deepEqual(marked.files, [{path: 'README.md', state: 'viewed'}, {path: 'src/widget.ts', state: 'viewed'}]);
  await assert.rejects(service.invoke('github.pr.setViewed', {folderId: folder.id, number: 7, headSha: 'aaa1111', files: [{path: 'nope.ts', viewed: true}]}), /nope\.ts is not part of this change/);
  assert.ok(calls.every(call => call.method === 'GET'), 'Viewed marks never write to GitHub');
  await service.dispose();

  service = start(dataDir); t.after(() => service.dispose());
  assert.deepEqual((await service.invoke('github.pr.viewed', {folderId: folder.id, number: 7, headSha: 'aaa1111'})).files.map(file => file.state), ['viewed', 'viewed'], 'the marks survive a restart');
  // A newer commit changes src/widget.ts (a new blob) but not README.md.
  state.head = 'bbb2222'; state.blob = 'blob-b2';
  await service.invoke('github.pr.get', {folderId: folder.id, number: 7, refresh: true});
  await service.invoke('github.pr.files', {folderId: folder.id, number: 7, headSha: 'bbb2222'});
  assert.deepEqual((await service.invoke('github.pr.viewed', {folderId: folder.id, number: 7, headSha: 'bbb2222'})).files, [{path: 'README.md', state: 'viewed'}, {path: 'src/widget.ts', state: 'changed'}]);
  const again = await service.invoke('github.pr.setViewed', {folderId: folder.id, number: 7, headSha: 'bbb2222', files: [{path: 'src/widget.ts', viewed: true}, {path: 'README.md', viewed: false}]});
  assert.deepEqual(again.files, [{path: 'src/widget.ts', state: 'viewed'}], 'marking it again records the new blob; unmarking drops the mark');
});

// Spec: MUS-SPEC-08-1342C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342c)
test('#1331 pending line comments and ranges are kept in the runtime across a restart, on one head, until removed or discarded', async t => {
  const {dataDir, repo} = await setup(t);
  let service = start(dataDir);
  const folder = await service.invoke('folder.add', {path: repo});
  const {calls} = fakeGitHub();
  const at = {folderId: folder.id, number: 7};
  assert.deepEqual(await service.invoke('github.pr.pendingReview', at), {headSha: null, comments: []});
  await service.invoke('github.pr.pendingReview.add', {...at, headSha: 'aaa1111', path: 'src/widget.ts', line: 3, side: 'RIGHT', body: '  Why three?  '});
  const two = await service.invoke('github.pr.pendingReview.add', {...at, headSha: 'aaa1111', path: 'src/widget.ts', line: 4, side: 'RIGHT', startLine: 2, startSide: 'RIGHT', body: 'These lines read oddly.'});
  assert.equal(two.headSha, 'aaa1111');
  assert.deepEqual(two.comments.map(({id: _id, createdAt: _at, ...rest}) => rest), [
    {path: 'src/widget.ts', line: 3, side: 'RIGHT', body: 'Why three?'},
    {path: 'src/widget.ts', line: 4, side: 'RIGHT', startLine: 2, startSide: 'RIGHT', body: 'These lines read oddly.'},
  ]);
  await assert.rejects(service.invoke('github.pr.pendingReview.add', {...at, headSha: 'bbb2222', path: 'README.md', line: 1, side: 'RIGHT', body: 'x'}), /Your pending comments are on aaa1111/);
  await assert.rejects(service.invoke('github.pr.pendingReview.add', {...at, headSha: 'aaa1111', path: 'README.md', line: 4, startLine: 6, side: 'RIGHT', body: 'x'}), /A range starts before it ends/);
  await assert.rejects(service.invoke('github.pr.pendingReview.add', {...at, headSha: 'aaa1111', path: 'README.md', line: 1, side: 'RIGHT', body: '   '}), /Enter a comment/);
  await service.dispose();

  service = start(dataDir); t.after(() => service.dispose());
  const kept = await service.invoke('github.pr.pendingReview', at);
  assert.equal(kept.comments.length, 2, 'the pending review survives a restart (and so a reload of the window)');
  const left = await service.invoke('github.pr.pendingReview.remove', {...at, id: kept.comments[0]!.id});
  assert.deepEqual(left.comments.map(comment => comment.line), [4]);
  const moved = await service.invoke('github.pr.pendingReview.repin', {...at, headSha: 'bbb2222'});
  assert.equal(moved.headSha, 'bbb2222', 'moving the comments to newer commits re-pins them');
  assert.deepEqual(await service.invoke('github.pr.pendingReview.discard', at), {headSha: null, comments: []});
  assert.equal(calls.filter(call => call.method !== 'GET').length, 0, 'nothing reaches GitHub until the review is submitted');
});

// Spec: MUS-SPEC-08-1342D (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342d)
test('#1331 submitting sends every pending comment in one review on the head shown, then clears them and the cached reads', async t => {
  const {dataDir, repo} = await setup(t);
  const service = start(dataDir); t.after(() => service.dispose());
  const folder = await service.invoke('folder.add', {path: repo});
  const {state, calls} = fakeGitHub();
  const at = {folderId: folder.id, number: 7};
  await service.invoke('github.pr.pendingReview.add', {...at, headSha: 'aaa1111', path: 'src/widget.ts', line: 3, side: 'RIGHT', body: 'One.'});
  await service.invoke('github.pr.pendingReview.add', {...at, headSha: 'aaa1111', path: 'src/widget.ts', line: 3, side: 'RIGHT', body: 'Two on the same line.'});
  await service.invoke('github.pr.pendingReview.add', {...at, headSha: 'aaa1111', path: 'src/widget.ts', line: 4, side: 'RIGHT', startLine: 2, body: 'A range.'});
  await service.invoke('github.pr.pendingReview.add', {...at, headSha: 'aaa1111', path: 'src/widget.ts', line: 2, side: 'LEFT', body: 'A removed line.'});
  // GitHub refuses your own approval: the words are plain and nothing pending is lost.
  state.refuseReview = fail(422, 'Unprocessable Entity: Can not approve your own pull request');
  await assert.rejects(service.invoke('github.pr.pendingReview.submit', {...at, event: 'APPROVE', expectedHeadSha: 'aaa1111'}), /You can’t approve your own pull request\. Leave a comment instead\./);
  assert.equal((await service.invoke('github.pr.pendingReview', at)).comments.length, 4, 'a refused review keeps every pending comment');
  state.refuseReview = undefined;
  await service.invoke('github.pr.files', {...at, headSha: 'aaa1111'});
  assert.deepEqual(await service.invoke('github.pr.pendingReview.submit', {...at, event: 'REQUEST_CHANGES', body: 'Please fix these.', expectedHeadSha: 'aaa1111'}), {ok: true});
  const posts = calls.filter(call => call.method === 'POST');
  assert.equal(posts.length, 2, 'one refused review and one review: never a request per comment');
  assert.deepEqual(posts.at(-1), {method: 'POST', path: 'repos/acme/widgets/pulls/7/reviews', body: {commit_id: 'aaa1111', event: 'REQUEST_CHANGES', body: 'Please fix these.', comments: [
    {path: 'src/widget.ts', line: 3, side: 'RIGHT', body: 'One.\n\nTwo on the same line.'},
    {path: 'src/widget.ts', start_line: 2, start_side: 'RIGHT', line: 4, side: 'RIGHT', body: 'A range.'},
    {path: 'src/widget.ts', line: 2, side: 'LEFT', body: 'A removed line.'},
  ]}});
  assert.deepEqual(await service.invoke('github.pr.pendingReview', at), {headSha: null, comments: []}, 'the sent comments are cleared');
  const before = calls.length;
  await service.invoke('github.pr.files', {...at, headSha: 'aaa1111'});
  assert.ok(calls.length > before, 'the pull request’s cached reads are dropped after the review');
  assert.deepEqual(buildReviewSubmission({event: 'COMMENT', body: '', headSha: 'aaa1111', comments: [{path: 'a.ts', line: 5, side: 'RIGHT', startLine: 5, startSide: 'RIGHT', body: 'x'}]}),
    {commit_id: 'aaa1111', event: 'COMMENT', comments: [{path: 'a.ts', line: 5, side: 'RIGHT', body: 'x'}]}, 'a one-line range is sent as one line');
  await assert.rejects(service.invoke('github.pr.pendingReview.submit', {...at, event: 'COMMENT', expectedHeadSha: 'aaa1111'}), /Add a line comment or a summary first/);
});

// Spec: MUS-SPEC-08-1342E (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342e)
test('#1331 a review is refused with nothing sent when the head moved past the one shown or the comments are on an older head', async t => {
  const {dataDir, repo} = await setup(t);
  const service = start(dataDir); t.after(() => service.dispose());
  const folder = await service.invoke('folder.add', {path: repo});
  const {state, calls} = fakeGitHub();
  const at = {folderId: folder.id, number: 7};
  await service.invoke('github.pr.pendingReview.add', {...at, headSha: 'aaa1111', path: 'src/widget.ts', line: 3, side: 'RIGHT', body: 'One.'});
  state.head = 'bbb2222';
  await assert.rejects(service.invoke('github.pr.pendingReview.submit', {...at, event: 'COMMENT', expectedHeadSha: 'aaa1111'}),
    (error: Error) => /New commits were pushed to this pull request since you loaded it\. The head is now bbb2222, not aaa1111\. Load the new commits and review them first\./.test(error.message));
  await assert.rejects(service.invoke('github.pr.pendingReview.submit', {...at, event: 'COMMENT', expectedHeadSha: 'bbb2222'}), /These comments were written on aaa1111\. Move them to the commits on screen or discard them, then submit\./);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0, 'nothing was sent');
  assert.equal((await service.invoke('github.pr.pendingReview', at)).comments.length, 1, 'the comment is still pending');
  await service.invoke('github.pr.pendingReview.repin', {...at, headSha: 'bbb2222'});
  assert.deepEqual(await service.invoke('github.pr.pendingReview.submit', {...at, event: 'COMMENT', expectedHeadSha: 'bbb2222'}), {ok: true});
  assert.equal((calls.at(-1)!.body as {commit_id: string}).commit_id, 'bbb2222', 'once moved, the review is pinned to the new head');
});

// Spec: MUS-SPEC-08-1342F (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1342f)
test('#1331 the Code tab rules: the Viewed count and Shift ranges, line ranges, when a review may be sent and what blocks it', () => {
  const paths = ['a.ts', 'b.ts', 'c.ts', 'd.ts'];
  const states = toFileViewedStates([{path: 'a.ts', state: 'viewed'}, {path: 'c.ts', state: 'changed'}]);
  const overlay = new Map([['b.ts', true]]);
  assert.equal(countViewedFiles(paths, states, overlay), 2, 'a press counts before the runtime confirms it; a changed file does not');
  assert.equal(isFileViewed('c.ts', states, new Map()), false);
  assert.equal(isFileChangedSinceViewed('c.ts', states, new Map()), true);
  assert.equal(isFileChangedSinceViewed('c.ts', states, new Map([['c.ts', true]])), false, 'marking it again hides Changed at once');
  assert.deepEqual(viewedRange(paths, 'd.ts', 'b.ts'), ['b.ts', 'c.ts', 'd.ts'], 'Shift marks from the last press to this one, either way');
  assert.deepEqual(viewedRange(paths, null, 'c.ts'), ['c.ts']);
  assert.deepEqual(viewedRange(paths, 'gone.ts', 'c.ts'), ['c.ts']);
  const first = startOrExtendDraft(undefined, {path: 'a.ts', side: 'RIGHT', line: 8}, true);
  assert.deepEqual(first, {path: 'a.ts', side: 'RIGHT', line: 8});
  const range = startOrExtendDraft(first, {path: 'a.ts', side: 'RIGHT', line: 4}, true);
  assert.deepEqual(range, {path: 'a.ts', side: 'RIGHT', line: 8, startLine: 4}, 'a range always ends on its last line');
  assert.deepEqual(startOrExtendDraft(range, {path: 'a.ts', side: 'LEFT', line: 2}, true), {path: 'a.ts', side: 'LEFT', line: 2}, 'another side starts over');
  assert.deepEqual(startOrExtendDraft(range, {path: 'a.ts', side: 'RIGHT', line: 2}, false), {path: 'a.ts', side: 'RIGHT', line: 2}, 'a plain click starts over');
  assert.equal(lineDraftLabel(range), 'lines 4–8');
  assert.equal(lineDraftLabel({side: 'LEFT', line: 3}), 'removed line 3');
  assert.equal(canSubmitReview('COMMENT', '', 0), false);
  assert.equal(canSubmitReview('COMMENT', '', 2), true);
  assert.equal(canSubmitReview('REQUEST_CHANGES', '', 0), false);
  assert.equal(canSubmitReview('APPROVE', '', 0), true);
  assert.equal(reviewSummaryPlaceholder('COMMENT', 0), 'Summarize your review or add line comments');
  assert.equal(reviewSummaryPlaceholder('REQUEST_CHANGES', 1), 'Summarize your review (optional)');
  assert.deepEqual(pendingReviewBlock({shownHead: 'aaa1111', newHead: 'bbb2222', pendingHead: 'aaa1111'}), {kind: 'new-commits', reason: 'Load the new commits first', reviewedHead: 'aaa1111'});
  assert.deepEqual(pendingReviewBlock({shownHead: 'bbb2222', pendingHead: 'aaa1111'}), {kind: 'moved', reason: 'Move your comments to these commits first', writtenOn: 'aaa1111', shownHead: 'bbb2222'});
  assert.equal(pendingReviewBlock({shownHead: 'aaa1111', pendingHead: 'aaa1111'}), null);
  assert.equal(pendingReviewBlock({shownHead: 'aaa1111', pendingHead: null}), null);
});
