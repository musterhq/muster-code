/**
 * #1331: one issue state vocabulary for the Issues screen (parts 3) and the Linked items rows (part 4). GitHub names a closed
 * issue's reason in capitals (GraphQL `NOT_PLANNED`) or lower case (REST `not_planned`); both read the same here.
 *
 * Portions derived from T3 Code (packages/source-control-github/src/server/gitHubIssueJson.ts at 62a7f1bc), Copyright (c)
 * 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import type {GitHubIssueSummary, IssueState} from './domains/github-protocol.ts';

export const OPEN: IssueState = {category: 'open', name: 'Open'};
export const COMPLETED: IssueState = {category: 'closed', name: 'Completed', closeReason: 'completed'};
export const NOT_PLANNED: IssueState = {category: 'closed', name: 'Not planned', closeReason: 'not-planned'};
export const DUPLICATE: IssueState = {category: 'closed', name: 'Duplicate', closeReason: 'duplicate'};
/** What an issue can be moved to on GitHub: open, or closed for one of the reasons GitHub records. */
export const ISSUE_STATES: IssueState[] = [OPEN, COMPLETED, NOT_PLANNED, DUPLICATE];

/** An open issue has no reason, or `REOPENED`; a closed one with no reason is plain "Closed". */
export function toIssueState(state: unknown, stateReason: unknown): IssueState {
  if (typeof state !== 'string' || state.trim().toUpperCase() !== 'CLOSED') return OPEN;
  const reason = typeof stateReason === 'string' ? stateReason.trim().toUpperCase() : '';
  if (reason === 'COMPLETED') return COMPLETED;
  if (reason === 'NOT_PLANNED') return NOT_PLANNED;
  return reason === 'DUPLICATE' ? DUPLICATE : {category: 'closed', name: 'Closed'};
}

/** The state of a Linked items summary (`github.issue.summary`), in the Issues screen's words. */
export const summaryIssueState = (issue: Pick<GitHubIssueSummary, 'state' | 'stateReason'>): IssueState => toIssueState(issue.state, issue.stateReason);
