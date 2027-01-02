/**
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/pullRequestFilesViewed.logic.ts and the verdict rules of
 * PullRequestReviewForm.tsx at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the
 * full license text is in licenses/t3code-MIT.txt.
 *
 * #1331 part 6: the Code tab's pure rules, unit-tested: the Viewed count and Shift ranges, the line comment being written,
 * when a pending review may be sent, and what blocks it when the head moved.
 */
import type {GitHubDiffSide, GitHubFileViewedState, GitHubPendingComment, GitHubReviewEvent} from '../../../shared/domains/github-protocol';

export type FileViewedStates = ReadonlyMap<string, GitHubFileViewedState>;
/** Presses not yet confirmed by the runtime: path → the value pressed. */
export type FileViewedOverlay = ReadonlyMap<string, boolean>;

export function toFileViewedStates(files: ReadonlyArray<{path: string; state: GitHubFileViewedState}> | undefined): FileViewedStates {
  return new Map((files ?? []).map(file => [file.path, file.state]));
}
/** A press wins over what was read; a file that changed since it was marked is not viewed. */
export function isFileViewed(path: string, states: FileViewedStates, overlay: FileViewedOverlay): boolean {
  return overlay.get(path) ?? states.get(path) === 'viewed';
}
export function isFileChangedSinceViewed(path: string, states: FileViewedStates, overlay: FileViewedOverlay): boolean {
  return !overlay.has(path) && states.get(path) === 'changed';
}
export function countViewedFiles(paths: readonly string[], states: FileViewedStates, overlay: FileViewedOverlay): number {
  return paths.filter(path => isFileViewed(path, states, overlay)).length;
}
/** Shift-click marks every file from the last one pressed to this one, in list order. Without an anchor, just this one. */
export function viewedRange(paths: readonly string[], anchor: string | null, target: string): string[] {
  const to = paths.indexOf(target);
  const from = anchor === null ? -1 : paths.indexOf(anchor);
  if (to < 0) return [];
  if (from < 0) return [target];
  return paths.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/** The line comment being written: one line, or a range ending at `line` (Shift-click the "+" of a second line). */
export interface LineDraft {path: string; side: GitHubDiffSide; line: number; startLine?: number}
export function startOrExtendDraft(current: LineDraft | undefined, next: {path: string; side: GitHubDiffSide; line: number}, extend: boolean): LineDraft {
  if (!extend || !current || current.path !== next.path || current.side !== next.side) return next;
  const first = Math.min(current.startLine ?? current.line, current.line, next.line);
  const last = Math.max(current.startLine ?? current.line, current.line, next.line);
  return first === last ? {path: next.path, side: next.side, line: last} : {path: next.path, side: next.side, line: last, startLine: first};
}
export function lineDraftLabel(draft: Pick<LineDraft, 'side' | 'line' | 'startLine'>): string {
  const removed = draft.side === 'LEFT' ? 'removed ' : '';
  return draft.startLine !== undefined && draft.startLine !== draft.line ? `${removed}lines ${draft.startLine}–${draft.line}` : `${removed}line ${draft.line}`;
}
/** Pending comments shown under a diff row: those ending on it. */
export function pendingCommentsAt(comments: readonly GitHubPendingComment[], path: string, side: GitHubDiffSide, line: number): GitHubPendingComment[] {
  return comments.filter(comment => comment.path === path && comment.side === side && comment.line === line);
}

/** Comment needs a summary or a line comment; Approve needs neither; Request changes needs one of them. */
export function canSubmitReview(event: GitHubReviewEvent, summary: string, commentCount: number): boolean {
  return event === 'APPROVE' || summary.trim().length > 0 || commentCount > 0;
}
export function reviewSummaryPlaceholder(event: GitHubReviewEvent, commentCount: number): string {
  if (canSubmitReview(event, '', commentCount)) return 'Summarize your review (optional)';
  return 'Summarize your review or add line comments';
}

/**
 * #1317: a review is sent on the head the person saw. It waits while newer commits are waiting to be loaded, and pending
 * comments written on an older head must be moved to the commits on screen (or discarded) first.
 */
export type PendingReviewBlock =
  | {kind: 'new-commits'; reason: string; reviewedHead: string}
  | {kind: 'moved'; reason: string; writtenOn: string; shownHead: string};
export function pendingReviewBlock(input: {shownHead: string; newHead?: string | undefined; pendingHead: string | null}): PendingReviewBlock | null {
  if (input.newHead) return {kind: 'new-commits', reason: 'Load the new commits first', reviewedHead: input.shownHead};
  if (input.pendingHead && input.pendingHead !== input.shownHead) return {kind: 'moved', reason: 'Move your comments to these commits first', writtenOn: input.pendingHead, shownHead: input.shownHead};
  return null;
}
export const REVIEW_SENT_LABELS: Record<GitHubReviewEvent, string> = {COMMENT: 'Review submitted', APPROVE: 'Approved', REQUEST_CHANGES: 'Changes requested'};
