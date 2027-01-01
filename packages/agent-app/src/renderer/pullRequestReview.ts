/**
 * #1317: what the PR pane shows when GitHub's view moves under it. Pure, so the rules are unit-tested.
 * - A push by anyone else does not swap the pane: it keeps the head the user loaded and says new commits exist.
 * - The CI banner and the segment dot follow the newest check results, not the event that raised the banner.
 * - On your own PR GitHub only accepts a comment, so Approve and Request changes are not offered.
 */
import type {GitHubChecks, GitHubPullRequest, GitHubReviewEvent} from '../shared/domains/github-protocol';

type Summary = GitHubChecks['summary'];

/** The PR as the pane shows it: the latest state, but the reviewed head's commits while a newer head waits.
 *  `newHead` is the pushed head the user has not loaded yet. A merged or closed PR shows as it is now. */
export function pinReviewedHead(latest: GitHubPullRequest, reviewed: GitHubPullRequest | undefined): {shown: GitHubPullRequest; newHead?: string} {
  if (!reviewed || reviewed.number !== latest.number || latest.headSha === reviewed.headSha || latest.state !== 'open') return {shown: latest};
  return {
    shown: {...latest, headSha: reviewed.headSha, commits: reviewed.commits, additions: reviewed.additions, deletions: reviewed.deletions, changedFiles: reviewed.changedFiles},
    newHead: latest.headSha,
  };
}

/** The newest check results for a PR: the polled read, or a CI repair's own reading when it arrived later or the poll
 *  is still about a head the repair has pushed over (`replaced`). `at` is when each reached the window. */
export function latestChecks(polled: {summary: Summary; headSha?: string; at: number} | undefined, repair: {checks?: Summary; headSha?: string; replaced?: string[]; at: number} | undefined): {summary: Summary; fromRepair: boolean} | undefined {
  const pushedOver = !!polled?.headSha && polled.headSha !== repair?.headSha && !!repair?.replaced?.includes(polled.headSha);
  if (repair?.checks && (!polled || pushedOver || repair.at > polled.at)) return {summary: repair.checks, fromRepair: true};
  return polled ? {summary: polled.summary, fromRepair: false} : undefined;
}

/** The CI banner's title for the current results. */
export function ciBannerTitle(summary: Summary, ref: string): string {
  if (summary.failed) return `${summary.failed === 1 ? '1 check' : `${summary.failed} checks`} failing on ${ref}`;
  if (summary.pending) return `${summary.pending === 1 ? '1 check' : `${summary.pending} checks`} running on ${ref}`;
  if (summary.passed) return `All checks passing on ${ref}`;
  return `No checks failing on ${ref}`;
}

/** True when the signed-in account opened the PR: GitHub refuses its approval and its change requests. */
export function viewerIsAuthor(pr: Pick<GitHubPullRequest, 'author'>, viewerLogin: string | undefined): boolean {
  return !!viewerLogin && pr.author.toLowerCase() === viewerLogin.toLowerCase();
}

/** Review outcomes offered in the review box; the author of the PR can only comment. */
export function reviewEvents(own: boolean): ReadonlyArray<readonly [GitHubReviewEvent, string]> {
  return own ? [['COMMENT', 'Comment']] : [['COMMENT', 'Comment'], ['APPROVE', 'Approve'], ['REQUEST_CHANGES', 'Request changes']];
}
