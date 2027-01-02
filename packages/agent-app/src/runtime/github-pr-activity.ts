/**
 * #1331 part 5: the pull request Timeline's activity and the reviewer and label pickers, on GitHub.
 * - Activity: one GraphQL read of the newest hundred timeline items (commits, force-pushes, label, assignee and reviewer
 *   changes, state changes, renames and references), cached 15 s like the conversation. Comments, reviews and review
 *   threads keep their own reads (`conversation`, `listThreads`); the renderer merges them in time order.
 * - Candidates: the repository's labels and the people and teams who can be asked for a review, cached 60 s.
 * - Writes drop the pull request's cached reads (and the list's searches) so the next read shows the change.
 * Every text GitHub sends back (titles, label names, logins) is data: it is mapped to plain fields and never interpreted.
 *
 * Portions derived from T3 Code (packages/source-control-github/src/server/pullRequestReads.graphql.ts, gitHubPullRequestJson.ts
 * and GitHubIssueTracker.ts at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import {promises as fs} from 'node:fs';
import {GitHubError, getPullRequest, githubApi} from './github.ts';
import type {
  GitHubPullRequest, PullRequestActivity, PullRequestActivityEvent, PullRequestActor, PullRequestCandidates, PullRequestLabel, PullRequestReviewerCandidate,
} from '../shared/domains/github-protocol.ts';

const ACTIVITY_TTL = 15_000;
const CANDIDATES_TTL = 60_000;

const str = (value:unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const trimmed = (value:unknown):string|null => typeof value === 'string' && value.trim() ? value.trim() : null;
const count = (value:unknown):number|null => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const nodesOf = (value:unknown):Record<string, unknown>[] => ((value as {nodes?:unknown} | null)?.nodes as unknown[] | undefined ?? []).filter((node):node is Record<string, unknown> => !!node && typeof node === 'object');

function toActor(value:unknown):PullRequestActor|null {
  if (!value || typeof value !== 'object') return null;
  const actor = value as Record<string, unknown>;
  const login = trimmed(actor.login);
  if (!login) return null;
  return {login, avatarUrl: trimmed(actor.avatarUrl) ?? trimmed(actor.avatar_url), ...(typeof actor.name === 'string' && actor.name ? {name: actor.name} : {})};
}
const toLabel = (value:Record<string, unknown>):PullRequestLabel|null => {
  const name = trimmed(value.name);
  return name ? {name, color: trimmed(value.color), ...(typeof value.description === 'string' && value.description ? {description: value.description} : {})} : null;
};

async function at(root:string) {
  const real = await fs.realpath(root);
  const s = await githubApi.slug(real);
  return {real, s, path: githubApi.repoPath(s)};
}

// ---------------------------------------------------------------------------
// Activity

const EVENT = 'id createdAt actor{login avatarUrl}';
const PERSON = '... on User{login} ... on Bot{login} ... on Mannequin{login}';
const REVIEWER = `requestedReviewer{${PERSON} ... on Team{slug organization{login}}}`;
const ITEM_TYPES = ['PULL_REQUEST_COMMIT', 'HEAD_REF_FORCE_PUSHED_EVENT', 'LABELED_EVENT', 'UNLABELED_EVENT', 'ASSIGNED_EVENT', 'UNASSIGNED_EVENT',
  'REVIEW_REQUESTED_EVENT', 'REVIEW_REQUEST_REMOVED_EVENT', 'CLOSED_EVENT', 'REOPENED_EVENT', 'MERGED_EVENT', 'RENAMED_TITLE_EVENT',
  'CROSS_REFERENCED_EVENT', 'READY_FOR_REVIEW_EVENT', 'CONVERT_TO_DRAFT_EVENT'];
export const ACTIVITY_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
  timelineItems(last:100,itemTypes:[${ITEM_TYPES.join(',')}]){pageInfo{hasPreviousPage} nodes{__typename
  ... on PullRequestCommit{id commit{oid messageHeadline committedDate additions deletions authors(first:3){nodes{name user{login avatarUrl}}}}}
  ... on HeadRefForcePushedEvent{${EVENT} beforeCommit{oid} afterCommit{oid}}
  ... on LabeledEvent{${EVENT} label{name}} ... on UnlabeledEvent{${EVENT} label{name}}
  ... on AssignedEvent{${EVENT} assignee{${PERSON}}} ... on UnassignedEvent{${EVENT} assignee{${PERSON}}}
  ... on ReviewRequestedEvent{${EVENT} ${REVIEWER}} ... on ReviewRequestRemovedEvent{${EVENT} ${REVIEWER}}
  ... on ClosedEvent{${EVENT}} ... on ReopenedEvent{${EVENT}} ... on MergedEvent{${EVENT}}
  ... on RenamedTitleEvent{${EVENT} currentTitle}
  ... on CrossReferencedEvent{${EVENT} source{__typename ... on PullRequest{number url repository{nameWithOwner}} ... on Issue{number url repository{nameWithOwner}}}}
  ... on ReadyForReviewEvent{${EVENT}} ... on ConvertToDraftEvent{${EVENT}}}}}}}`;

const reviewerName = (value:unknown):string|null => {
  const reviewer = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  if (!reviewer) return null;
  const slug = trimmed(reviewer.slug);
  if (slug) { const org = trimmed((reviewer.organization as {login?:unknown} | null)?.login); return org ? `${org}/${slug}` : slug; }
  return trimmed(reviewer.login);
};

/** One timeline node as an activity event, or null for a kind the Timeline has no words for. */
export function toActivityEvent(node:Record<string, unknown>):PullRequestActivityEvent|null {
  const id = trimmed(node.id);
  if (!id) return null;
  if (node.__typename === 'PullRequestCommit') {
    const commit = node.commit && typeof node.commit === 'object' ? node.commit as Record<string, unknown> : null;
    const oid = trimmed(commit?.oid);
    if (!commit || !oid) return null;
    const authors = nodesOf(commit.authors).flatMap((author):PullRequestActor[] => {
      const user = toActor(author.user), name = trimmed(author.name);
      return user ? [user] : name ? [{login: name, avatarUrl: null}] : [];
    });
    return {id, kind: 'commit', actor: authors[0] ?? null, createdAt: str(commit.committedDate), detail: null,
      commit: {oid, headline: str(commit.messageHeadline), authors, additions: count(commit.additions), deletions: count(commit.deletions)}};
  }
  const base = {id, actor: toActor(node.actor), createdAt: str(node.createdAt)};
  switch (node.__typename) {
    case 'HeadRefForcePushedEvent': return {...base, kind: 'force-pushed', detail: null,
      forcePush: {before: trimmed((node.beforeCommit as {oid?:unknown} | null)?.oid), after: trimmed((node.afterCommit as {oid?:unknown} | null)?.oid)}};
    case 'LabeledEvent': return {...base, kind: 'labeled', detail: trimmed((node.label as {name?:unknown} | null)?.name)};
    case 'UnlabeledEvent': return {...base, kind: 'unlabeled', detail: trimmed((node.label as {name?:unknown} | null)?.name)};
    case 'AssignedEvent': return {...base, kind: 'assigned', detail: trimmed((node.assignee as {login?:unknown} | null)?.login)};
    case 'UnassignedEvent': return {...base, kind: 'unassigned', detail: trimmed((node.assignee as {login?:unknown} | null)?.login)};
    case 'ReviewRequestedEvent': return {...base, kind: 'review-requested', detail: reviewerName(node.requestedReviewer)};
    case 'ReviewRequestRemovedEvent': return {...base, kind: 'review-request-removed', detail: reviewerName(node.requestedReviewer)};
    case 'ClosedEvent': return {...base, kind: 'closed', detail: null};
    case 'ReopenedEvent': return {...base, kind: 'reopened', detail: null};
    case 'MergedEvent': return {...base, kind: 'merged', detail: null};
    case 'RenamedTitleEvent': return {...base, kind: 'renamed', detail: trimmed(node.currentTitle)};
    case 'ReadyForReviewEvent': return {...base, kind: 'ready-for-review', detail: null};
    case 'ConvertToDraftEvent': return {...base, kind: 'converted-to-draft', detail: null};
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

export function toActivity(data:unknown):PullRequestActivity {
  const items = (data as {repository?:{pullRequest?:{timelineItems?:unknown} | null} | null} | null)?.repository?.pullRequest?.timelineItems;
  if (items === undefined) throw new GitHubError('not_found', 'Not found on GitHub, or this account can’t see it.');
  const page = (items as {pageInfo?:{hasPreviousPage?:unknown}} | null)?.pageInfo;
  return {events: nodesOf(items).flatMap(node => toActivityEvent(node) ?? []), truncated: page?.hasPreviousPage === true};
}

/** The newest hundred timeline events of a pull request. Read only (a GraphQL query), cached 15 s. */
export async function pullRequestActivity(root:string, number:number, refresh = false):Promise<PullRequestActivity> {
  const n = githubApi.prNumber(number);
  const {real, s} = await at(root);
  return githubApi.cached(real, `pr:${n}:activity`, ACTIVITY_TTL, refresh, async () =>
    toActivity(await githubApi.graphql(real, ACTIVITY_QUERY, {owner: s.owner, name: s.name, number: n})));
}

// ---------------------------------------------------------------------------
// Candidates

const CANDIDATES_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){labels(first:100,orderBy:{field:NAME,direction:ASC}){pageInfo{hasNextPage} nodes{name color description}} assignableUsers(first:100){pageInfo{hasNextPage} nodes{login name avatarUrl}}}}`;

/** The labels, and the people and teams who can review, of the folder's repository. Teams need the account to see the
 *  organization's teams; when GitHub refuses that read the picker offers people only. Cached 60 s per repository. */
export async function pullRequestCandidates(root:string, number:number, refresh = false):Promise<PullRequestCandidates> {
  githubApi.prNumber(number);
  const {real, s, path} = await at(root);
  return githubApi.cached(real, 'pr-candidates', CANDIDATES_TTL, refresh, async () => {
    const [data, teams] = await Promise.all([
      githubApi.graphql<{repository?:{labels?:unknown; assignableUsers?:unknown} | null}>(real, CANDIDATES_QUERY, {owner: s.owner, name: s.name}),
      githubApi.request<Record<string, unknown>[]>(real, {method: 'GET', path: `${path}/teams?per_page=100`}).catch(() => []),
    ]);
    const more = (value:unknown) => (value as {pageInfo?:{hasNextPage?:unknown}} | null)?.pageInfo?.hasNextPage === true;
    const people:PullRequestReviewerCandidate[] = nodesOf(data?.repository?.assignableUsers).flatMap(node => {
      const actor = toActor(node);
      return actor ? [{kind: 'user' as const, login: actor.login, name: actor.name ?? null, avatarUrl: actor.avatarUrl}] : [];
    });
    const teamRows:PullRequestReviewerCandidate[] = (Array.isArray(teams) ? teams : []).flatMap(team => {
      const slug = trimmed(team?.slug);
      return slug ? [{kind: 'team' as const, login: `${s.owner}/${slug}`, name: trimmed(team.name), avatarUrl: null}] : [];
    });
    return {labels: nodesOf(data?.repository?.labels).flatMap(node => toLabel(node) ?? []), reviewers: [...people, ...teamRows],
      truncated: more(data?.repository?.labels) || more(data?.repository?.assignableUsers)};
  });
}

// ---------------------------------------------------------------------------
// Writes

function dropPullRequest(real:string, n:number) {
  githubApi.invalidate(real, `pr:${n}:`);
  githubApi.invalidate(real, 'pr-search:');
}
function names(value:unknown, what:string):string[] {
  if (!Array.isArray(value)) throw new GitHubError('validation', `Choose the ${what}.`);
  const out = [...new Set(value.filter((name):name is string => typeof name === 'string').map(name => name.trim()).filter(Boolean))];
  if (out.length > 100 || out.some(name => name.length > 100)) throw new GitHubError('validation', `Choose 100 ${what} or fewer.`);
  return out;
}

/** What to add and what to remove to go from `current` to `next`; names compare without case, as GitHub's do. */
export function diffNames(current:readonly string[], next:readonly string[]):{add:string[]; remove:string[]} {
  const had = new Set(current.map(name => name.toLowerCase())), want = new Set(next.map(name => name.toLowerCase()));
  return {add: next.filter(name => !had.has(name.toLowerCase())), remove: current.filter(name => !want.has(name.toLowerCase()))};
}

/** Sets a pull request's labels by adding and removing the difference (`/issues/{n}/labels`, a label name URL-encoded). */
export async function setPullRequestLabels(root:string, number:number, value:unknown):Promise<{labels:PullRequestLabel[]}> {
  const n = githubApi.prNumber(number);
  const next = names(value, 'labels');
  const {real, path} = await at(root);
  const issue = await githubApi.request<Record<string, unknown>>(real, {method: 'GET', path: `${path}/issues/${n}`});
  const current = (Array.isArray(issue?.labels) ? issue.labels : []).map(label => str((label as {name?:unknown} | null)?.name)).filter(Boolean);
  const {add, remove} = diffNames(current, next);
  let labels = (Array.isArray(issue?.labels) ? issue.labels as Record<string, unknown>[] : []);
  try {
    if (add.length) labels = await githubApi.request<Record<string, unknown>[]>(real, {method: 'POST', path: `${path}/issues/${n}/labels`, body: {labels: add}});
    for (const name of remove) labels = await githubApi.request<Record<string, unknown>[]>(real, {method: 'DELETE', path: `${path}/issues/${n}/labels/${encodeURIComponent(name)}`});
  } finally { if (add.length || remove.length) dropPullRequest(real, n); }
  return {labels: (Array.isArray(labels) ? labels : []).flatMap(label => toLabel(label) ?? [])};
}

const REVIEWER_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\/[A-Za-z0-9._-]{1,100})?$/;
/** Takes back review requests: people by login, teams as `org/slug` (`DELETE /pulls/{n}/requested_reviewers`). */
export async function removeReviewers(root:string, number:number, value:unknown):Promise<GitHubPullRequest> {
  const n = githubApi.prNumber(number);
  const list = names(value, 'reviewers').map(name => name.replace(/^@/, ''));
  if (!list.length || list.length > 15 || list.some(name => !REVIEWER_NAME.test(name))) throw new GitHubError('validation', 'Choose the people or teams to stop asking for a review.');
  const users = list.filter(name => !name.includes('/')), teams = list.filter(name => name.includes('/')).map(name => name.split('/')[1]!);
  const {real, path} = await at(root);
  try {
    await githubApi.request(real, {method: 'DELETE', path: `${path}/pulls/${n}/requested_reviewers`, body: {reviewers: users, ...(teams.length ? {team_reviewers: teams} : {})}});
  } finally { dropPullRequest(real, n); }
  return getPullRequest(real, n, true);
}
