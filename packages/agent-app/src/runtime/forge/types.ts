/**
 * #329: the one interface the PR and CI surfaces talk to. A `Forge` is a code host bound to one repository folder; GitHub
 * (runtime/github.ts, unchanged), GitLab and Bitbucket Cloud implement it and return the same shapes, so the `github.*`,
 * `git.pullRequests`, `git.compareUrl` and `ci.*` commands only pick the forge from the folder's remote and delegate.
 * Something a host does not support throws a `ForgeError('unsupported')` naming the host; nothing fails silently.
 */
import type {CiCheckLog} from '../../shared/domains/ci-protocol.ts';
import type {
  GitHubChecks, GitHubConversation, GitHubCreateDraft, GitHubIssueComment, GitHubMergeResult, GitHubMergeRules, GitHubPullFiles, GitHubPullRequest, GitHubRepo, GitHubReviewThread,
  IssueCandidates, IssueComment, IssueDetail, IssueSearchInput, IssueSearchResult, IssueState, PullRequestActivity, PullRequestActor, PullRequestCandidates, PullRequestLabel,
  PullRequestSearchInput, PullRequestSearchResult,
} from '../../shared/domains/github-protocol.ts';
import type {ForgeKind} from '../../shared/forge.ts';
import type {GitCompareUrl, GitPullRequestList} from '../../shared/protocol.ts';

export interface CreateInput {base: unknown; title: unknown; body?: unknown; draft?: unknown; push?: unknown}

/** #1331: the Issues screen's reads and writes on one host. Only GitHub has them for now; the others are refused with a
 *  message naming the host (`unsupportedIssues`). */
export interface ForgeIssues {
  search(targets: Array<{root: string; folderId: string}>, input: IssueSearchInput): Promise<IssueSearchResult>;
  get(root: string, number: number, refresh?: boolean): Promise<IssueDetail>;
  comments(root: string, number: number, before: unknown): Promise<{comments: IssueComment[]; cursor: string | null}>;
  candidates(root: string, refresh?: boolean): Promise<IssueCandidates>;
  comment(root: string, number: number, body: unknown): Promise<IssueComment>;
  setState(root: string, number: number, state: unknown): Promise<{state: IssueState}>;
  update(root: string, number: number, input: {title?: unknown; body?: unknown}): Promise<{title: string; body: string}>;
  setLabels(root: string, number: number, labels: unknown): Promise<{labels: PullRequestLabel[]}>;
  setAssignees(root: string, number: number, assignees: unknown): Promise<{assignees: PullRequestActor[]}>;
}

export interface Forge {
  kind: ForgeKind;
  /** `viewer` also reads the signed-in login (`viewerLogin`) where the host has one (#1317). */
  repo(root: string, refresh?: boolean, viewer?: boolean): Promise<GitHubRepo>;
  /** Open PRs/MRs for the summary card and Git tab; unavailable (not an error) when signed out or unreachable. */
  list(root: string): Promise<GitPullRequestList>;
  /** #1331: the Pull requests screen's search over many folders of this host. A host without it falls back to `list`:
   *  open requests only, the repository reported in `openOnly`. */
  search?(targets: Array<{root: string; folderId: string}>, input: PullRequestSearchInput): Promise<PullRequestSearchResult>;
  /** #1331: issues, where the host has them in Muster. */
  issues?: ForgeIssues;
  compareUrl(root: string): Promise<GitCompareUrl>;
  draft(root: string, base?: unknown): Promise<GitHubCreateDraft>;
  create(root: string, input: CreateInput): Promise<GitHubPullRequest>;
  get(root: string, number: number, refresh?: boolean): Promise<GitHubPullRequest>;
  /** `headSha`: the checks of that head (#1331 pins them to the head the pane shows); hosts may ignore it. */
  checks(root: string, number: number, refresh?: boolean, headSha?: unknown): Promise<GitHubChecks>;
  checkLog(root: string, number: number, checkId: unknown, refresh?: boolean): Promise<CiCheckLog>;
  /** `headSha`: the head the pane shows; an earlier read of that head's files may serve it (#1317). */
  files(root: string, number: number, refresh?: boolean, headSha?: unknown): Promise<GitHubPullFiles>;
  conversation(root: string, number: number, refresh?: boolean): Promise<GitHubConversation>;
  comment(root: string, number: number, body: unknown): Promise<GitHubIssueComment>;
  merge(root: string, number: number, method: unknown, expectedHeadSha: unknown): Promise<GitHubMergeResult>;
  // Review features; GitLab and Bitbucket refuse these for now.
  threads(root: string, number: number, refresh?: boolean): Promise<{items: GitHubReviewThread[]}>;
  reviewComment(root: string, number: number, input: {path: unknown; line: unknown; side: unknown; body: unknown}): Promise<{ok: true}>;
  reply(root: string, number: number, threadId: unknown, body: unknown): Promise<{ok: true}>;
  resolve(root: string, number: number, threadId: unknown, resolved: boolean): Promise<{ok: true}>;
  ready(root: string, number: number): Promise<GitHubPullRequest>;
  requestReviewers(root: string, number: number, reviewers: unknown): Promise<GitHubPullRequest>;
  /** `expectedHeadSha`: the head the reader was shown; hosts that can pin a review to it do (#1331). */
  review(root: string, number: number, event: unknown, body: unknown, expectedHeadSha?: unknown): Promise<{ok: true}>;
  // #1331: the detail panel. Optional: a host without one answers `unsupported` naming the host.
  /** The PR plus `behindBy`, `viewerPermissions` and `capabilities`. */
  detail?(root: string, number: number, refresh?: boolean): Promise<GitHubPullRequest>;
  mergeRules?(root: string, number: number, refresh?: boolean): Promise<GitHubMergeRules>;
  update?(root: string, number: number, input: {title?: unknown; body?: unknown; state?: unknown; base?: unknown}): Promise<GitHubPullRequest>;
  convertToDraft?(root: string, number: number): Promise<GitHubPullRequest>;
  updateBranch?(root: string, number: number, method: unknown, expectedHeadSha: unknown): Promise<{ok: true}>;
  deleteBranch?(root: string, number: number): Promise<{ok: true}>;
  autoMerge?(root: string, number: number, enable: boolean, method?: unknown, expectedHeadSha?: unknown): Promise<{ok: true}>;
  /** Fetch the head and name its local branch (`exists`: that branch is already here). */
  fetchHead?(root: string, number: number): Promise<{sha: string; branch: string; exists: boolean}>;
  checkoutHere?(root: string, number: number): Promise<{branch: string}>;
  // #1331 part 5: the Timeline's activity and the reviewer and label pickers. A host without them answers `unsupported`.
  activity?(root: string, number: number, refresh?: boolean): Promise<PullRequestActivity>;
  candidates?(root: string, number: number, refresh?: boolean): Promise<PullRequestCandidates>;
  setLabels?(root: string, number: number, labels: unknown): Promise<{labels: PullRequestLabel[]}>;
  removeReviewers?(root: string, number: number, reviewers: unknown): Promise<GitHubPullRequest>;
}
