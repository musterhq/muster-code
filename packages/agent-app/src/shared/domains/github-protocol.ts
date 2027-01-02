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
  forge?:ForgeKind;
  /** What the signed-in account may do here (from the repository's `permissions`); absent when the host does not say. */
  viewerPermissions?:GitHubViewerPermissions;
  /** The repository lets a pull request merge itself once its requirements pass. */
  allowAutoMerge?:boolean}

/** #1331: what the viewer may do on a repository. `merge` and `write` need push access, `triage` labels and reviewers. */
export interface GitHubViewerPermissions {merge:boolean; triage:boolean; write:boolean}
/** #1331: what the host and repository allow on a pull request, whoever the viewer is. */
export interface GitHubPullCapabilities {mergeMethods:GitHubMergeMethod[]; autoMerge:boolean; updateBranch:boolean; deleteBranch:boolean}
export type GitHubUpdateMethod = 'merge' | 'rebase';
/** #1331: branch rules that can block a merge. `unresolvedThreadsBlockMerge`: the base branch requires every conversation
 *  resolved and some are not. */
export interface GitHubMergeRules {requiresConversationResolution:boolean; unresolvedThreads:number; unresolvedThreadsBlockMerge:boolean}
/** #1331: where a pull request was checked out. `worktree` adds a folder; `local` switched the folder's own branch. */
export interface GitHubCheckoutResult {mode:'worktree'|'local'; branch:string; folderId:string; path:string}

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
  /** #1331: teams asked to review, as `org/team-slug`; absent when the host does not say. */
  requestedTeams?:string[];
  /** The author's avatar, when the host sends one. */
  avatarUrl?:string;
  /** `owner/name` of the repository holding the head branch (a fork for a fork's PR); null when that fork was deleted. */
  headRepo?:string|null;
  baseSha?:string;
  /** Auto-merge as the host reports it: null when off, the method when armed; absent when the host does not say. */
  autoMerge?:{method:GitHubMergeMethod}|null;
  // #1331: the detail panel's read (`github.pr.get` with `detail`) adds these.
  /** Commits on the base branch the head does not have yet; null when unknown. */
  behindBy?:number|null;
  viewerPermissions?:GitHubViewerPermissions;
  capabilities?:GitHubPullCapabilities;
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
  /** #1331: the file's blob at this head, as GitHub reports it; a Viewed mark resets when it changes. */
  sha?:string;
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
/** The few issue facts a Linked items row shows (#1333). `src/shared/issue-state.ts` reads its state in the Issues screen's
 *  words (`IssueState`, below); the screen's own row and detail carry more. */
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

// ---------------------------------------------------------------------------
// #1331 Issues screen: one search across every folder's repository, and one issue read in full. The row, state, event
// and detail shapes are ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md).

export type IssueListState = 'open'|'closed'|'all';
/** Who the list is about: everyone, or the signed-in account as assignee, author or mention. */
export type IssueInvolvement = 'all'|'assigned'|'authored'|'mentioned';
export type IssueListSort = 'updated'|'created';
export type IssueCloseReason = 'completed'|'not-planned'|'duplicate';
/** A state the host names: open, or closed for a reason ("Completed", "Not planned", "Duplicate"; plain "Closed" when none). */
export interface IssueState {category:'open'|'closed'; name:string; closeReason?:IssueCloseReason}
/** What an issue can be moved to: `open` reopens, the others close it for that reason. */
export type IssueStateTarget = 'open'|IssueCloseReason;
export interface IssueRow {
  /** The folder the row was read through: the detail opens through it. */
  folderId:string;
  host:string; repository:string; number:number; title:string; url:string;
  state:IssueState;
  createdAt:string; updatedAt:string; closedAt:string|null;
  author:PullRequestActor|null;
  assignees:PullRequestActor[];
  labels:PullRequestLabel[];
  commentCount:number;
}
export interface IssueSearchInput {
  folderIds:string[];
  /** The person's search words. Qualifiers that would reach past these repositories are dropped. */
  q?:string;
  state:IssueListState;
  involvement:IssueInvolvement;
  sort?:IssueListSort;
  labels?:string[];
  assignee?:string;
  /** Load more: the cursor each repository gave last time. Only the repositories named here are read. */
  cursors?:Record<string, string>;
  /** Rows per repository, 1 to 99. */
  first?:number;
  refresh?:boolean;
}
export interface IssueSearchError {folderId?:string; repository?:string; message:string}
/** One tracker the folders' repositories live on, whether or not it answered. */
export interface IssueTracker {
  tracker:'github'|'gitlab'|'bitbucket';
  host:string;
  /** Folders whose repository is on this tracker. */
  folderIds:string[];
  /** False when the tracker cannot be read from here; `detail` says why, naming the host. */
  configured:boolean;
  detail?:string;
}
export interface IssueSearchResult {
  rows:IssueRow[];
  cursors:Record<string, string>;
  errors:IssueSearchError[];
  trackers:IssueTracker[];
  /** Host → the signed-in login, where the host said. */
  viewers:Record<string, string>;
}
export interface IssueReaction {content:string; count:number; viewerHasReacted:boolean}
export interface IssueComment {id:string; author:PullRequestActor|null; body:string; createdAt:string; url:string|null; reactions:IssueReaction[]}
export type IssueEventKind = 'closed'|'reopened'|'labeled'|'unlabeled'|'assigned'|'unassigned'|'renamed'|'referenced';
export interface IssueEvent {
  id:string; kind:IssueEventKind; actor:PullRequestActor|null; createdAt:string;
  /** The label, person, new title, close reason or `owner/repo#n` the event names; null when it names none. */
  detail:string|null;
  reference?:{repository:string; number:number; kind:'pull-request'|'issue'; url:string};
}
export interface IssueLinkedPullRequest {repository:string; number:number; title:string; url:string; state:'open'|'closed'|'merged'; isDraft:boolean; closesIssue:boolean}
export interface IssueDetail {
  folderId:string; host:string; repository:string; number:number; title:string; url:string; body:string;
  state:IssueState;
  author:PullRequestActor|null;
  createdAt:string; updatedAt:string; closedAt:string|null;
  labels:PullRequestLabel[];
  assignees:PullRequestActor[];
  reactions:IssueReaction[];
  commentCount:number;
  /** The newest comments, oldest first. */
  comments:IssueComment[];
  /** Older comments exist before this cursor. */
  commentsCursor:string|null;
  events:IssueEvent[];
  linkedPullRequests:IssueLinkedPullRequest[];
  /** What the signed-in account may do here. */
  permissions:{comment:boolean; edit:boolean; setState:boolean; labels:boolean; assignees:boolean};
  viewer:string|null;
  /** Every state the issue can be in; the menu offers the others. */
  states:IssueState[];
}
export interface IssueCandidates {labels:PullRequestLabel[]; assignees:PullRequestActor[]; truncated:boolean}
// #1331 part 6: the Code tab. Its scope picker (all changes or one commit), Viewed marks kept in the runtime, and line
// comments batched into one pending review, also kept in the runtime so they survive a reload.
export interface GitHubPullCommit {sha:string; subject:string; author:string; committedAt:string}
/** The commits of the pull request up to the head shown, oldest first. `truncated`: GitHub lists at most 250. */
export interface GitHubPullCommits {headSha:string; items:GitHubPullCommit[]; truncated:boolean}
/** `changed`: the file was marked viewed, then a newer commit changed it. */
export type GitHubFileViewedState = 'viewed'|'changed';
export interface GitHubFilesViewed {headSha:string; files:{path:string; state:GitHubFileViewedState}[]}
export type GitHubDiffSide = 'LEFT'|'RIGHT';
/** One pending line comment. `startLine` makes it a range that ends at `line`. */
export interface GitHubPendingComment {id:string; path:string; line:number; side:GitHubDiffSide; startLine?:number; startSide?:GitHubDiffSide; body:string; createdAt:string}
/** The pending review of one pull request: the head its comments were written on, and the comments. */
export interface GitHubPendingReview {headSha:string|null; comments:GitHubPendingComment[]}

// ---------------------------------------------------------------------------
// #1331 part 5: the pull request Timeline's activity, and the reviewer and label pickers. Shapes ported from an
// MIT-licensed upstream (see THIRD_PARTY_NOTICES.md). Every text field is the host's and is shown as text, never run.

export type PullRequestActivityKind = 'commit'|'force-pushed'|'labeled'|'unlabeled'|'assigned'|'unassigned'|'review-requested'|'review-request-removed'
  |'closed'|'reopened'|'merged'|'renamed'|'referenced'|'ready-for-review'|'converted-to-draft';
export interface PullRequestActivityEvent {
  id:string; kind:PullRequestActivityKind; actor:PullRequestActor|null; createdAt:string;
  /** The label, person or `org/team`, new title or `owner/repo#n` the event names; null when it names none. */
  detail:string|null;
  commit?:{oid:string; headline:string; authors:PullRequestActor[]; additions:number|null; deletions:number|null};
  forcePush?:{before:string|null; after:string|null};
  reference?:{repository:string; number:number; kind:'pull-request'|'issue'; url:string};
}
/** The newest hundred events; `truncated` when older ones were left out. */
export interface PullRequestActivity {events:PullRequestActivityEvent[]; truncated:boolean}
/** Someone who can be asked for a review: a person (`login`) or a team (`org/slug`). */
export interface PullRequestReviewerCandidate {kind:'user'|'team'; login:string; name?:string|null; avatarUrl:string|null}
export interface PullRequestCandidates {labels:PullRequestLabel[]; reviewers:PullRequestReviewerCandidate[]; truncated:boolean}

export interface GitHubCommands {
  /** #1331: issues across the named folders, one GraphQL search per account with one alias per repository. */
  'github.issue.search': {input:IssueSearchInput; output:IssueSearchResult};
  /** #1331: one issue with its description, labels, assignees, linked pull requests, comments and events. Read only. */
  'github.issue.get': {input:{folderId:string; number:number; refresh?:boolean}; output:IssueDetail};
  /** #1331: the hundred comments before `before`, oldest first. */
  'github.issue.comments': {input:{folderId:string; number:number; before:string}; output:{comments:IssueComment[]; cursor:string|null}};
  /** #1331: the labels and people an issue in the folder's repository can be given. */
  'github.issue.candidates': {input:{folderId:string; refresh?:boolean}; output:IssueCandidates};
  'github.issue.comment': {input:{folderId:string; number:number; body:string}; output:IssueComment};
  'github.issue.setState': {input:{folderId:string; number:number; state:IssueStateTarget}; output:{state:IssueState}};
  'github.issue.update': {input:{folderId:string; number:number; title?:string; body?:string}; output:{title:string; body:string}};
  'github.issue.labels': {input:{folderId:string; number:number; labels:string[]}; output:{labels:PullRequestLabel[]}};
  'github.issue.assignees': {input:{folderId:string; number:number; assignees:string[]}; output:{assignees:PullRequestActor[]}};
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
  /** `detail`: also read how far behind the base the head is, the viewer's permissions and the repository's merge capabilities (#1331). */
  'github.pr.get': {input:{folderId:string; number:number; refresh?:boolean; detail?:boolean}; output:GitHubPullRequest};
  /** `headSha`: the checks of the head the pane shows while a newer push waits (#1331); absent reads the latest head. */
  'github.pr.checks': {input:{folderId:string; number:number; refresh?:boolean; headSha?:string}; output:GitHubChecks};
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
  /** `expectedHeadSha`: the head the reader was shown; the review is pinned to it and refused when the head moved (#1331). */
  'github.pr.review': {input:{folderId:string; number:number; event:GitHubReviewEvent; body?:string; expectedHeadSha?:string}; output:{ok:true}};
  'github.pr.merge': {input:{folderId:string; number:number; method:GitHubMergeMethod; expectedHeadSha:string}; output:GitHubMergeResult};
  /** #1331: an issue's title and state for the chat's Linked items (GitHub only). */
  'github.issue.summary': {input:{folderId:string; number:number; refresh?:boolean}; output:GitHubIssueSummary};
  // #1331: the pull request detail panel.
  /** Rename, edit the description, close or reopen (`state`), or change the base. */
  'github.pr.update': {input:{folderId:string; number:number; title?:string; body?:string; state?:'open'|'closed'; base?:string}; output:GitHubPullRequest};
  'github.pr.convertToDraft': {input:{folderId:string; number:number}; output:GitHubPullRequest};
  /** Bring the base branch into the head; refused when the head moved past `expectedHeadSha`. */
  'github.pr.updateBranch': {input:{folderId:string; number:number; method:GitHubUpdateMethod; expectedHeadSha:string}; output:{ok:true}};
  /** Deletes the head branch on the host; refused while the pull request is open. */
  'github.pr.deleteBranch': {input:{folderId:string; number:number}; output:{ok:true}};
  'github.pr.autoMerge': {input:{folderId:string; number:number; enable:boolean; method?:GitHubMergeMethod; expectedHeadSha?:string}; output:{ok:true}};
  /** Read on open and on Refresh only (a GraphQL POST): background polling stays GET-only. */
  'github.pr.mergeRules': {input:{folderId:string; number:number; refresh?:boolean}; output:GitHubMergeRules};
  'github.pr.checkout': {input:{folderId:string; number:number; mode:'worktree'|'local'}; output:GitHubCheckoutResult};
  // #1331 part 5: the Timeline and the pickers.
  /** Commits, force-pushes, label, assignee and reviewer changes, state changes and references (a GraphQL read). */
  'github.pr.activity': {input:{folderId:string; number:number; refresh?:boolean}; output:PullRequestActivity};
  /** The repository's labels and the people and teams who can be asked for a review. */
  'github.pr.candidates': {input:{folderId:string; number:number; refresh?:boolean}; output:PullRequestCandidates};
  /** Sets the labels: adds and removes the difference. */
  'github.pr.labels': {input:{folderId:string; number:number; labels:string[]}; output:{labels:PullRequestLabel[]}};
  /** Takes back review requests from people (`login`) or teams (`org/slug`). */
  'github.pr.removeReviewers': {input:{folderId:string; number:number; reviewers:string[]}; output:GitHubPullRequest};
  // #1331 part 6: the Code tab.
  /** The commits up to `headSha` (the head shown), for the scope picker. */
  'github.pr.commits': {input:{folderId:string; number:number; headSha?:string; refresh?:boolean}; output:GitHubPullCommits};
  /** The files one commit changed. A commit never changes, so its read is kept for ten minutes. */
  'github.pr.commitFiles': {input:{folderId:string; number:number; sha:string; refresh?:boolean}; output:GitHubPullFiles};
  /** Which files of `headSha`'s change are marked viewed, and which changed since. Kept in the runtime, not on GitHub. */
  'github.pr.viewed': {input:{folderId:string; number:number; headSha:string}; output:GitHubFilesViewed};
  'github.pr.setViewed': {input:{folderId:string; number:number; headSha:string; files:{path:string; viewed:boolean}[]}; output:GitHubFilesViewed};
  'github.pr.pendingReview': {input:{folderId:string; number:number}; output:GitHubPendingReview};
  /** Adds a line comment written on `headSha`; refused while the pending comments are on another head. */
  'github.pr.pendingReview.add': {input:{folderId:string; number:number; headSha:string; path:string; line:number; side:GitHubDiffSide; startLine?:number; startSide?:GitHubDiffSide; body:string}; output:GitHubPendingReview};
  'github.pr.pendingReview.remove': {input:{folderId:string; number:number; id:string}; output:GitHubPendingReview};
  'github.pr.pendingReview.discard': {input:{folderId:string; number:number}; output:GitHubPendingReview};
  /** Moves the pending comments to a newer head the person has loaded. */
  'github.pr.pendingReview.repin': {input:{folderId:string; number:number; headSha:string}; output:GitHubPendingReview};
  /** Sends every pending comment in one review on `expectedHeadSha`; refused when the head moved past it. */
  'github.pr.pendingReview.submit': {input:{folderId:string; number:number; event:GitHubReviewEvent; body?:string; expectedHeadSha:string}; output:{ok:true}};
}
export type GitHubEvent = never;
export const GITHUB_COMMANDS = {
  'github.pr.search': true, 'github.repo.labels': true, 'github.repo.authors': true,
  'github.issue.search': true, 'github.issue.get': true, 'github.issue.comments': true, 'github.issue.candidates': true, 'github.issue.comment': true,
  'github.issue.setState': true, 'github.issue.update': true, 'github.issue.labels': true, 'github.issue.assignees': true,
  'github.pr.log': true, 'github.repo': true, 'github.pr.draft': true, 'github.pr.create': true, 'github.pr.get': true, 'github.pr.checks': true,
  'github.pr.files': true, 'github.pr.threads': true, 'github.pr.conversation': true, 'github.pr.comment': true,
  'github.pr.reviewComment': true, 'github.pr.reply': true, 'github.pr.resolve': true, 'github.pr.ready': true,
  'github.pr.requestReview': true, 'github.pr.review': true, 'github.pr.merge': true, 'github.issue.summary': true,
  'github.pr.update': true, 'github.pr.convertToDraft': true, 'github.pr.updateBranch': true, 'github.pr.deleteBranch': true,
  'github.pr.autoMerge': true, 'github.pr.mergeRules': true, 'github.pr.checkout': true,
  'github.pr.activity': true, 'github.pr.candidates': true, 'github.pr.labels': true, 'github.pr.removeReviewers': true,
  'github.pr.commits': true, 'github.pr.commitFiles': true, 'github.pr.viewed': true, 'github.pr.setViewed': true, 'github.pr.pendingReview': true,
  'github.pr.pendingReview.add': true, 'github.pr.pendingReview.remove': true, 'github.pr.pendingReview.discard': true,
  'github.pr.pendingReview.repin': true, 'github.pr.pendingReview.submit': true,
} as const satisfies Record<keyof GitHubCommands, true>;
