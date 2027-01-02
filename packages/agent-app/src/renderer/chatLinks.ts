/**
 * #1331: a chat's links to pull requests and issues, kept by the runtime on the chat record (`chat.links.*`). This module
 * adds what the renderer needs on top: the live state of each linked item (read through the chat's folder whose
 * repository matches), a slow poll while the window is active, the one-time import of the old local store, and the
 * follow-a-reply rule. It replaces the renderer-only `chatPulls.ts` (one PR per chat in localStorage).
 */
import {useEffect, useSyncExternalStore} from 'react';
import {invoke} from './bridge.ts';
import {startActiveInterval} from './windowActivity.ts';
import type {GitHubChecks, GitHubIssueSummary, GitHubPullRequest, GitHubRepo} from '../shared/domains/github-protocol.ts';
import {chatLinkKey, parseChatLinkUrl, type ChatLink, type ChatLinkSource, type ChatLinkTarget, type LegacyChatPull, type LinkRankStatus} from '../shared/chat-links.ts';

export const LEGACY_CHAT_PULLS_KEY = 'muster.chatPulls.v1';

// ---------------------------------------------------------------------------
// Writes

export async function linkChat(chatId: string, link: string | ChatLinkTarget, source: ChatLinkSource): Promise<{link: ChatLink; added: boolean}> {
  return invoke('chat.links.add', typeof link === 'string' ? {chatId, url: link, source} : {chatId, target: link, source});
}
export async function unlinkChat(chatId: string, target: ChatLinkTarget): Promise<boolean> {
  return (await invoke('chat.links.remove', {chatId, target: {kind: target.kind, host: target.host, repo: target.repo, number: target.number}})).removed;
}

/** The create form opened this pull request from the chat: linked as `created`, its state shared at once. */
export function linkCreatedPull(chatId: string, folderId: string, pr: GitHubPullRequest): Promise<unknown> {
  updateLinkedPulls(folderId, pr);
  return linkChat(chatId, pr.url, 'created').catch(() => undefined);
}
/** The person opened a pull request link from the chat (a reply link, the log): linked as theirs. */
export function linkOpenedPull(chatId: string, url: string): Promise<unknown> {
  return linkChat(chatId, url, 'user').catch(() => undefined);
}

/** Once per profile: hand the old renderer-only links to the runtime, then forget them here. A failed import keeps the
 *  entries for the next start. */
export async function migrateChatPulls(): Promise<number> {
  let raw: string | null = null;
  try { raw = localStorage.getItem(LEGACY_CHAT_PULLS_KEY); } catch { return 0; }
  if (raw === null) return 0;
  let entries: LegacyChatPull[] = [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) entries = parsed.filter((entry): entry is LegacyChatPull => !!entry && typeof entry === 'object' && typeof (entry as LegacyChatPull).chatId === 'string' && typeof (entry as LegacyChatPull).url === 'string')
      .map(entry => ({chatId: entry.chatId, url: entry.url, ...(typeof entry.folderId === 'string' ? {folderId: entry.folderId} : {}), ...(typeof entry.number === 'number' ? {number: entry.number} : {})}));
  } catch { /* unreadable: nothing to import */ }
  const {added} = entries.length ? await invoke('chat.links.migrate', {entries}) : {added: 0};
  try { localStorage.removeItem(LEGACY_CHAT_PULLS_KEY); } catch { /* session only */ }
  return added;
}

// ---------------------------------------------------------------------------
// Which folder reads a link

const repos = new Map<string, Promise<GitHubRepo | null>>();
function repoOf(folderId: string): Promise<GitHubRepo | null> {
  let pending = repos.get(folderId);
  if (!pending) {
    pending = invoke('github.repo', {folderId}).then(repo => repo.forge && repo.forge !== 'github' ? null : repo, () => { setTimeout(() => repos.delete(folderId), 60_000); return null; });
    repos.set(folderId, pending);
  }
  return pending;
}
const hostOf = (url: string) => { try { return new URL(url).host.toLowerCase(); } catch { return 'github.com'; } };
/** The first folder (in order) whose GitHub repository is the link's. */
export async function folderForLink(target: Pick<ChatLinkTarget, 'host' | 'repo'>, folderIds: readonly string[]): Promise<string | null> {
  for (const folderId of folderIds) {
    const repo = await repoOf(folderId);
    if (repo && repo.nameWithOwner.toLowerCase() === target.repo.toLowerCase() && hostOf(repo.url || 'https://github.com') === target.host.toLowerCase()) return folderId;
  }
  return null;
}
/** The repository a bare `#123` resolves against: the chat's first GitHub folder. */
export async function projectForFolders(folderIds: readonly string[]): Promise<{host: string; repo: string; folderId: string}[]> {
  const found: {host: string; repo: string; folderId: string}[] = [];
  for (const folderId of folderIds) {
    const repo = await repoOf(folderId);
    if (repo) found.push({host: hostOf(repo.url || 'https://github.com'), repo: repo.nameWithOwner, folderId});
  }
  return found;
}

// ---------------------------------------------------------------------------
// Live state of linked items

export interface LinkedItemState {
  phase: 'loading' | 'ready' | 'unavailable';
  folderId?: string;
  pr?: GitHubPullRequest;
  checks?: GitHubChecks['summary'];
  issue?: GitHubIssueSummary;
  error?: string;
  syncedAt?: string;
}
const items = new Map<string, LinkedItemState>();
const listeners = new Set<() => void>();
const inFlight = new Map<string, Promise<void>>();
let version = 0;
const publish = (key: string, value: LinkedItemState) => { items.set(key, value); version++; listeners.forEach(listener => listener()); };
const itemKey = (target: ChatLinkTarget) => chatLinkKey(target);

export function readLinkedItem(target: ChatLinkTarget, folderIds: readonly string[], refresh = false): Promise<void> {
  const key = itemKey(target);
  const running = inFlight.get(key);
  if (running) return running;
  const previous = items.get(key);
  const pending = (async () => {
    const folderId = await folderForLink(target, folderIds);
    if (!folderId) { publish(key, {phase: 'unavailable', error: 'No folder in this chat reads this repository.'}); return; }
    try {
      if (target.kind === 'pr') {
        const pr = await invoke('github.pr.get', {folderId, number: target.number, refresh});
        let checks = previous?.checks;
        if (pr.state === 'open') checks = await invoke('github.pr.checks', {folderId, number: target.number, refresh}).then(value => value?.summary ?? previous?.checks, () => previous?.checks);
        publish(key, {phase: 'ready', folderId, pr, ...(checks ? {checks} : {}), syncedAt: new Date().toISOString()});
      } else {
        const issue = await invoke('github.issue.summary', {folderId, number: target.number, refresh});
        publish(key, {phase: 'ready', folderId, issue, syncedAt: new Date().toISOString()});
      }
    } catch (cause) {
      // Keep the last confirmed state while offline.
      if (previous?.phase === 'ready') return;
      publish(key, {phase: 'unavailable', folderId, error: cause instanceof Error ? cause.message : String(cause)});
    }
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, pending);
  return pending;
}
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
const LOADING: LinkedItemState = {phase: 'loading'};
/** The linked item's live state; reads it on first use. */
export function useLinkedItem(target: ChatLinkTarget | undefined, folderIds: readonly string[]): LinkedItemState {
  const key = target ? itemKey(target) : '';
  const value = useSyncExternalStore(subscribe, () => (key ? items.get(key) : undefined) ?? LOADING);
  const folders = folderIds.join('\n');
  useEffect(() => { if (target && !items.has(key)) void readLinkedItem(target, folderIds); }, [key, folders]);
  return value;
}
/** Subscribes to every item (the Linked items footer and sort read many). */
export function useLinkedItems(): ReadonlyMap<string, LinkedItemState> {
  useSyncExternalStore(subscribe, () => version);
  return items;
}
export function linkedItemState(target: ChatLinkTarget): LinkedItemState | undefined { return items.get(itemKey(target)); }

/** A PR view that just read its pull request shares it with linked rows (no second read). */
export function updateLinkedPulls(folderId: string, pr: GitHubPullRequest): void {
  const target = parseChatLinkUrl(pr.url);
  if (!target) return;
  const key = itemKey(target), previous = items.get(key);
  if (previous?.pr && previous.pr.state === pr.state && previous.pr.draft === pr.draft && previous.pr.title === pr.title && previous.pr.updatedAt === pr.updatedAt) return;
  publish(key, {...previous, phase: 'ready', folderId, pr, syncedAt: new Date().toISOString()});
}

/** The facts the Linked items sorts rank by (null until the host answered). */
export function rankStatus(state: LinkedItemState | undefined): LinkRankStatus | null {
  const pr = state?.pr;
  if (!pr) return null;
  const checks = state?.checks;
  return {
    state: pr.state, isDraft: pr.draft, conflicting: pr.mergeable === false || pr.mergeableState === 'dirty',
    checksState: !checks || checks.passed + checks.failed + checks.pending === 0 ? null : checks.failed ? 'failing' : checks.pending ? 'pending' : 'passing',
    reviewDecision: null, updatedAt: pr.updatedAt,
  };
}

/** Re-reads linked open items every minute while the window is active, and on focus. `watched` lists what is shown. */
export function observeChatLinks(watched: () => {link: ChatLink; folderIds: readonly string[]}[]): () => void {
  const refresh = () => {
    for (const {link, folderIds} of watched().slice(0, 60)) {
      const state = items.get(itemKey(link));
      if (state?.pr?.state === 'merged' || state?.phase === 'unavailable') continue;
      void readLinkedItem(link, folderIds, true);
    }
  };
  refresh();
  const stop = startActiveInterval(refresh, 60_000);
  window.addEventListener('focus', refresh);
  return () => { stop(); window.removeEventListener('focus', refresh); };
}

// ---------------------------------------------------------------------------
// Following a reply

const PULL_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d{0,8}(?=[\s)\]>]|[.,;:!](?:\s|$)|$)/gi;
const FOLLOWED_KEY = 'muster.chatLinks.followed.v1';
let followed: string[] | null = null;
/** Each reply is followed at most once, so unlinking what the agent linked sticks. */
function alreadyFollowed(replyId: string): boolean {
  if (followed === null) { try { const saved = JSON.parse(localStorage.getItem(FOLLOWED_KEY) ?? '[]') as unknown; followed = Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []; } catch { followed = []; } }
  if (followed.includes(replyId)) return true;
  followed = [...followed, replyId].slice(-200);
  try { localStorage.setItem(FOLLOWED_KEY, JSON.stringify(followed)); } catch { /* session only */ }
  return false;
}

/** A single unambiguous pull request link in the latest reply is linked to the chat as the agent's, once the chat's folder
 *  verifies it is that repository. Never inferred from the folder's current branch. */
export function followReplyPull(chatId: string, folderId: string, text: string, linked: readonly ChatLink[] = [], replyId?: string): (() => void) | undefined {
  const urls = new Set(text.match(PULL_URL));
  const [url] = urls;
  if (urls.size !== 1 || !url) return;
  const target = parseChatLinkUrl(url);
  if (!target || linked.some(link => chatLinkKey(link) === chatLinkKey(target))) return;
  let live = true;
  void folderForLink(target, [folderId]).then(found => {
    if (!live || !found || (replyId && alreadyFollowed(replyId))) return;
    void linkChat(chatId, target, 'agent').catch(() => undefined);
  });
  return () => { live = false; };
}
