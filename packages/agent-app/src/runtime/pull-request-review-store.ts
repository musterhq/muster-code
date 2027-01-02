/**
 * Portions derived from T3 Code (apps/server/src/persistence/PullRequestFilesViewed.ts and
 * apps/web/src/components/pullRequest/pullRequestReviewStore.ts at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License.
 * See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331 part 6: what the Code tab keeps for a pull request, in the runtime's SQLite database so it survives a reload of the
 * window and a restart. Rows are keyed by repository (`github.com/owner/name`, lower case) and number.
 * - Viewed marks: a path and the file's revision (its blob at the head it was marked on). A newer commit that changes the
 *   file gives it another revision, so the mark reads as "changed" until it is marked again.
 * - The pending review: line comments written on one head, sent together in one review.
 */
import type {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import type {GitHubDiffSide, GitHubPendingComment, GitHubPendingReview} from '../shared/domains/github-protocol.ts';

export const PULL_REQUEST_REVIEW_SQL = `CREATE TABLE IF NOT EXISTS pr_files_viewed (
  repo TEXT NOT NULL, number INTEGER NOT NULL, path TEXT NOT NULL, revision TEXT NOT NULL, head_sha TEXT NOT NULL, viewed_at TEXT NOT NULL,
  PRIMARY KEY (repo, number, path));
CREATE TABLE IF NOT EXISTS pr_pending_comments (
  id TEXT PRIMARY KEY, repo TEXT NOT NULL, number INTEGER NOT NULL, head_sha TEXT NOT NULL, path TEXT NOT NULL, line INTEGER NOT NULL, side TEXT NOT NULL,
  start_line INTEGER, start_side TEXT, body TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS pr_pending_comments_pull ON pr_pending_comments (repo, number);`;

/** Bounds against runaway callers: far past any real review. */
export const MAX_PENDING_COMMENTS = 100;
const MAX_VIEWED_ROWS = 3000;

export interface ViewedMark {path: string; revision: string; headSha: string}
interface CommentRow {id: string; head_sha: string; path: string; line: number; side: string; start_line: number | null; start_side: string | null; body: string; created_at: string}

const side = (value: string | null): GitHubDiffSide => value === 'LEFT' ? 'LEFT' : 'RIGHT';
const toComment = (row: CommentRow): GitHubPendingComment => ({
  id: row.id, path: row.path, line: row.line, side: side(row.side),
  ...(row.start_line != null ? {startLine: row.start_line, startSide: side(row.start_side)} : {}),
  body: row.body, createdAt: row.created_at,
});

export class PullRequestReviewStore {
  private ready = false;
  constructor(private readonly handle: () => DatabaseSync) {}
  private db(): DatabaseSync { const db = this.handle(); if (!this.ready) { db.exec(PULL_REQUEST_REVIEW_SQL); this.ready = true; } return db; }

  viewed(repo: string, number: number): ViewedMark[] {
    return (this.db().prepare('SELECT path, revision, head_sha FROM pr_files_viewed WHERE repo = ? AND number = ? ORDER BY path LIMIT ?').all(repo, number, MAX_VIEWED_ROWS) as unknown as {path: string; revision: string; head_sha: string}[])
      .map(row => ({path: row.path, revision: row.revision, headSha: row.head_sha}));
  }
  /** Marks or clears files in one transaction. A mark records the revision the reader was shown. */
  setViewed(repo: string, number: number, headSha: string, files: ReadonlyArray<{path: string; viewed: boolean; revision: string}>, at = new Date().toISOString()): void {
    const db = this.db();
    const mark = db.prepare('INSERT INTO pr_files_viewed (repo, number, path, revision, head_sha, viewed_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (repo, number, path) DO UPDATE SET revision = excluded.revision, head_sha = excluded.head_sha, viewed_at = excluded.viewed_at');
    const clear = db.prepare('DELETE FROM pr_files_viewed WHERE repo = ? AND number = ? AND path = ?');
    db.exec('BEGIN');
    try {
      for (const file of files) { if (file.viewed) mark.run(repo, number, file.path, file.revision, headSha, at); else clear.run(repo, number, file.path); }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  pending(repo: string, number: number): GitHubPendingReview {
    const rows = this.db().prepare('SELECT * FROM pr_pending_comments WHERE repo = ? AND number = ? ORDER BY created_at, rowid').all(repo, number) as unknown as CommentRow[];
    return {headSha: rows[0]?.head_sha ?? null, comments: rows.map(toComment)};
  }
  /** Adds one comment written on `headSha`. Every pending comment of a pull request is on the same head. */
  addPending(repo: string, number: number, headSha: string, comment: Omit<GitHubPendingComment, 'id' | 'createdAt'>, at = new Date().toISOString()): GitHubPendingReview {
    const current = this.pending(repo, number);
    if (current.headSha && current.headSha !== headSha) throw new Error(`Your pending comments are on ${current.headSha.slice(0, 7)}. Move them to these commits or discard them first.`);
    if (current.comments.length >= MAX_PENDING_COMMENTS) throw new Error(`A review holds at most ${MAX_PENDING_COMMENTS} pending comments. Submit these first.`);
    this.db().prepare('INSERT INTO pr_pending_comments (id, repo, number, head_sha, path, line, side, start_line, start_side, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), repo, number, headSha, comment.path, comment.line, comment.side, comment.startLine ?? null, comment.startLine != null ? comment.startSide ?? comment.side : null, comment.body, at);
    return this.pending(repo, number);
  }
  removePending(repo: string, number: number, ids: readonly string[]): GitHubPendingReview {
    const remove = this.db().prepare('DELETE FROM pr_pending_comments WHERE repo = ? AND number = ? AND id = ?');
    for (const id of ids) remove.run(repo, number, id);
    return this.pending(repo, number);
  }
  discardPending(repo: string, number: number): GitHubPendingReview {
    this.db().prepare('DELETE FROM pr_pending_comments WHERE repo = ? AND number = ?').run(repo, number);
    return this.pending(repo, number);
  }
  repinPending(repo: string, number: number, headSha: string): GitHubPendingReview {
    this.db().prepare('UPDATE pr_pending_comments SET head_sha = ? WHERE repo = ? AND number = ?').run(headSha, repo, number);
    return this.pending(repo, number);
  }
}
