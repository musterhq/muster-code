/** GitHub domain contract: in-app pull requests (create, review, checks, merge). Every call runs through the
 *  runtime's GitHub layer, which authenticates with the user's `gh` CLI session; tokens never cross this seam. */

import type {ForgeKind} from '../forge.ts';

export type GitHubMergeMethod = 'merge' | 'squash' | 'rebase';
export type GitHubReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';

/** Repository facts the PR surfaces need. `mergeMethods` follows the repository's settings (all three when GitHub doesn't say). */
export interface GitHubRepo {nameWithOwner:string; url:string; defaultBranch:string; mergeMethods:GitHubMergeMethod[]; viewerCanPush:boolean;
  /** #1317: the signed-in GitHub login, when known; the PR pane offers only Comment on the viewer's own PR. */
  viewerLogin?:string;
  /** #329: which code host this repository is on; the surfaces label and gate features by it (absent reads as GitHub). */
  forge?:ForgeKind}

export interface GitHubPullRequest {
  number:number; nodeId:string; title:string; body:string; url:string;
  state:'open'|'closed'|'merged'; draft:boolean; author:string;
  headRef:string; headSha:string; baseRef:string;
  /** null while GitHub is still computing mergeability. */
  mergeable:boolean|null;
  /** GitHub's mergeable_state: clean, dirty (conflicts), blocked, behind, unstable, draft, unknown… */
  mergeableState:string;
  additions:number; deletions:number; changedFiles:number; commits:number;
  labels?:string[]; requestedReviewers:string[]; createdAt:string; updatedAt:string;
}

export interface GitHubCheck {
  id:string; name:string; kind:'check'|'status';
  status:'queued'|'in_progress'|'completed';
  /** success, failure, neutral, cancelled, skipped, timed_out, action_required, stale, error; null while running. */
  conclusion:string|null;
  startedAt?:string; completedAt?:string; durationMs?:number;
  /** Logs / details page. */
  url?:string;
}
export interface GitHubChecks {headSha:string; items:GitHubCheck[]; summary:{passed:number; failed:number; pending:number; skipped:number}}

export interface GitHubPullFile {
  path:string; previousPath?:string;
  status:'added'|'removed'|'modified'|'renamed'|'copied'|'changed'|'unchanged';
  additions:number; deletions:number;
  /** Unified hunks for this file; absent for binary or very large diffs. */
  patch?:string;
}
export interface GitHubPullFiles {headSha:string; items:GitHubPullFile[]; truncated:boolean}

export interface GitHubReviewComment {id:string; databaseId:number; author:string; body:string; createdAt:string; url:string}
/** A review thread anchored to a diff line. `side` LEFT is the base (removed) side, RIGHT the head side. */
export interface GitHubReviewThread {
  id:string; path:string; line:number|null; side:'LEFT'|'RIGHT';
  isResolved:boolean; isOutdated:boolean; viewerCanResolve:boolean; viewerCanUnresolve:boolean; viewerCanReply:boolean;
  comments:GitHubReviewComment[];
}
export interface GitHubIssueComment {id:number; author:string; body:string; createdAt:string; url:string}
export interface GitHubReview {id:number; author:string; state:string; body:string; submittedAt:string|null}
export interface GitHubConversation {comments:GitHubIssueComment[]; reviews:GitHubReview[]}

/** Everything the create form prefills. `available:false` carries a short human reason and still returns the compare URL fallback. */
export interface GitHubCreateDraft {
  available:boolean; reason?:string;
  head:string; base:string; bases:string[];
  title:string; body:string;
  /** The branch is unpublished or has local commits the remote lacks; creating pushes it first. */
  needsPush:boolean; pushRemote?:string;
  existing?:{number:number; url:string; title:string};
  compareUrl?:string;
}

/** #1331: what a Linked items row shows for an issue. `isPullRequest` when the number is a pull request. */
export interface GitHubIssueSummary {number:number; title:string; url:string; state:'open'|'closed'; stateReason?:'completed'|'not_planned'|'reopened'|'duplicate';
  author:string; comments:number; updatedAt:string; isPullRequest?:true}

export interface GitHubMergeResult {merged:boolean; sha:string; message:string}

export type PullLogItem = Pick<GitHubPullRequest, 'number'|'title'|'state'|'draft'|'author'|'headRef'|'headSha'|'baseRef'|'url'|'updatedAt'>;
export interface PullLogPage {repo:string; items:PullLogItem[]; more:boolean; openOnly?:boolean}

// ---------------------------------------------------------------------------
// #1331 Pull requests screen: one search across every folder's repository. The row shape is ported from an
// MIT-licensed upstream (see THIRD_PARTY_NOTICES.md).

export interface PullRequestActor {login:string; avatarUrl:string|null; name?:string|null}
export interface PullRequestLabel {name:string; color:string|null; description?:string|null}
export type PullRequestListState = 'open'|'closed'|'merged'|'all';
/** Who the list is about. `watching` is kept in the app: it lists the pull requests you follow with the bell. */
export type PullRequestInvolvement = 'all'|'reviewing'|'authored'|'watching';
export type PullRequestReviewDecision = 'approved'|'changes-requested'|'review-required';
export type PullRequestChecksState = 'passing'|'failing'|'pending';
export type PullRequestMergeability = 'mergeable'|'conflicting'|'unknown';
export interface PullRequestListFilters {
  draft?:'only'|'hide';
  review?:PullRequestReviewDecision|'none';
  checks?:'passing'|'failing';
  author?:string;
  labels?:string[];
}
/** One pull request in the list. The description is never sent. */
export interface PullRequestRow {
  /** The folder the row was read through: the detail pane and the checks open through it. */
  folderId:string;
  host:string; repository:string; number:number; title:string; url:string;
  state:'open'|'closed'|'merged'; isDraft:boolean;
  mergeability?:PullRequestMergeability;
  reviewDecision?:PullRequestReviewDecision;
  checksState?:PullRequestChecksState;
  createdAt:string; updatedAt:string;
  additions:number; deletions:number;
  author:PullRequestActor|null;
  labels:PullRequestLabel[];
  viewerReviewRequested:boolean;
  viewerDidAuthor:boolean;
  headBranch:string; baseBranch:string;
}
export interface PullRequestSearchInput {
  folderIds:string[];
  /** The person's search words. Qualifiers that would reach past these repositories are dropped. */
  q?:string;
  state:PullRequestListState;
  involvement:PullRequestInvolvement;
  filters?:PullRequestListFilters;
  /** Load more: the cursor each repository gave last time. Only the repositories named here are read. */
  cursors?:Record<string, string>;
  /** Rows per repository, 1 to 99. */
  first?:number;
  refresh?:boolean;
}
export interface PullRequestSearchError {folderId?:string; repository?:string; message:string}
export interface PullRequestSearchResult {
  rows:PullRequestRow[];
  /** Repository → the cursor of its next page, for each repository with more rows. */
  cursors:Record<string, string>;
  /** Repositories (or folders) that could not be read. The others still answer. */
  errors:PullRequestSearchError[];
  /** Repositories on a host that lists open requests only (GitLab, Bitbucket): no search, no closed or merged rows. */
  openOnly:string[];
  /** Host → the signed-in login, where the host said. */
  viewers:Record<string, string>;
}

export interface GitHubCommands {
  /** #1331: pull requests across the named folders, one GraphQL search per account with one alias per repository. */
  'github.pr.search': {input:PullRequestSearchInput; output:PullRequestSearchResult};
  /** #1331: the labels of the folders' repositories, for the list's Labels filter. */
  'github.repo.labels': {input:{folderIds:string[]; refresh?:boolean}; output:{labels:PullRequestLabel[]; error?:string}};
  /** #1331: people who can author pull requests in the folders' repositories, for the list's Author filter. */
  'github.repo.authors': {input:{folderIds:string[]; query?:string}; output:{authors:PullRequestActor[]; error?:string}};
  'github.pr.log': {input:{folderId:string; page:number; refresh?:boolean}; output:PullLogPage};
  /** `viewer`: also name the signed-in account (`viewerLogin`, #1317). */
  'github.repo': {input:{folderId:string; refresh?:boolean; viewer?:boolean}; output:GitHubRepo};
  'github.pr.draft': {input:{folderId:string; base?:string}; output:GitHubCreateDraft};
  'github.pr.create': {input:{folderId:string; base:string; title:string; body?:string; draft?:boolean; push?:boolean}; output:GitHubPullRequest};
  'github.pr.get': {input:{folderId:string; number:number; refresh?:boolean}; output:GitHubPullRequest};
  'github.pr.checks': {input:{folderId:string; number:number; refresh?:boolean}; output:GitHubChecks};
  /** `headSha`: the head the pane shows; its files are served from an earlier read when there is one (#1317). */
  'github.pr.files': {input:{folderId:string; number:number; refresh?:boolean; headSha?:string}; output:GitHubPullFiles};
  'github.pr.threads': {input:{folderId:string; number:number; refresh?:boolean}; output:{items:GitHubReviewThread[]}};
  'github.pr.conversation': {input:{folderId:string; number:number; refresh?:boolean}; output:GitHubConversation};
  'github.pr.comment': {input:{folderId:string; number:number; body:string}; output:GitHubIssueComment};
  'github.pr.reviewComment': {input:{folderId:string; number:number; path:string; line:number; side:'LEFT'|'RIGHT'; body:string}; output:{ok:true}};
  'github.pr.reply': {input:{folderId:string; number:number; threadId:string; body:string}; output:{ok:true}};
  'github.pr.resolve': {input:{folderId:string; number:number; threadId:string; resolved:boolean}; output:{ok:true}};
  'github.pr.ready': {input:{folderId:string; number:number}; output:GitHubPullRequest};
  'github.pr.requestReview': {input:{folderId:string; number:number; reviewers:string[]}; output:GitHubPullRequest};
  'github.pr.review': {input:{folderId:string; number:number; event:GitHubReviewEvent; body?:string}; output:{ok:true}};
  'github.pr.merge': {input:{folderId:string; number:number; method:GitHubMergeMethod; expectedHeadSha:string}; output:GitHubMergeResult};
  /** #1331: an issue's title and state for the chat's Linked items (GitHub only). */
  'github.issue.summary': {input:{folderId:string; number:number; refresh?:boolean}; output:GitHubIssueSummary};
}
export type GitHubEvent = never;
export const GITHUB_COMMANDS = {
  'github.pr.search': true, 'github.repo.labels': true, 'github.repo.authors': true,
  'github.pr.log': true, 'github.repo': true, 'github.pr.draft': true, 'github.pr.create': true, 'github.pr.get': true, 'github.pr.checks': true,
  'github.pr.files': true, 'github.pr.threads': true, 'github.pr.conversation': true, 'github.pr.comment': true,
  'github.pr.reviewComment': true, 'github.pr.reply': true, 'github.pr.resolve': true, 'github.pr.ready': true,
  'github.pr.requestReview': true, 'github.pr.review': true, 'github.pr.merge': true, 'github.issue.summary': true,
} as const satisfies Record<keyof GitHubCommands, true>;
