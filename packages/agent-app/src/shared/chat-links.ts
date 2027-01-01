/**
 * Chat ↔ pull request / issue links (#1331 part 4). A chat keeps many links; the runtime stores them on the chat record.
 *
 * Portions adapted from T3 Code (https://github.com/pingdotgg/t3code, commit 62a7f1bc), MIT License,
 * Copyright (c) 2026 T3 Tools Inc. The source labels, the link input resolution (`resolveLinkPullRequestInput`,
 * `packages/client-runtime/src/pullRequestLinkInput.ts`) and the linked-list sorts (`sortPullRequestListLines`,
 * `pullRequestAuthorPriority`, `pullRequestMergeReadinessTier`, `packages/client-runtime/src/threadPullRequests.ts`)
 * follow that code. Full licence text: licenses/t3code-MIT.txt.
 */

export type ChatLinkKind = 'pr' | 'issue';
/** `user`: linked by the person · `created`: the pull request was opened from this chat · `agent`: the agent's reply named it. */
export type ChatLinkSource = 'user' | 'created' | 'agent';
export const CHAT_LINK_KINDS: readonly ChatLinkKind[] = ['pr', 'issue'];
export const CHAT_LINK_SOURCES: readonly ChatLinkSource[] = ['user', 'created', 'agent'];
/** A chat keeps at most this many links; older ones stay, a new one past the limit is refused. */
export const MAX_CHAT_LINKS = 200;

/** What a link points at. `host` is the web host (github.com), `repo` is `owner/name`. */
export interface ChatLinkTarget { kind: ChatLinkKind; host: string; repo: string; number: number }
export interface ChatLink extends ChatLinkTarget { source: ChatLinkSource; addedAt: string }
/** A chat that links to a target (the reverse lookup). */
export interface LinkedChat { chatId: string; title: string; folderId?: string; projectId?: string; source: ChatLinkSource; addedAt: string }
/** One entry of the old renderer-only store (`muster.chatPulls.v1`), sent once at startup. */
export interface LegacyChatPull { chatId: string; folderId?: string; number?: number; url: string }

export const SOURCE_LABELS: Record<ChatLinkSource, string> = {
  user: 'Linked by you',
  created: 'Created from this chat',
  agent: 'Linked by the agent',
};

const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/i;
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;

/** Case-insensitive identity: GitHub treats owner and name without case. */
export function chatLinkKey(target: ChatLinkTarget): string {
  return `${target.kind}:${target.host.toLowerCase()}/${target.repo.toLowerCase()}#${target.number}`;
}
export function sameChatLinkTarget(a: ChatLinkTarget, b: ChatLinkTarget): boolean { return chatLinkKey(a) === chatLinkKey(b); }
export function chatLinkUrl(target: ChatLinkTarget): string {
  return `https://${target.host}/${target.repo}/${target.kind === 'pr' ? 'pull' : 'issues'}/${target.number}`;
}

/** Validates a target from outside (IPC, the old local store). Throws a plain sentence. */
export function normalizeChatLinkTarget(value: unknown): ChatLinkTarget {
  const input = (value ?? {}) as Record<string, unknown>;
  const kind = input.kind, host = typeof input.host === 'string' ? input.host.trim().toLowerCase() : '', repo = typeof input.repo === 'string' ? input.repo.trim() : '';
  const number = input.number;
  if (kind !== 'pr' && kind !== 'issue') throw new Error('Choose a pull request or an issue.');
  if (!HOST.test(host) || !REPO.test(repo) || repo.split('/').some(part => part === '.' || part === '..')) throw new Error('Use a pull request or issue URL.');
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1 || number > 1e9) throw new Error('Use a pull request or issue number.');
  return {kind, host, repo, number};
}

/** `https://github.com/o/r/pull/12` or `…/issues/12` (any https host, trailing path and query ignored). */
export function parseChatLinkUrl(url: string): ChatLinkTarget | null {
  const match = /^https:\/\/([^/\s?#]+)\/([\w.-]+)\/([\w.-]+)\/(pull|pulls|issues)\/([1-9]\d{0,8})(?:[/?#].*)?$/i.exec(url.trim());
  if (!match) return null;
  try { return normalizeChatLinkTarget({kind: match[4]!.toLowerCase() === 'issues' ? 'issue' : 'pr', host: match[1], repo: `${match[2]}/${match[3]}`, number: Number(match[5])}); }
  catch { return null; }
}

// ---------------------------------------------------------------------------
// Link pull request input: a URL, 123 or #123 (T3 resolveLinkPullRequestInput)

export interface LinkProject { host: string; repo: string }
export type ResolvedLinkInput = {link: ChatLinkTarget & {url: string}} | {error: string} | null;

/** null: not a pull request reference at all. `error`: a reference this chat cannot use, with the sentence to show. */
export function resolveLinkPullRequestInput(input: {reference: string; project: LinkProject | null; hasProject: (target: ChatLinkTarget) => boolean}): ResolvedLinkInput {
  const reference = input.reference.trim();
  if (!reference) return null;
  const url = parseChatLinkUrl(reference);
  if (url) {
    if (url.kind !== 'pr') return null;
    if (!input.hasProject(url)) return {error: `No folder in this chat can read ${url.host}/${url.repo}.`};
    return {link: {...url, url: chatLinkUrl(url)}};
  }
  const numberMatch = /^#?(\d+)$/.exec(reference);
  if (!numberMatch) return null;
  const number = Number(numberMatch[1]);
  if (!Number.isSafeInteger(number) || number < 1 || number > 1e9) return null;
  if (input.project === null) return {error: 'Paste the full pull request URL; this chat has no repository to resolve the number against.'};
  const link: ChatLinkTarget = {kind: 'pr', host: input.project.host, repo: input.project.repo, number};
  return {link: {...link, url: chatLinkUrl(link)}};
}

// ---------------------------------------------------------------------------
// Linked items sort (T3 LINKED_PULL_REQUEST_SORTS)

export const LINKED_SORTS = ['ready', 'blocked', 'updated', 'number'] as const;
export type LinkedSort = typeof LINKED_SORTS[number];
export const LINKED_SORT_LABELS: Record<LinkedSort, string> = {ready: 'Merge readiness', blocked: 'Blocked on me', updated: 'Recently updated', number: 'Number'};
/** The facts a row knows about its pull request, once the host answered. */
export interface LinkRankStatus { state: 'open' | 'closed' | 'merged'; isDraft: boolean; conflicting: boolean; checksState: 'passing' | 'failing' | 'pending' | null; reviewDecision: 'approved' | 'changes-requested' | null; updatedAt?: string }

export function pullRequestAuthorPriority(entry: LinkRankStatus): number {
  if (entry.state !== 'open') return 6;
  if (entry.conflicting) return 0;
  if (entry.reviewDecision === 'changes-requested') return 1;
  if (entry.checksState === 'failing') return 2;
  if (entry.isDraft) return 3;
  if (entry.checksState === 'passing' && entry.reviewDecision === 'approved') return 5;
  return 4;
}
export function pullRequestMergeReadinessTier(entry: LinkRankStatus): number {
  if (entry.conflicting) return 4;
  if (entry.state !== 'open') return 3;
  if (entry.isDraft) return 2;
  if (entry.checksState === 'passing' && entry.reviewDecision === 'approved') return 0;
  if (entry.checksState === 'passing') return 1;
  return 2;
}
const UNSYNCED: LinkRankStatus = {state: 'open', isDraft: false, conflicting: false, checksState: null, reviewDecision: null};

/** Sorts links for the Linked items list. `updated` uses the host's update time, then the time it was linked. Stable. */
export function sortLinks<T extends ChatLink>(links: readonly T[], sort: LinkedSort, statusOf: (link: T) => LinkRankStatus | null): T[] {
  const indexed = links.map((link, index) => ({link, index, status: statusOf(link) ?? UNSYNCED}));
  const repo = (link: T) => `${link.host}/${link.repo}`.toLowerCase();
  return indexed.sort((left, right) => {
    if (sort === 'number') return (repo(left.link) < repo(right.link) ? -1 : repo(left.link) > repo(right.link) ? 1 : 0) || left.link.number - right.link.number || left.index - right.index;
    if (sort === 'updated') {
      const a = left.status.updatedAt || left.link.addedAt, b = right.status.updatedAt || right.link.addedAt;
      return (a < b ? 1 : a > b ? -1 : 0) || left.index - right.index;
    }
    const rank = sort === 'blocked' ? pullRequestAuthorPriority : pullRequestMergeReadinessTier;
    return rank(left.status) - rank(right.status) || left.index - right.index;
  }).map(entry => entry.link);
}
