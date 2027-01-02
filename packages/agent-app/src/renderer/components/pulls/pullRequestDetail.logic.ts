/**
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/pullRequestDetail.logic.ts,
 * pullRequestPresentation.tsx and usePullRequestActions.ts at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License.
 * See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331: the pull request detail panel's pure rules: which one control the header leads with, why a merge is blocked,
 * the merge-method labels, the checks summary words and the per-action toast copy. Adapted to the PR shape the
 * runtime returns (github-protocol.ts); the order and the words follow the original.
 */
import type {GitHubCheck, GitHubChecks, GitHubMergeMethod, GitHubPullRequest} from '../../../shared/domains/github-protocol';
import type {ForgeTerms} from '../../../shared/forge';

export type PullRequestState = 'open' | 'closed' | 'merged';
export type PullRequestMergeability = 'mergeable' | 'conflicting' | 'unknown';
export type PullRequestChecksState = 'passing' | 'failing' | 'pending';
export type PullRequestCheckStatus = 'pending' | 'action-required' | 'success' | 'failure' | 'cancelled' | 'skipped' | 'neutral';
export type PullRequestAction =
  | 'merge' | 'ready' | 'draft' | 'close' | 'reopen' | 'update-branch' | 'enable-auto-merge' | 'disable-auto-merge' | 'delete-branch';

export const PULL_REQUEST_MERGE_METHOD_LABELS: Record<GitHubMergeMethod, string> = {
  merge: 'Merge',
  squash: 'Squash and merge',
  rebase: 'Rebase and merge',
};

/** The remembered method if the repository still allows it, else the repository's first. */
export function resolvePullRequestMergeMethod(
  allowed: ReadonlyArray<GitHubMergeMethod>,
  current: GitHubMergeMethod | null,
  projectDefault: GitHubMergeMethod | undefined,
  lastSelected: GitHubMergeMethod | null,
): GitHubMergeMethod {
  for (const method of [current, projectDefault, lastSelected]) {
    if (method && allowed.includes(method)) return method;
  }
  return allowed[0] ?? 'merge';
}

export type PullRequestPrimaryControl =
  | 'resolve'
  | 'ready'
  | 'merge'
  | 'enable-auto-merge'
  | 'auto-merge-armed'
  | 'merged'
  | 'closed'
  | null;

export function resolvePullRequestPrimaryControl(input: {
  readonly state: PullRequestState;
  readonly isDraft: boolean;
  readonly mergeability: PullRequestMergeability;
  readonly checksState: PullRequestChecksState | null;
  readonly autoMergeEnabled: boolean | undefined;
  readonly hasMergeMethod: boolean;
  readonly canMerge: boolean;
  readonly canMarkReady: boolean;
  readonly canEnableAutoMerge: boolean;
}): PullRequestPrimaryControl {
  if (input.state === 'merged') return 'merged';
  if (input.state === 'closed') return 'closed';
  if (input.mergeability === 'conflicting') return 'resolve';
  if (input.isDraft) return input.canMarkReady ? 'ready' : null;
  if (input.autoMergeEnabled) return 'auto-merge-armed';
  if (!input.hasMergeMethod) return null;
  if (
    input.autoMergeEnabled === false &&
    input.checksState !== null &&
    input.checksState !== 'passing' &&
    input.canEnableAutoMerge
  ) {
    return 'enable-auto-merge';
  }
  return input.canMerge ? 'merge' : null;
}

export function pullRequestActionMenuHasGroup(showsDraftToggle: boolean, showsAutoMerge: boolean, showsMergeMethods: boolean): boolean {
  return showsDraftToggle || showsAutoMerge || showsMergeMethods;
}

// ---------------------------------------------------------------------------
// The PR shape the runtime returns, read the way the rules above expect.

/** Conflicting when GitHub says it can't merge (or `dirty`); unknown while it is still computing. */
export function pullRequestMergeability(pr: Pick<GitHubPullRequest, 'mergeable' | 'mergeableState'>): PullRequestMergeability {
  if (pr.mergeable === false || pr.mergeableState === 'dirty') return 'conflicting';
  if (pr.mergeable === null) return 'unknown';
  return 'mergeable';
}

/** A check as the original statuses name it. */
export function pullRequestCheckStatus(check: Pick<GitHubCheck, 'status' | 'conclusion'>): PullRequestCheckStatus {
  if (check.status !== 'completed') return 'pending';
  switch (check.conclusion) {
    case 'success': return 'success';
    case 'action_required': return 'action-required';
    case 'cancelled': return 'cancelled';
    case 'skipped': return 'skipped';
    case 'neutral': case 'stale': return 'neutral';
    default: return 'failure';
  }
}

export function pullRequestChecksState(checks: ReadonlyArray<Pick<GitHubCheck, 'status' | 'conclusion'>>): PullRequestChecksState | null {
  if (checks.length === 0) return null;
  const statuses = new Set(checks.map(pullRequestCheckStatus));
  if (statuses.has('failure') || statuses.has('cancelled')) return 'failing';
  if (statuses.has('pending') || statuses.has('action-required')) return 'pending';
  return statuses.has('success') ? 'passing' : null;
}

/** The same state from a count summary (a CI repair's own reading carries only counts). */
export function checksStateFromSummary(summary: GitHubChecks['summary'] | undefined): PullRequestChecksState | null {
  if (!summary) return null;
  if (summary.failed) return 'failing';
  if (summary.pending) return 'pending';
  return summary.passed ? 'passing' : null;
}

export const CHECK_STATUS_LABELS: Record<PullRequestCheckStatus, string> = {
  pending: 'Running',
  'action-required': 'Awaiting action',
  success: 'Passed',
  failure: 'Failed',
  cancelled: 'Cancelled',
  skipped: 'Skipped',
  neutral: 'Neutral',
};

export const CHECKS_STATE_LABELS: Record<PullRequestChecksState, string> = {
  passing: 'All checks have passed',
  failing: 'Some checks were not successful',
  pending: 'Some checks haven\u2019t completed yet',
};

export function groupPullRequestChecks<T extends Pick<GitHubCheck, 'status' | 'conclusion'>>(checks: ReadonlyArray<T>) {
  const status = (check: T) => pullRequestCheckStatus(check);
  return {
    attention: checks.filter(check => ['failure', 'cancelled', 'action-required'].includes(status(check))),
    running: checks.filter(check => status(check) === 'pending'),
    completed: checks.filter(check => ['success', 'skipped', 'neutral'].includes(status(check))),
  };
}

/** "1 of 5 failing", "2 checks awaiting action", "All checks passed". */
export function summarizePullRequestChecks(checks: ReadonlyArray<Pick<GitHubCheck, 'status' | 'conclusion'>>): string {
  if (checks.length === 0) return 'No checks reported';
  const statuses = checks.map(pullRequestCheckStatus);
  const actionRequired = statuses.filter(status => status === 'action-required').length;
  const failed = statuses.filter(status => status === 'failure' || status === 'cancelled').length;
  const pending = statuses.filter(status => status === 'pending').length;
  const passed = statuses.filter(status => status === 'success').length;
  if (failed > 0) return `${failed} of ${checks.length} failing`;
  if (actionRequired > 0) return `${actionRequired} ${actionRequired === 1 ? 'check' : 'checks'} awaiting action`;
  if (pending > 0) return `${pending} of ${checks.length} running`;
  return passed === checks.length ? 'All checks passed' : `${passed} of ${checks.length} passing`;
}

/** The sentence a merge confirm carries while checks have not passed (kept from the earlier confirm sheet). */
export function checksCaution(summary: GitHubChecks['summary'] | undefined): string | null {
  const failing = summary?.failed ?? 0, running = summary?.pending ?? 0;
  if (failing) return `${failing} check${failing === 1 ? ' is' : 's are'} failing.`;
  if (running) return `${running} check${running === 1 ? ' is' : 's are'} still running.`;
  return null;
}

/** Why Merge (or Auto-merge) can't go ahead right now, in the order the header checks them; null when it can.
 *  A blocked control stays focusable with this as its tooltip, and never arms. */
export function resolveMergeBlockedReason(input: {
  readonly primaryAction: PullRequestPrimaryControl;
  readonly staleHead: boolean;
  readonly unresolvedThreadsBlockMerge: boolean;
}): string | null {
  if (input.primaryAction !== 'merge' && input.primaryAction !== 'enable-auto-merge') return null;
  // #1317: the reviewed head is pinned; a merge waits until the new commits are loaded.
  if (input.staleHead) return 'Load the new commits first';
  if (input.primaryAction === 'merge' && input.unresolvedThreadsBlockMerge) return 'Resolve all threads before merging';
  return null;
}

// ---------------------------------------------------------------------------
// Toast copy per action.

export function actionSuccessLabels(terms: Pick<ForgeTerms, 'Noun' | 'noun'>): Record<PullRequestAction, string> {
  return {
    merge: 'Merge requested',
    ready: 'Marked ready for review',
    draft: 'Converted to draft',
    close: `${terms.Noun} closed`,
    reopen: `${terms.Noun} reopened`,
    'update-branch': 'Branch updated with the base branch',
    'enable-auto-merge': 'Auto-merge enabled',
    'disable-auto-merge': 'Auto-merge disabled',
    'delete-branch': 'Branch deleted',
  };
}

export function actionFailureLabels(terms: Pick<ForgeTerms, 'noun'>): Record<PullRequestAction, string> {
  return {
    merge: `Could not merge this ${terms.noun}`,
    ready: 'Could not mark this ready for review',
    draft: 'Could not convert this to a draft',
    close: `Could not close this ${terms.noun}`,
    reopen: `Could not reopen this ${terms.noun}`,
    'update-branch': 'Could not update this branch',
    'enable-auto-merge': 'Could not enable auto-merge',
    'disable-auto-merge': 'Could not disable auto-merge',
    'delete-branch': 'Could not delete this branch',
  };
}

export const ACTION_FAILURE_HINTS: Record<PullRequestAction, string> = {
  merge: 'The host refused the merge. Check that you have write access, that the checks it requires have passed, and that the branch is not conflicting.',
  ready: 'The host refused it. Check that you have write access to this repository.',
  draft: 'The host refused it. Check that you have write access to this repository.',
  close: 'The host refused it. Check that you have write access, or that you opened it.',
  reopen: 'The host refused it. Check that you have write access, and that the branch still exists.',
  'update-branch': 'The host refused it. Check that you have write access, and that the base branch has not diverged in a way the host cannot merge.',
  'enable-auto-merge': 'The host refused it. Check that auto-merge is enabled for this repository and that you have write access.',
  'disable-auto-merge': 'The host refused it. Check that you have write access to this repository.',
  'delete-branch': 'The host refused it. Check that you have write access, and that the branch still exists.',
};

const FAILURE_DETAIL_MAX_LENGTH = 600;
/** The host's own reason when it gave one (command prefixes already peeled), else the hint; long reasons are cut. */
export function readableFailure(detail: string, hint: string): string {
  const text = detail.trim();
  if (text.length === 0) return hint;
  if (text.length <= FAILURE_DETAIL_MAX_LENGTH) return text;
  let end = FAILURE_DETAIL_MAX_LENGTH - 1;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end).trimEnd()}\u2026`;
}

/** The command that checks this pull request out from a terminal. */
export function pullRequestCheckoutCommand(kind: ForgeTerms['kind'], number: number): string | null {
  if (kind === 'github') return `gh pr checkout ${number}`;
  if (kind === 'gitlab') return `glab mr checkout ${number}`;
  return null;
}

/** The same words from counts alone (a CI repair's own reading, newer than the polled list). */
export function summarizeCheckCounts(summary: GitHubChecks['summary']): string {
  const total = summary.passed + summary.failed + summary.pending + summary.skipped;
  if (total === 0) return 'No checks reported';
  if (summary.failed > 0) return `${summary.failed} of ${total} failing`;
  if (summary.pending > 0) return `${summary.pending} of ${total} running`;
  return summary.passed === total ? 'All checks passed' : `${summary.passed} of ${total} passing`;
}
