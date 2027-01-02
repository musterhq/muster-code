/**
 * Watching pull requests (moved here from the Git tab's pull request log for #1331). A watch follows one pull request
 * with the bell and keeps what was observed each time it was read: state, head, checks and reviews. Only observed state
 * is stored, never descriptions, comments or credentials. Storage keys are unchanged, so existing watches carry over.
 */
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {GitHubChecks, GitHubConversation, GitHubPullRequest, PullRequestRow} from '../../../shared/domains/github-protocol';
import {invoke} from '../../bridge';

export interface Observation {at: string; sha: string; state: string; checks: string; reviews: string}
export interface Watch {number: number; entries: Observation[]}
export const MAX_WATCHES = 8, MAX_ENTRIES = 40;
export const WATCH_PREFIX = 'muster.pull-watches.v1:';
export const watchKey = (folderId: string, repo: string) => `${WATCH_PREFIX}${folderId}:${repo}`;
/** One pull request, whatever folder it was watched through. */
export const watchIdentity = (entry: {repository: string; number: number}) => `${entry.repository.toLowerCase()}#${entry.number}`;

export function readWatches(key: string): Watch[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter(w => Number.isSafeInteger(w?.number) && w.number > 0 && Array.isArray(w.entries) &&
      w.entries.every((e: Observation) => e && [e.at, e.sha, e.state, e.checks, e.reviews].every(field => typeof field === 'string'))).slice(0, MAX_WATCHES);
  } catch { return []; }
}
export function checksLabel(checks: GitHubChecks, sha: string): string {
  if (!sha || checks.headSha !== sha) return 'Checks updating';
  const {passed, failed, pending, skipped} = checks.summary;
  return [failed && `${failed} failed`, pending && `${pending} pending`, passed && `${passed} passed`, skipped && `${skipped} skipped`].filter(Boolean).join(', ') || 'No checks reported';
}
export function reviewsLabel(conversation: GitHubConversation): string {
  const latest = new Map<string, string>();
  for (const review of [...conversation.reviews].sort((a, b) => (a.submittedAt ?? '').localeCompare(b.submittedAt ?? ''))) {
    const state = review.state.toUpperCase();
    if (state === 'APPROVED' || state === 'CHANGES_REQUESTED' || state === 'DISMISSED') latest.set(review.author, state);
  }
  const votes = [...latest.values()];
  const requests = votes.filter(s => s === 'CHANGES_REQUESTED').length;
  const approvals = votes.filter(s => s === 'APPROVED').length;
  return [requests && `${requests} requested changes`, approvals && `${approvals} approved`, conversation.comments.length && `${conversation.comments.length} comments`].filter(Boolean).join(', ') || 'No review decisions';
}
export const stateOf = (item: {state: string; draft?: boolean; isDraft?: boolean}) => item.state === 'merged' ? 'Merged' : item.state === 'closed' ? 'Closed' : (item.draft ?? item.isDraft) ? 'Draft' : 'Open';

/** A row for a watched pull request the search has not listed (another state, another page), from its own read. */
export function watchedRow(folderId: string, repository: string, pr: GitHubPullRequest, checks?: GitHubChecks): PullRequestRow {
  const summary = checks && checks.headSha === pr.headSha ? checks.summary : undefined;
  const checksState = !summary || !checks?.items.length ? undefined : summary.failed ? 'failing' as const : summary.pending ? 'pending' as const : 'passing' as const;
  let host = 'github.com';
  try { host = new URL(pr.url).host.toLowerCase(); } catch { /* keep github.com */ }
  return {
    folderId, host, repository, number: pr.number, title: pr.title, url: pr.url, state: pr.state, isDraft: pr.draft,
    ...(pr.mergeableState === 'dirty' || pr.mergeable === false ? {mergeability: 'conflicting' as const} : pr.mergeable ? {mergeability: 'mergeable' as const} : {}),
    ...(checksState ? {checksState} : {}),
    createdAt: pr.createdAt, updatedAt: pr.updatedAt, additions: pr.additions, deletions: pr.deletions,
    author: pr.author ? {login: pr.author, avatarUrl: null} : null, labels: (pr.labels ?? []).map(name => ({name, color: null})),
    viewerReviewRequested: false, viewerDidAuthor: false, headBranch: pr.headRef, baseBranch: pr.baseRef,
  };
}

interface WatchList {key: string; folderId: string; repo: string; watches: Watch[]}
function scan(folderIds: ReadonlySet<string>): WatchList[] {
  const out: WatchList[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(WATCH_PREFIX)) continue;
      const rest = key.slice(WATCH_PREFIX.length), at = rest.indexOf(':');
      const folderId = rest.slice(0, at), repo = rest.slice(at + 1);
      if (at > 0 && repo && folderIds.has(folderId)) out.push({key, folderId, repo, watches: readWatches(key)});
    }
  } catch { /* storage unavailable: no watches */ }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * The watches of the folders in scope, the rows read for them, and their observation history. `revision` re-reads every
 * watched pull request (the list's refresh and its minute poll).
 */
export function usePullWatches(folderIds: readonly string[], revision: number) {
  const scope = useMemo(() => new Set(folderIds), [folderIds.join('\n')]);
  const [lists, setLists] = useState<WatchList[]>(() => scan(scope));
  const [extra, setExtra] = useState<Record<string, PullRequestRow>>({});
  const [failed, setFailed] = useState<string[]>([]);
  const [saveError, setSaveError] = useState(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => setLists(scan(scope)), [scope]);
  const write = useCallback((next: WatchList[]) => {
    setLists(next);
    let ok = true;
    for (const list of next) { try { localStorage.setItem(list.key, JSON.stringify(list.watches)); } catch { ok = false; } }
    setSaveError(!ok);
  }, []);
  const find = useCallback((entry: {repository: string; number: number}) => lists.find(list => list.repo.toLowerCase() === entry.repository.toLowerCase() && list.watches.some(w => w.number === entry.number)), [lists]);
  const watched = useMemo(() => new Set(lists.flatMap(list => list.watches.map(w => watchIdentity({repository: list.repo, number: w.number})))), [lists]);
  const full = useCallback((entry: {folderId: string; repository: string}) => (lists.find(list => list.key === watchKey(entry.folderId, entry.repository))?.watches.length ?? 0) >= MAX_WATCHES, [lists]);
  const toggle = useCallback((entry: {folderId: string; repository: string; number: number}) => {
    const held = find(entry);
    if (held) { write(lists.map(list => list === held ? {...list, watches: list.watches.filter(w => w.number !== entry.number)} : list)); return; }
    const key = watchKey(entry.folderId, entry.repository);
    const list = lists.find(candidate => candidate.key === key) ?? {key, folderId: entry.folderId, repo: entry.repository, watches: []};
    if (list.watches.length >= MAX_WATCHES) return;
    const next = {...list, watches: [{number: entry.number, entries: []}, ...list.watches]};
    write([...lists.filter(candidate => candidate.key !== key), next].sort((a, b) => a.key.localeCompare(b.key)));
  }, [find, lists, write]);
  const history = useCallback((entry: {repository: string; number: number}) => find(entry)?.watches.find(w => w.number === entry.number), [find]);

  const targets = lists.flatMap(list => list.watches.map(w => `${list.key}\n${w.number}`)).join(',');
  useEffect(() => {
    let current = true;
    void (async () => {
      for (const target of targets.split(',').filter(Boolean)) {
        const [key, n] = target.split('\n');
        const list = lists.find(candidate => candidate.key === key);
        const number = Number(n);
        if (!list || !current || !live.current) return;
        const id = watchIdentity({repository: list.repo, number});
        try {
          const input = {folderId: list.folderId, number, refresh: true};
          const pr = await invoke('github.pr.get', input);
          if (!current) return;
          const [checks, reviews] = await Promise.allSettled([invoke('github.pr.checks', input), invoke('github.pr.conversation', input)]);
          if (!current) return;
          setExtra(old => ({...old, [id]: watchedRow(list.folderId, list.repo, pr, checks.status === 'fulfilled' ? checks.value : undefined)}));
          setFailed(old => old.filter(item => item !== id));
          const entry: Observation = {at: new Date().toISOString(), sha: pr.headSha, state: stateOf(pr),
            checks: checks.status === 'fulfilled' ? checksLabel(checks.value, pr.headSha) : 'Checks unavailable',
            reviews: reviews.status === 'fulfilled' ? reviewsLabel(reviews.value) : 'Reviews unavailable'};
          setLists(old => {
            const next = old.map(candidate => candidate.key !== key ? candidate : {...candidate, watches: candidate.watches.map(w => {
              if (w.number !== number) return w;
              const last = w.entries[0];
              if (last && last.sha === entry.sha && last.state === entry.state && last.checks === entry.checks && last.reviews === entry.reviews) return w;
              return {number, entries: [entry, ...w.entries].slice(0, MAX_ENTRIES)};
            })});
            const changed = next.find(candidate => candidate.key === key);
            try { if (changed) localStorage.setItem(key!, JSON.stringify(changed.watches)); setSaveError(false); } catch { setSaveError(true); }
            return next;
          });
        } catch { if (current) setFailed(old => old.includes(id) ? old : [...old, id]); }
      }
    })();
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read on a new watch or a refresh, not on each observation
  }, [targets, revision]);

  /** Watched pull requests that the search did not list, as rows from their own reads (or placeholders while reading). */
  const missing = useCallback((listed: ReadonlySet<string>) => lists.flatMap(list => list.watches
    .filter(w => !listed.has(watchIdentity({repository: list.repo, number: w.number})))
    .map(w => ({folderId: list.folderId, repository: list.repo, number: w.number, row: extra[watchIdentity({repository: list.repo, number: w.number})]}))), [lists, extra]);
  return {watched, toggle, history, full, missing, failed: new Set(failed), saveError, count: watched.size};
}
