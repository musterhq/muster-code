/**
 * Portions derived from T3 Code (packages/source-control-github/src/server/gitHubPullRequestJson.ts buildReviewSubmission,
 * apps/server/src/pullRequest/pullRequestViewedFiles.ts at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License.
 * See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331 part 6: the pull request Code tab's GitHub side.
 * - The commits of the pull request (scope picker) and the files one commit changed. GET only, cached like the other reads:
 *   commits per head for five minutes, a commit's files for ten (a commit never changes).
 * - Viewed marks: the runtime keeps them (pull-request-review-store.ts); a mark reads as `changed` when the file's
 *   revision at the head shown is not the one it was marked on.
 * - The pending review: every pending line comment goes in one `POST /pulls/{n}/reviews` on the head the comments were
 *   written on, through github.ts submitReview: its head pin refuses a moved head (409) and drops the cached reads.
 * GitHub's text is passed through as data; nothing here reads it as instructions.
 */
import {createHash} from 'node:crypto';
import {promises as fs} from 'node:fs';
import {GitHubError, getPullRequest, githubApi, listFiles, submitReview} from './github.ts';
import type {PullRequestReviewStore} from './pull-request-review-store.ts';
import type {
  GitHubDiffSide, GitHubFilesViewed, GitHubPendingComment, GitHubPendingReview, GitHubPullCommit, GitHubPullCommits, GitHubPullFile, GitHubPullFiles,
  GitHubReviewEvent,
} from '../shared/domains/github-protocol.ts';

const COMMITS_TTL = 5 * 60_000;
const COMMIT_FILES_TTL = 10 * 60_000;
/** GitHub lists at most 250 commits of a pull request. */
const COMMIT_PAGES = 3;
const SHA = /^[0-9a-f]{7,64}$/i;
const FILE_STATUSES = new Set(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged']);

const str = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const prNumber = (value: unknown): number => githubApi.prNumber(value);
function sha(value: unknown, what = 'a commit'): string {
  if (typeof value !== 'string' || !SHA.test(value)) throw new GitHubError('validation', `Choose ${what}.`);
  return value;
}

/** The repository a pull request's rows are kept under: `github.com/owner/name`, lower case. */
export async function pullRepositoryKey(root: string): Promise<{real: string; repo: string}> {
  const real = await fs.realpath(root);
  const s = await githubApi.slug(real);
  return {real, repo: `github.com/${s.owner}/${s.name}`.toLowerCase()};
}

export function toPullFile(row: Record<string, unknown>): GitHubPullFile {
  const status = str(row.status, 'modified');
  return {path: str(row.filename), ...(str(row.previous_filename) ? {previousPath: str(row.previous_filename)} : {}),
    status: (FILE_STATUSES.has(status) ? status : 'modified') as GitHubPullFile['status'], additions: num(row.additions), deletions: num(row.deletions),
    ...(typeof row.patch === 'string' ? {patch: row.patch} : {}), ...(str(row.sha) ? {sha: str(row.sha)} : {})};
}

/** The version of a file a Viewed mark records: its blob, or (without one) a digest of what the diff showed. */
export function fileRevision(file: GitHubPullFile): string {
  if (file.sha) return file.sha;
  return `diff:${createHash('sha256').update(`${file.status}\0${file.previousPath ?? ''}\0${file.patch ?? ''}`).digest('hex').slice(0, 32)}`;
}

/** The pull request's commits, oldest first, cut at `headSha` when the pane is still on an older head (#1317). */
export async function listPullCommits(root: string, number: unknown, headSha?: unknown, refresh = false): Promise<GitHubPullCommits> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const head = typeof headSha === 'string' && SHA.test(headSha) ? headSha : (await getPullRequest(real, n, refresh)).headSha;
  return githubApi.cached(real, `pr:${n}:commits:${head}`, COMMITS_TTL, refresh, async () => {
    const s = await githubApi.slug(real);
    const rows: Record<string, unknown>[] = [];
    let full = false;
    for (let page = 1; page <= COMMIT_PAGES; page++) {
      const body = await githubApi.request<Record<string, unknown>[]>(real, {method: 'GET', path: `${githubApi.repoPath(s)}/pulls/${n}/commits?per_page=100&page=${page}`});
      const list = Array.isArray(body) ? body : [];
      rows.push(...list);
      full = list.length === 100;
      if (!full) break;
    }
    const all: GitHubPullCommit[] = rows.map(row => {
      const commit = (row.commit ?? {}) as {message?: unknown; author?: {name?: unknown; date?: unknown}; committer?: {date?: unknown}};
      const author = str((row.author as {login?: unknown} | null)?.login) || str(commit.author?.name, 'unknown');
      return {sha: str(row.sha), subject: str(commit.message).split('\n')[0]!.trim() || 'Untitled commit', author, committedAt: str(commit.committer?.date) || str(commit.author?.date)};
    }).filter(commit => commit.sha);
    const at = all.findIndex(commit => commit.sha === head || commit.sha.startsWith(head));
    const items = at >= 0 ? all.slice(0, at + 1) : all;
    return {headSha: head, items, truncated: full && at < 0};
  });
}

/** The files one commit changed, with their diffs. GitHub sends up to 300 files in one read. */
export async function listCommitFiles(root: string, number: unknown, commitSha: unknown, refresh = false): Promise<GitHubPullFiles> {
  const real = await fs.realpath(root); const n = prNumber(number); const commit = sha(commitSha);
  return githubApi.cached(real, `pr:${n}:commit-files:${commit}`, COMMIT_FILES_TTL, refresh, async () => {
    const s = await githubApi.slug(real);
    const body = await githubApi.request<{files?: unknown; sha?: unknown}>(real, {method: 'GET', path: `${githubApi.repoPath(s)}/commits/${encodeURIComponent(commit)}`});
    const rows = Array.isArray(body?.files) ? body.files as Record<string, unknown>[] : [];
    return {headSha: str(body?.sha, commit), items: rows.map(toPullFile), truncated: rows.length >= 300};
  });
}

// ---------------------------------------------------------------------------
// Viewed marks

/** The marks that name a file of the change at `headSha`: `viewed` when its revision is the one marked, `changed` when a
 *  newer commit changed it since. When the files can't be read, the marks are reported as they are. */
export async function filesViewed(store: PullRequestReviewStore, root: string, number: unknown, headSha: unknown): Promise<GitHubFilesViewed> {
  const n = prNumber(number); const head = sha(headSha, 'the head commit');
  const {real, repo} = await pullRepositoryKey(root);
  const marks = store.viewed(repo, n);
  if (!marks.length) return {headSha: head, files: []};
  const files = await listFiles(real, n, false, head).catch(() => undefined);
  if (!files) return {headSha: head, files: marks.map(mark => ({path: mark.path, state: 'viewed' as const}))};
  const revisions = new Map(files.items.map(file => [file.path, fileRevision(file)]));
  return {headSha: head, files: marks.filter(mark => revisions.has(mark.path)).map(mark => ({path: mark.path, state: revisions.get(mark.path) === mark.revision ? 'viewed' as const : 'changed' as const}))};
}

/** Marks or clears files of the change at `headSha`, recording each file's revision there. */
export async function setFilesViewed(store: PullRequestReviewStore, root: string, number: unknown, headSha: unknown, input: unknown): Promise<GitHubFilesViewed> {
  const n = prNumber(number); const head = sha(headSha, 'the head commit');
  const presses = (Array.isArray(input) ? input : []).filter((file): file is {path: string; viewed: boolean} =>
    !!file && typeof file === 'object' && typeof (file as {path?: unknown}).path === 'string' && !!(file as {path: string}).path && (file as {path: string}).path.length <= 4096 && typeof (file as {viewed?: unknown}).viewed === 'boolean');
  if (!presses.length || presses.length > 500) throw new GitHubError('validation', 'Choose the files to mark.');
  const {real, repo} = await pullRepositoryKey(root);
  const files = await listFiles(real, n, false, head);
  const revisions = new Map(files.items.map(file => [file.path, fileRevision(file)]));
  const unknown = presses.find(press => press.viewed && !revisions.has(press.path));
  if (unknown) throw new GitHubError('validation', `${unknown.path} is not part of this change.`);
  store.setViewed(repo, n, head, presses.map(press => ({path: press.path, viewed: press.viewed, revision: revisions.get(press.path) ?? ''})));
  return filesViewed(store, real, n, head);
}

// ---------------------------------------------------------------------------
// The pending review

const MAX_BODY = 65_000;
function line(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 10_000_000) throw new GitHubError('validation', `Choose ${what}.`);
  return value;
}
const diffSide = (value: unknown): GitHubDiffSide => value === 'LEFT' ? 'LEFT' : 'RIGHT';

/** One comment from the Code tab, checked. A range's first line comes before its last on the same side. */
export function pendingCommentInput(input: Record<string, unknown>): Omit<GitHubPendingComment, 'id' | 'createdAt'> {
  const path = typeof input.path === 'string' ? input.path : '';
  if (!path || path.length > 4096) throw new GitHubError('validation', 'Choose a file to comment on.');
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (!body) throw new GitHubError('validation', 'Enter a comment.');
  if (body.length > MAX_BODY) throw new GitHubError('validation', 'The comment is too long.');
  const end = line(input.line, 'a line to comment on'), side = diffSide(input.side);
  if (input.startLine === undefined || input.startLine === null) return {path, line: end, side, body};
  const start = line(input.startLine, 'the first line of the range'), startSide = diffSide(input.startSide ?? side);
  if (startSide === side && start > end) throw new GitHubError('validation', 'A range starts before it ends.');
  return start === end && startSide === side ? {path, line: end, side, body} : {path, line: end, side, startLine: start, startSide, body};
}

const REVIEW_EVENTS = new Set<GitHubReviewEvent>(['APPROVE', 'REQUEST_CHANGES', 'COMMENT']);
/** The review body GitHub takes: comments sharing an anchor become one (GitHub answers 500 for two), a one-line range is
 *  sent as one line, and `commit_id` pins the review to the head the comments were written on. */
export function buildReviewSubmission(input: {event: GitHubReviewEvent; body: string; headSha: string; comments: ReadonlyArray<Omit<GitHubPendingComment, 'id' | 'createdAt'>>}) {
  const comments = new Map<string, {path: string; line: number; side: GitHubDiffSide; start_line?: number; start_side?: GitHubDiffSide; body: string}>();
  for (const comment of input.comments) {
    const ranged = comment.startLine !== undefined && (comment.startLine !== comment.line || (comment.startSide ?? comment.side) !== comment.side);
    const anchor = {path: comment.path, ...(ranged ? {start_line: comment.startLine!, start_side: comment.startSide ?? comment.side} : {}), line: comment.line, side: comment.side};
    const key = JSON.stringify(anchor);
    const previous = comments.get(key);
    comments.set(key, {...anchor, body: previous ? `${previous.body}\n\n${comment.body}` : comment.body});
  }
  return {commit_id: input.headSha, event: input.event, ...(input.body ? {body: input.body} : {}), comments: [...comments.values()]};
}

/** Sends the pending review. Refused, with nothing sent, when the head moved past `expectedHeadSha` or the pending comments
 *  were written on another head. The comments are cleared only once GitHub took the review. */
export async function submitPendingReview(store: PullRequestReviewStore, root: string, number: unknown, input: {event: unknown; body?: unknown; expectedHeadSha: unknown}): Promise<{ok: true}> {
  const n = prNumber(number); const expected = sha(input.expectedHeadSha, 'the head commit');
  if (!REVIEW_EVENTS.has(input.event as GitHubReviewEvent)) throw new GitHubError('validation', 'Choose Approve, Request changes or Comment.');
  const event = input.event as GitHubReviewEvent;
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (body.length > MAX_BODY) throw new GitHubError('validation', 'The review summary is too long.');
  const {real, repo} = await pullRepositoryKey(root);
  const pending = store.pending(repo, n);
  if (!pending.comments.length && event !== 'APPROVE' && !body) throw new GitHubError('validation', 'Add a line comment or a summary first.');
  if (pending.headSha && pending.headSha !== expected) throw new GitHubError('conflict', `These comments were written on ${pending.headSha.slice(0, 7)}. Move them to the commits on screen or discard them, then submit.`);
  // The head pin, the 409 refusal on a moved head and the dropped cache are submitReview's, shared with the review box.
  const {comments} = buildReviewSubmission({event, body, headSha: expected, comments: pending.comments});
  await submitReview(real, n, event, body, expected, comments);
  store.removePending(repo, n, pending.comments.map(comment => comment.id));
  return {ok: true};
}

export async function pendingReview(store: PullRequestReviewStore, root: string, number: unknown): Promise<GitHubPendingReview> {
  const n = prNumber(number); const {repo} = await pullRepositoryKey(root);
  return store.pending(repo, n);
}
export async function addPendingComment(store: PullRequestReviewStore, root: string, number: unknown, headSha: unknown, input: Record<string, unknown>): Promise<GitHubPendingReview> {
  const n = prNumber(number); const head = sha(headSha, 'the head commit'); const comment = pendingCommentInput(input);
  const {repo} = await pullRepositoryKey(root);
  return store.addPending(repo, n, head, comment);
}
export async function removePendingComment(store: PullRequestReviewStore, root: string, number: unknown, id: unknown): Promise<GitHubPendingReview> {
  const n = prNumber(number); if (typeof id !== 'string' || !id || id.length > 100) throw new GitHubError('validation', 'Choose a comment.');
  const {repo} = await pullRepositoryKey(root);
  return store.removePending(repo, n, [id]);
}
export async function discardPendingReview(store: PullRequestReviewStore, root: string, number: unknown): Promise<GitHubPendingReview> {
  const n = prNumber(number); const {repo} = await pullRepositoryKey(root);
  return store.discardPending(repo, n);
}
export async function repinPendingReview(store: PullRequestReviewStore, root: string, number: unknown, headSha: unknown): Promise<GitHubPendingReview> {
  const n = prNumber(number); const head = sha(headSha, 'the head commit');
  const {repo} = await pullRepositoryKey(root);
  return store.repinPending(repo, n, head);
}
