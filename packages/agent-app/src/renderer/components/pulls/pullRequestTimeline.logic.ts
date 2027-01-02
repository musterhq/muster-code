/**
 * #1331 part 5: the pull request Timeline, pure so its order and grouping are unit-tested.
 * - One list of events: opened, each commit, comments, reviews, review threads (the first comment heads its replies), and
 *   the activity GitHub records (force-pushes, label, assignee and reviewer changes, state changes, renames, references).
 * - Newest first by default (the reader can flip it); times compare as instants, not text.
 * - Plain comments and reviews without a verdict that follow each other fold into one "n comments" group; a verdict,
 *   a thread, a commit or any other event breaks the group.
 * - A verdict given before the newest commit reads as outdated.
 * Every body is the host's text: the view renders it through the markdown renderer only (no HTML), never as instructions.
 *
 * Portions derived from T3 Code (buildPullRequestTimeline, groupPullRequestTimelineConversations, pullRequestReviewOutcome and
 * visibleBody of apps/web/src/components/pullRequest/pullRequestDetail.logic.ts, pullRequestReviewFreshness of
 * packages/client-runtime/src/pullRequestReviewers.ts and issueEventSentence of packages/client-runtime/src/issuePresentation.ts
 * at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import type {
  GitHubConversation, GitHubPullRequest, GitHubReviewThread, PullRequestActivityEvent, PullRequestActor,
} from '../../../shared/domains/github-protocol';

export type PullRequestReviewOutcome = 'approved' | 'changes-requested' | 'dismissed';
export type TimelineEventKind = 'opened' | 'commit' | 'comment' | 'review' | 'merged' | 'closed' | 'reopened' | 'activity';

export interface TimelineThread {
  id: string; path: string | null; line: number | null; isResolved: boolean; isOutdated: boolean;
  replies: ReadonlyArray<TimelineEvent>;
  source: GitHubReviewThread;
}
export interface TimelineEvent {
  id: string; at: string; kind: TimelineEventKind;
  actor: PullRequestActor | null;
  body: string | null; url: string | null; path: string | null;
  /** The review's verdict as the host spells it (APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED). */
  reviewState: string | null;
  commit?: NonNullable<PullRequestActivityEvent['commit']>;
  activity?: PullRequestActivityEvent;
  thread?: TimelineThread;
}
export type TimelineRow = {kind: 'event'; event: TimelineEvent} | {kind: 'comments'; events: ReadonlyArray<TimelineEvent>};

/** Host verdicts in one spelling; a plain comment review is no verdict. */
export function pullRequestReviewOutcome(reviewState: string | null | undefined): PullRequestReviewOutcome | null {
  switch (reviewState?.trim().toLowerCase().replaceAll('_', '-')) {
    case 'approved': return 'approved';
    case 'changes-requested': return 'changes-requested';
    case 'dismissed': return 'dismissed';
    default: return null;
  }
}

export const REVIEW_OUTCOME_LABEL: Record<PullRequestReviewOutcome, {label: string; staleLabel: string; stale: string}> = {
  approved: {label: 'Approved', staleLabel: 'Approved earlier changes', stale: 'Approved, before the latest commits'},
  'changes-requested': {label: 'Changes requested', staleLabel: 'Changes requested earlier changes', stale: 'Changes requested, before the latest commits'},
  dismissed: {label: 'Review dismissed', staleLabel: 'Review dismissed earlier changes', stale: 'Review dismissed, before the latest commits'},
};

const instant = (iso: string) => Date.parse(iso) || 0;

/** Drops surrounding blank lines but keeps leading spaces: four of them open an indented code block. */
export function trimCommentBody(body: string): string { return body.replace(/^\s*\n/u, '').trimEnd(); }
/** A body that is only HTML comments (bots' bookkeeping) or blank is no body. Decided by walking the text, not by
 *  stripping it: each `<!--` … `-->` span is skipped (an unterminated `<!--` hides the rest), and the body is visible when
 *  anything other than whitespace is left between spans. The body itself is returned unchanged apart from trimming. */
export function visibleBody(body: string): string | null {
  let at = 0;
  while (at < body.length) {
    const open = body.indexOf('<!--', at);
    if (/\S/u.test(open < 0 ? body.slice(at) : body.slice(at, open))) return trimCommentBody(body);
    if (open < 0) break;
    const close = body.indexOf('-->', open + 4);
    if (close < 0) break;
    at = close + 3;
  }
  return null;
}

const person = (login: string | null | undefined): PullRequestActor | null => login ? {login, avatarUrl: null} : null;

/** Every event of the pull request, newest first. */
export function buildPullRequestTimeline(input: {
  pr: Pick<GitHubPullRequest, 'author' | 'createdAt' | 'avatarUrl'>;
  conversation?: GitHubConversation;
  threads?: ReadonlyArray<GitHubReviewThread>;
  activity?: ReadonlyArray<PullRequestActivityEvent>;
}): TimelineEvent[] {
  const base = {body: null, url: null, path: null, reviewState: null};
  const events: TimelineEvent[] = [{...base, id: 'opened', at: input.pr.createdAt, kind: 'opened', actor: input.pr.author ? {login: input.pr.author, avatarUrl: input.pr.avatarUrl ?? null} : null}];
  for (const comment of input.conversation?.comments ?? []) {
    events.push({...base, id: `c${comment.id}`, at: comment.createdAt, kind: 'comment', actor: person(comment.author), body: visibleBody(comment.body), url: comment.url || null});
  }
  // A review with no words and no verdict only carries line comments; those show in their threads.
  for (const review of input.conversation?.reviews ?? []) {
    const body = visibleBody(review.body);
    if (body === null && pullRequestReviewOutcome(review.state) === null) continue;
    events.push({...base, id: `r${review.id}`, at: review.submittedAt ?? '', kind: 'review', actor: person(review.author), body, reviewState: review.state});
  }
  for (const thread of input.threads ?? []) {
    const ordered = [...thread.comments].sort((a, b) => instant(a.createdAt) - instant(b.createdAt));
    const [root, ...replies] = ordered;
    if (!root) continue;
    const event = (comment: typeof root): TimelineEvent => ({...base, id: `t${comment.id}`, at: comment.createdAt, kind: 'comment', actor: person(comment.author), body: visibleBody(comment.body), url: comment.url || null, path: thread.path || null});
    events.push({...event(root), thread: {id: thread.id, path: thread.path || null, line: thread.line, isResolved: thread.isResolved, isOutdated: thread.isOutdated, replies: replies.map(event), source: thread}});
  }
  for (const item of input.activity ?? []) {
    if (item.kind === 'commit' && item.commit) events.push({...base, id: `k${item.commit.oid}`, at: item.createdAt, kind: 'commit', actor: item.actor, commit: item.commit});
    else if (item.kind === 'merged' || item.kind === 'closed' || item.kind === 'reopened') events.push({...base, id: `a${item.id}`, at: item.createdAt, kind: item.kind, actor: item.actor, activity: item});
    else events.push({...base, id: `a${item.id}`, at: item.createdAt, kind: 'activity', actor: item.actor, activity: item});
  }
  // Stable for equal times: the order above (opened, comments, reviews, threads, activity) breaks ties.
  return events.map((event, index) => ({event, index, at: instant(event.at)})).sort((a, b) => b.at - a.at || b.index - a.index).map(entry => entry.event);
}

/** Consecutive plain comments and verdict-less reviews fold into one group; anything else stands alone. */
export function groupPullRequestTimelineConversations(events: ReadonlyArray<TimelineEvent>): TimelineRow[] {
  const rows: TimelineRow[] = [];
  let group: TimelineEvent[] | undefined;
  for (const event of events) {
    if ((event.kind === 'comment' || event.kind === 'review') && event.thread === undefined && pullRequestReviewOutcome(event.reviewState) === null) {
      if (!group) { group = []; rows.push({kind: 'comments', events: group}); }
      group.push(event);
    } else {
      group = undefined;
      rows.push({kind: 'event', event});
    }
  }
  return rows;
}

/** The newest commit's time, for telling a verdict given before the latest push. */
export function newestCommitTime(events: ReadonlyArray<TimelineEvent>): number {
  let newest = Number.NEGATIVE_INFINITY;
  for (const event of events) if (event.kind === 'commit') newest = Math.max(newest, instant(event.at));
  return newest;
}
export function reviewFreshness(event: Pick<TimelineEvent, 'at'>, newest: number): 'current' | 'outdated' {
  return instant(event.at) < newest ? 'outdated' : 'current';
}

const short = (sha: string | null | undefined) => sha ? sha.slice(0, 7) : '';

/** What an activity event says after the actor's name, in upstream's words. */
export function activitySentence(event: PullRequestActivityEvent): string {
  const detail = event.detail;
  switch (event.kind) {
    case 'labeled': return detail ? `added the ${detail} label` : 'added a label';
    case 'unlabeled': return detail ? `removed the ${detail} label` : 'removed a label';
    case 'assigned': return detail ? (detail.toLowerCase() === event.actor?.login.toLowerCase() ? 'self-assigned this' : `assigned ${detail}`) : 'assigned someone';
    case 'unassigned': return detail ? `unassigned ${detail}` : 'unassigned someone';
    case 'review-requested': return detail ? `requested a review from ${detail}` : 'requested a review';
    case 'review-request-removed': return detail ? `removed the review request for ${detail}` : 'removed a review request';
    case 'renamed': return detail ? `renamed this to “${detail}”` : 'renamed this';
    case 'referenced': return detail ? `referenced this from ${detail}` : 'referenced this';
    case 'force-pushed': return event.forcePush?.before && event.forcePush.after ? `force-pushed from ${short(event.forcePush.before)} to ${short(event.forcePush.after)}` : 'force-pushed the branch';
    case 'ready-for-review': return 'marked this ready for review';
    case 'converted-to-draft': return 'converted this to a draft';
    case 'closed': return 'closed this';
    case 'reopened': return 'reopened this';
    case 'merged': return 'merged this';
    case 'commit': return 'pushed a commit';
  }
}
