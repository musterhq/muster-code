/**
 * #1331 Issues screen: GitHub issues for every folder's repository. The search reads all repositories of one account in
 * one GraphQL request (an aliased `search` each, like the pull request search); the detail is one GraphQL read; writes are
 * REST calls on `/issues/{n}` that drop the issue's cached reads. Background reads never write.
 *
 * Portions derived from T3 Code (packages/source-control-github/src/server/GitHubIssueTracker.ts, gitHubIssueJson.ts and
 * issues.graphql at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import {promises as fs} from 'node:fs';
import {GitHubError, githubApi, runAliasedSearch, searchRepositoryGroups, searchTerms, type PullRequestSearchTarget, type SearchRepo} from './github.ts';
import type {
  IssueCandidates, IssueCloseReason, IssueComment, IssueDetail, IssueEvent, IssueInvolvement, IssueLinkedPullRequest, IssueListSort, IssueListState,
  IssueReaction, IssueRow, IssueSearchInput, IssueSearchResult, IssueState, IssueStateTarget, PullRequestActor, PullRequestLabel,
} from '../shared/domains/github-protocol.ts';

/** Rows per repository: the screen shows fifty at a time, as upstream does. */
export const ISSUE_SEARCH_PAGE = 50;
const SEARCH_TTL = 30_000;
const DETAIL_TTL = 30_000;
const CANDIDATES_TTL = 60_000;
const SEARCH_REPOSITORY = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const HOST = 'github.com';

const str = (value:unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const trimmed = (value:unknown):string|null => typeof value === 'string' && value.trim() ? value.trim() : null;
const num = (value:unknown, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const nodesOf = (value:unknown):Record<string, unknown>[] => ((value as {nodes?:unknown} | null)?.nodes as unknown[] | undefined ?? []).filter((node):node is Record<string, unknown> => !!node && typeof node === 'object');
/** Labels and logins cannot hold quotes; strip them so a value never injects a qualifier. */
const qualifierValue = (value:string) => `"${value.replaceAll('"', '').trim()}"`;

// ---------------------------------------------------------------------------
// States

export const OPEN:IssueState = {category: 'open', name: 'Open'};
export const COMPLETED:IssueState = {category: 'closed', name: 'Completed', closeReason: 'completed'};
export const NOT_PLANNED:IssueState = {category: 'closed', name: 'Not planned', closeReason: 'not-planned'};
export const DUPLICATE:IssueState = {category: 'closed', name: 'Duplicate', closeReason: 'duplicate'};
/** What an issue can be moved to on GitHub: open, or closed for one of the reasons GitHub records. */
export const ISSUE_STATES:IssueState[] = [OPEN, COMPLETED, NOT_PLANNED, DUPLICATE];

/** GitHub spells close reasons in capitals (GraphQL) or lower case (REST); an open issue has none, or `REOPENED`. */
export function toIssueState(state:unknown, stateReason:unknown):IssueState {
  if (str(state).trim().toUpperCase() !== 'CLOSED') return OPEN;
  const reason = str(stateReason).trim().toUpperCase();
  if (reason === 'COMPLETED') return COMPLETED;
  if (reason === 'NOT_PLANNED') return NOT_PLANNED;
  return reason === 'DUPLICATE' ? DUPLICATE : {category: 'closed', name: 'Closed'};
}

// ---------------------------------------------------------------------------
// Search

const INVOLVEMENT_QUALIFIER:Record<Exclude<IssueInvolvement, 'all'>, string> = {assigned: 'assignee', authored: 'author', mentioned: 'mentions'};

/** `is:issue repo:o/r [state] [involvement] [labels] [assignee] sort:…-desc` + the person's words. */
export function buildIssueQuery(input:{repository:string; q?:unknown; state:IssueListState; involvement:IssueInvolvement; labels?:unknown; assignee?:unknown; sort?:IssueListSort}):string {
  if (!SEARCH_REPOSITORY.test(input.repository)) throw new GitHubError('validation', 'This repository name can’t be searched.');
  const labels = Array.isArray(input.labels) ? input.labels.filter((label):label is string => typeof label === 'string' && !!label.trim()).slice(0, 20) : [];
  const assignee = typeof input.assignee === 'string' ? input.assignee.replace(/^@/, '').trim() : '';
  const words = searchTerms(input.q);
  return [
    'is:issue',
    `repo:${input.repository}`,
    ...(input.state === 'all' ? [] : [`is:${input.state === 'closed' ? 'closed' : 'open'}`]),
    ...(input.involvement !== 'all' && input.involvement in INVOLVEMENT_QUALIFIER ? [`${INVOLVEMENT_QUALIFIER[input.involvement]}:@me`] : []),
    ...labels.map(label => `label:${qualifierValue(label)}`),
    ...(assignee ? [`assignee:${qualifierValue(assignee)}`] : []),
    `sort:${input.sort === 'created' ? 'created' : 'updated'}-desc`,
    ...(words ? [words] : []),
  ].join(' ');
}

const ACTOR = 'login avatarUrl ... on User{name}';
const ROW_FIELDS = `number title url state stateReason createdAt updatedAt closedAt author{${ACTOR}}
  assignees(first:20){nodes{login name avatarUrl}} labels(first:20){nodes{name color description}} comments{totalCount} repository{nameWithOwner}`;

/** One GraphQL request for a group of repositories: an aliased `search` per repository, so each pages and fails on its own. */
export function issueSearchQuery(count:number):string {
  const vars = Array.from({length: count}, (_, i) => `$q${i}:String!,$a${i}:String`).join(',');
  const fields = Array.from({length: count}, (_, i) => `r${i}:search(query:$q${i},type:ISSUE,first:$first,after:$a${i}){pageInfo{hasNextPage endCursor} nodes{...Row}}`).join(' ');
  return `query($first:Int!,${vars}){viewer{login} ${fields}} fragment Row on Issue{${ROW_FIELDS}}`;
}

function toActor(value:unknown):PullRequestActor|null {
  if (!value || typeof value !== 'object') return null;
  const actor = value as Record<string, unknown>;
  const login = trimmed(actor.login);
  if (!login) return null;
  return {login, avatarUrl: trimmed(actor.avatarUrl) ?? trimmed(actor.avatar_url), ...(typeof actor.name === 'string' && actor.name ? {name: actor.name} : {})};
}
const toActors = (value:unknown):PullRequestActor[] => nodesOf(value).flatMap(node => toActor(node) ?? []);
const toLabel = (value:Record<string, unknown>):PullRequestLabel|null => {
  const name = trimmed(value.name);
  return name ? {name, color: trimmed(value.color), ...(typeof value.description === 'string' && value.description ? {description: value.description} : {})} : null;
};
const toLabels = (value:unknown):PullRequestLabel[] => nodesOf(value).flatMap(node => toLabel(node) ?? []);

/** A GraphQL search node as a list row. Null for anything that is not an issue (a pull request has `isDraft`, an issue has none). */
export function toIssueRow(node:Record<string, unknown>, folderId:string, host = HOST):IssueRow|null {
  if (typeof node.number !== 'number' || typeof node.url !== 'string' || /\/pull\/\d+$/.test(node.url)) return null;
  return {
    folderId, host, repository: str((node.repository as {nameWithOwner?:unknown} | null)?.nameWithOwner), number: node.number, title: str(node.title), url: node.url,
    state: toIssueState(node.state, node.stateReason),
    createdAt: str(node.createdAt), updatedAt: str(node.updatedAt), closedAt: trimmed(node.closedAt),
    author: toActor(node.author),
    assignees: toActors(node.assignees),
    labels: toLabels(node.labels),
    commentCount: Math.max(0, num((node.comments as {totalCount?:unknown} | null)?.totalCount)),
  };
}

async function searchIssueGroup(group:SearchRepo[], input:IssueSearchInput, first:number):Promise<IssueSearchResult> {
  const variables:Record<string, unknown> = {first};
  group.forEach((repo, i) => {
    variables[`q${i}`] = buildIssueQuery({repository: repo.repository, q: input.q, state: input.state, involvement: input.involvement, labels: input.labels, assignee: input.assignee, ...(input.sort ? {sort: input.sort} : {})});
    const after = input.cursors?.[repo.repository];
    variables[`a${i}`] = typeof after === 'string' && after ? after : null;
  });
  const answer = await runAliasedSearch(group, issueSearchQuery(group.length), variables, (node, repo) => toIssueRow(node, repo.folderId));
  return {rows: answer.rows, cursors: answer.cursors, errors: answer.errors, trackers: [], viewers: answer.viewer ? {[HOST]: answer.viewer} : {}};
}

/** Issues across many folders on GitHub. Folders on one repository are read once; one request per account, cached 30 s,
 *  a failed read never kept. The tracker is named for every folder whose repository resolved, even with no rows. */
export async function searchIssues(targets:PullRequestSearchTarget[], input:IssueSearchInput):Promise<IssueSearchResult> {
  const result:IssueSearchResult = {rows: [], cursors: {}, errors: [], trackers: [], viewers: {}};
  const first = Math.min(99, Math.max(1, Number.isInteger(input.first) ? input.first! : ISSUE_SEARCH_PAGE));
  // Every folder that resolved to a repository counts for its tracker, even on Load more.
  const resolved = new Map<string, string>();
  const groups = await searchRepositoryGroups(targets, input.cursors, result.errors, resolved);
  if (resolved.size > 0) result.trackers.push({tracker: 'github', host: HOST, folderIds: [...resolved.keys()], configured: true});
  const answers = await Promise.all(groups.map(group => {
    const root = group[0]!.root;
    const key = `issue-search:${JSON.stringify({repos: group.map(repo => repo.repository), q: searchTerms(input.q), state: input.state, involvement: input.involvement, sort: input.sort ?? 'updated', labels: input.labels ?? [], assignee: input.assignee ?? '', cursors: group.map(repo => input.cursors?.[repo.repository] ?? ''), first})}`;
    return githubApi.cachedIf(root, key, SEARCH_TTL, input.refresh === true, () => searchIssueGroup(group, input, first), answer => !answer.errors.length);
  }));
  for (const answer of answers) {
    result.rows.push(...answer.rows);
    Object.assign(result.cursors, answer.cursors);
    result.errors.push(...answer.errors);
    Object.assign(result.viewers, answer.viewers);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Detail

const REACTIONS = 'reactionGroups{content viewerHasReacted reactors{totalCount}}';
const COMMENT_FIELDS = `id author{login avatarUrl} body createdAt url isMinimized ${REACTIONS}`;
const EVENT_ACTOR = 'id createdAt actor{login avatarUrl}';
const ASSIGNEE = 'assignee{... on User{login name} ... on Bot{login} ... on Mannequin{login}}';
const TIMELINE = `timelineItems(last:100,itemTypes:[CLOSED_EVENT,REOPENED_EVENT,LABELED_EVENT,UNLABELED_EVENT,ASSIGNED_EVENT,UNASSIGNED_EVENT,RENAMED_TITLE_EVENT,CROSS_REFERENCED_EVENT]){nodes{__typename
  ... on ClosedEvent{${EVENT_ACTOR} stateReason} ... on ReopenedEvent{${EVENT_ACTOR}}
  ... on LabeledEvent{${EVENT_ACTOR} label{name}} ... on UnlabeledEvent{${EVENT_ACTOR} label{name}}
  ... on AssignedEvent{${EVENT_ACTOR} ${ASSIGNEE}} ... on UnassignedEvent{${EVENT_ACTOR} ${ASSIGNEE}}
  ... on RenamedTitleEvent{${EVENT_ACTOR} currentTitle}
  ... on CrossReferencedEvent{${EVENT_ACTOR} source{__typename ... on PullRequest{number title url state isDraft repository{nameWithOwner}} ... on Issue{number url repository{nameWithOwner}}}}}}`;
export const ISSUE_DETAIL_QUERY = `query($owner:String!,$name:String!,$number:Int!){viewer{login} repository(owner:$owner,name:$name){viewerPermission issue(number:$number){
  number title url state stateReason createdAt updatedAt closedAt body locked viewerCanUpdate viewerCanClose viewerCanReopen author{${ACTOR}}
  assignees(first:100){nodes{login name avatarUrl}} labels(first:100){nodes{name color description}} ${REACTIONS}
  comments(last:100){totalCount pageInfo{hasPreviousPage startCursor} nodes{${COMMENT_FIELDS}}}
  closedByPullRequestsReferences(first:20,includeClosedPrs:true){nodes{number title url state isDraft repository{nameWithOwner}}}
  ${TIMELINE}}}}`;
const ISSUE_COMMENTS_QUERY = `query($owner:String!,$name:String!,$number:Int!,$cursor:String!){repository(owner:$owner,name:$name){issue(number:$number){comments(last:100,before:$cursor){pageInfo{hasPreviousPage startCursor} nodes{${COMMENT_FIELDS}}}}}}`;
const CANDIDATES_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){labels(first:100,orderBy:{field:NAME,direction:ASC}){pageInfo{hasNextPage} nodes{name color description}} assignableUsers(first:100){pageInfo{hasNextPage} nodes{login name avatarUrl}}}}`;

function toReactions(value:unknown):IssueReaction[] {
  return (Array.isArray(value) ? value : []).flatMap(group => {
    const content = trimmed((group as {content?:unknown} | null)?.content);
    const count = num((group as {reactors?:{totalCount?:unknown}} | null)?.reactors?.totalCount);
    return content && count > 0 ? [{content, count, viewerHasReacted: (group as {viewerHasReacted?:unknown}).viewerHasReacted === true}] : [];
  });
}

/** Hidden (minimized) comments are left out: a maintainer marked them spam, off-topic or outdated. */
function toComments(value:unknown):IssueComment[] {
  return nodesOf(value).flatMap(comment => {
    const id = trimmed(comment.id);
    if (!id || comment.isMinimized === true) return [];
    return [{id, author: toActor(comment.author), body: str(comment.body), createdAt: str(comment.createdAt), url: trimmed(comment.url), reactions: toReactions(comment.reactionGroups)}];
  });
}
const previousCursor = (value:unknown):string|null => {
  const info = (value as {pageInfo?:{hasPreviousPage?:unknown; startCursor?:unknown}} | null)?.pageInfo;
  return info?.hasPreviousPage === true ? trimmed(info.startCursor) : null;
};

const prState = (value:unknown):IssueLinkedPullRequest['state'] => { const state = str(value).toUpperCase(); return state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : 'open'; };
function toLinked(node:Record<string, unknown>, closesIssue:boolean):IssueLinkedPullRequest|null {
  const repository = trimmed((node.repository as {nameWithOwner?:unknown} | null)?.nameWithOwner), url = trimmed(node.url);
  if (!repository || !url || typeof node.number !== 'number') return null;
  return {repository, number: node.number, title: str(node.title), url, state: prState(node.state), isDraft: node.isDraft === true, closesIssue};
}

/** The change GitHub recorded, or null for a kind this screen has no words for. */
export function toIssueEvent(node:Record<string, unknown>):IssueEvent|null {
  const base = {id: str(node.id), actor: toActor(node.actor), createdAt: str(node.createdAt)};
  if (!base.id) return null;
  const assignee = () => trimmed((node.assignee as {login?:unknown} | null)?.login);
  switch (node.__typename) {
    case 'ClosedEvent': {
      const reason = str(node.stateReason).trim().toLowerCase().replace('_', ' ');
      return {...base, kind: 'closed', detail: reason && reason !== 'reopened' ? reason : null};
    }
    case 'ReopenedEvent': return {...base, kind: 'reopened', detail: null};
    case 'LabeledEvent': return {...base, kind: 'labeled', detail: trimmed((node.label as {name?:unknown} | null)?.name)};
    case 'UnlabeledEvent': return {...base, kind: 'unlabeled', detail: trimmed((node.label as {name?:unknown} | null)?.name)};
    case 'AssignedEvent': return {...base, kind: 'assigned', detail: assignee()};
    case 'UnassignedEvent': return {...base, kind: 'unassigned', detail: assignee()};
    case 'RenamedTitleEvent': return {...base, kind: 'renamed', detail: trimmed(node.currentTitle)};
    case 'CrossReferencedEvent': {
      const source = node.source && typeof node.source === 'object' ? node.source as Record<string, unknown> : null;
      const repository = trimmed((source?.repository as {nameWithOwner?:unknown} | null)?.nameWithOwner), url = trimmed(source?.url);
      if (!source || !repository || typeof source.number !== 'number' || source.number <= 0) return {...base, kind: 'referenced', detail: null};
      return {...base, kind: 'referenced', detail: `${repository}#${source.number}`,
        ...(url ? {reference: {repository, number: source.number, kind: source.__typename === 'PullRequest' ? 'pull-request' as const : 'issue' as const, url}} : {})};
    }
    default: return null;
  }
}

const TRIAGE = new Set(['ADMIN', 'MAINTAIN', 'WRITE', 'TRIAGE']);

/** The GraphQL detail as the screen's issue. Closing pull requests lead; pull requests that only mention the issue follow. */
export function toIssueDetail(data:unknown, folderId:string, host = HOST):IssueDetail {
  const root = (data ?? {}) as {viewer?:{login?:unknown}; repository?:{viewerPermission?:unknown; issue?:Record<string, unknown> | null} | null};
  const issue = root.repository?.issue;
  if (!issue || typeof issue.number !== 'number') throw new GitHubError('not_found', 'Not found on GitHub, or this account can’t see it.');
  const repository = str(issue.url).replace(/^https:\/\/[^/]+\//, '').replace(/\/issues\/\d+$/, '');
  const events = nodesOf(issue.timelineItems).flatMap(node => toIssueEvent(node) ?? []);
  const closing = nodesOf(issue.closedByPullRequestsReferences).flatMap(node => toLinked(node, true) ?? []);
  const seen = new Set(closing.map(link => `${link.repository.toLowerCase()}#${link.number}`));
  const mentioned:IssueLinkedPullRequest[] = [];
  for (const node of nodesOf(issue.timelineItems)) {
    const source = node.__typename === 'CrossReferencedEvent' && node.source && typeof node.source === 'object' ? node.source as Record<string, unknown> : null;
    if (source?.__typename !== 'PullRequest') continue;
    const link = toLinked(source, false);
    if (!link || seen.has(`${link.repository.toLowerCase()}#${link.number}`)) continue;
    seen.add(`${link.repository.toLowerCase()}#${link.number}`);
    mentioned.push(link);
  }
  const permission = str(root.repository?.viewerPermission).toUpperCase();
  const triage = TRIAGE.has(permission);
  const state = toIssueState(issue.state, issue.stateReason);
  const canUpdate = issue.viewerCanUpdate === true;
  return {
    folderId, host, repository, number: issue.number, title: str(issue.title), url: str(issue.url), body: str(issue.body),
    state, author: toActor(issue.author),
    createdAt: str(issue.createdAt), updatedAt: str(issue.updatedAt), closedAt: trimmed(issue.closedAt),
    labels: toLabels(issue.labels), assignees: toActors(issue.assignees), reactions: toReactions(issue.reactionGroups),
    commentCount: Math.max(0, num((issue.comments as {totalCount?:unknown} | null)?.totalCount)),
    comments: toComments(issue.comments), commentsCursor: previousCursor(issue.comments),
    events, linkedPullRequests: [...closing, ...mentioned],
    permissions: {
      // A locked issue takes comments only from people who can write to the repository.
      comment: issue.locked !== true || triage,
      edit: canUpdate,
      setState: state.category === 'open' ? issue.viewerCanClose === true : issue.viewerCanReopen === true,
      labels: triage, assignees: triage,
    },
    viewer: trimmed(root.viewer?.login),
    states: ISSUE_STATES,
  };
}

function issueNumber(value:unknown):number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1e9) throw new GitHubError('validation', 'Choose an issue.');
  return value;
}
async function at(root:string) {
  const real = await fs.realpath(root);
  const s = await githubApi.slug(real);
  return {real, s, path: githubApi.repoPath(s)};
}

/** One issue in full. Read only: a GraphQL query, cached 30 s. */
export async function getIssue(root:string, number:number, refresh = false):Promise<IssueDetail> {
  const n = issueNumber(number);
  const {real, s} = await at(root);
  return githubApi.cached(real, `issue:${n}:detail`, DETAIL_TTL, refresh, async () =>
    toIssueDetail(await githubApi.graphql(real, ISSUE_DETAIL_QUERY, {owner: s.owner, name: s.name, number: n}), ''));
}

/** The hundred comments before `before`, oldest first, and the cursor before those. */
export async function issueComments(root:string, number:number, before:unknown):Promise<{comments:IssueComment[]; cursor:string|null}> {
  const n = issueNumber(number);
  if (typeof before !== 'string' || !before || before.length > 500) throw new GitHubError('validation', 'There are no older comments to read.');
  const {real, s} = await at(root);
  const data = await githubApi.graphql<{repository?:{issue?:{comments?:unknown} | null} | null}>(real, ISSUE_COMMENTS_QUERY, {owner: s.owner, name: s.name, number: n, cursor: before});
  const comments = data?.repository?.issue?.comments;
  return {comments: toComments(comments), cursor: previousCursor(comments)};
}

/** The labels and assignable people of the folder's repository, for the pickers. Cached 60 s. */
export async function issueCandidates(root:string, refresh = false):Promise<IssueCandidates> {
  const {real, s} = await at(root);
  return githubApi.cached(real, 'issue-candidates', CANDIDATES_TTL, refresh, async () => {
    const data = await githubApi.graphql<{repository?:{labels?:unknown; assignableUsers?:unknown} | null}>(real, CANDIDATES_QUERY, {owner: s.owner, name: s.name});
    const more = (value:unknown) => (value as {pageInfo?:{hasNextPage?:unknown}} | null)?.pageInfo?.hasNextPage === true;
    return {labels: toLabels(data?.repository?.labels), assignees: toActors(data?.repository?.assignableUsers), truncated: more(data?.repository?.labels) || more(data?.repository?.assignableUsers)};
  });
}

// ---------------------------------------------------------------------------
// Writes: each drops the issue's cached reads and the cached searches of its repository.

function dropIssue(real:string, n:number) {
  githubApi.invalidate(real, `issue:${n}:`);
  githubApi.invalidate(real, 'issue-search:');
}
function text(value:unknown, label:string, max:number, required:boolean):string {
  const result = typeof value === 'string' ? value.trim() : '';
  if (required && !result) throw new GitHubError('validation', `Enter ${label}.`);
  if (result.length > max) throw new GitHubError('validation', `The ${label} is too long.`);
  return result;
}
function names(value:unknown, what:string):string[] {
  if (!Array.isArray(value)) throw new GitHubError('validation', `Choose the ${what}.`);
  const out = [...new Set(value.filter((name):name is string => typeof name === 'string').map(name => name.trim()).filter(Boolean))];
  if (out.length > 100) throw new GitHubError('validation', `Choose 100 ${what} or fewer.`);
  return out;
}
const toRestComment = (row:Record<string, unknown>):IssueComment => ({
  id: str(row.node_id) || String(num(row.id)), author: toActor(row.user), body: str(row.body), createdAt: str(row.created_at), url: trimmed(row.html_url), reactions: [],
});

export async function addIssueComment(root:string, number:number, body:unknown):Promise<IssueComment> {
  const n = issueNumber(number);
  const {real, path} = await at(root);
  const row = await githubApi.request<Record<string, unknown>>(real, {method: 'POST', path: `${path}/issues/${n}/comments`, body: {body: text(body, 'a comment', 65_000, true)}});
  dropIssue(real, n);
  return toRestComment(row ?? {});
}

/** The REST body that moves an issue to `target`: reopen, or close with GitHub's reason. */
export function stateBody(target:IssueStateTarget):{state:'open'} | {state:'closed'; state_reason:'completed'|'not_planned'|'duplicate'} {
  if (target === 'open') return {state: 'open'};
  const reasons:Record<IssueCloseReason, 'completed'|'not_planned'|'duplicate'> = {completed: 'completed', 'not-planned': 'not_planned', duplicate: 'duplicate'};
  if (!(target in reasons)) throw new GitHubError('validation', 'Choose a state for this issue.');
  return {state: 'closed', state_reason: reasons[target]};
}

export async function setIssueState(root:string, number:number, target:unknown):Promise<{state:IssueState}> {
  const n = issueNumber(number);
  const body = stateBody(target as IssueStateTarget);
  const {real, path} = await at(root);
  const current = await githubApi.request<Record<string, unknown>>(real, {method: 'GET', path: `${path}/issues/${n}`});
  const now = toIssueState(str(current?.state).toUpperCase(), str(current?.state_reason).toUpperCase());
  // GitHub ignores a reason unless the state changes, and would answer with success.
  if (body.state === 'closed' && now.category === 'closed') {
    if (now.closeReason === target) return {state: now};
    throw new GitHubError('validation', 'GitHub cannot change why a closed issue was closed. Reopen it, then close it again.');
  }
  if (body.state === 'open' && now.category === 'open') return {state: now};
  const row = await githubApi.request<Record<string, unknown>>(real, {method: 'PATCH', path: `${path}/issues/${n}`, body});
  dropIssue(real, n);
  return {state: toIssueState(str(row?.state).toUpperCase(), str(row?.state_reason).toUpperCase())};
}

export async function updateIssue(root:string, number:number, input:{title?:unknown; body?:unknown}):Promise<{title:string; body:string}> {
  const n = issueNumber(number);
  const patch:Record<string, string> = {};
  if (input.title !== undefined) patch.title = text(input.title, 'a title', 256, true);
  if (input.body !== undefined) patch.body = typeof input.body === 'string' ? text(input.body, 'description', 65_000, false) : '';
  if (!Object.keys(patch).length) throw new GitHubError('validation', 'Nothing to change.');
  const {real, path} = await at(root);
  const row = await githubApi.request<Record<string, unknown>>(real, {method: 'PATCH', path: `${path}/issues/${n}`, body: patch});
  dropIssue(real, n);
  return {title: str(row?.title, patch.title ?? ''), body: str(row?.body, patch.body ?? '')};
}

/** What to add and what to remove to go from `current` to `next`; names compare without case, as GitHub's do. */
export function diffNames(current:readonly string[], next:readonly string[]):{add:string[]; remove:string[]} {
  const had = new Set(current.map(name => name.toLowerCase())), want = new Set(next.map(name => name.toLowerCase()));
  return {add: next.filter(name => !had.has(name.toLowerCase())), remove: current.filter(name => !want.has(name.toLowerCase()))};
}

export async function setIssueLabels(root:string, number:number, value:unknown):Promise<{labels:PullRequestLabel[]}> {
  const n = issueNumber(number);
  const next = names(value, 'labels');
  const {real, path} = await at(root);
  const issue = await githubApi.request<Record<string, unknown>>(real, {method: 'GET', path: `${path}/issues/${n}`});
  const current = (Array.isArray(issue?.labels) ? issue.labels : []).map(label => str((label as {name?:unknown} | null)?.name)).filter(Boolean);
  const {add, remove} = diffNames(current, next);
  let labels = (Array.isArray(issue?.labels) ? issue.labels as Record<string, unknown>[] : []);
  try {
    if (add.length) labels = await githubApi.request<Record<string, unknown>[]>(real, {method: 'POST', path: `${path}/issues/${n}/labels`, body: {labels: add}});
    for (const name of remove) labels = await githubApi.request<Record<string, unknown>[]>(real, {method: 'DELETE', path: `${path}/issues/${n}/labels/${encodeURIComponent(name)}`});
  } finally { dropIssue(real, n); }
  return {labels: (Array.isArray(labels) ? labels : []).flatMap(label => toLabel(label) ?? [])};
}

export async function setIssueAssignees(root:string, number:number, value:unknown):Promise<{assignees:PullRequestActor[]}> {
  const n = issueNumber(number);
  const next = names(value, 'assignees').map(name => name.replace(/^@/, ''));
  const {real, path} = await at(root);
  const issue = await githubApi.request<Record<string, unknown>>(real, {method: 'GET', path: `${path}/issues/${n}`});
  const current = (Array.isArray(issue?.assignees) ? issue.assignees : []).map(user => str((user as {login?:unknown} | null)?.login)).filter(Boolean);
  const {add, remove} = diffNames(current, next);
  let row = issue;
  try {
    if (add.length) row = await githubApi.request<Record<string, unknown>>(real, {method: 'POST', path: `${path}/issues/${n}/assignees`, body: {assignees: add}});
    if (remove.length) row = await githubApi.request<Record<string, unknown>>(real, {method: 'DELETE', path: `${path}/issues/${n}/assignees`, body: {assignees: remove}});
  } finally { dropIssue(real, n); }
  const assignees = (Array.isArray(row?.assignees) ? row.assignees : []).flatMap(user => toActor(user) ?? []);
  // GitHub answers success and leaves out anyone it cannot assign.
  const applied = new Set(assignees.map(actor => actor.login.toLowerCase()));
  if (add.some(name => !applied.has(name.toLowerCase()))) throw new GitHubError('validation', 'GitHub did not assign everyone. Changing assignees needs triage access to the repository, and each person must be able to be assigned here.');
  return {assignees};
}
