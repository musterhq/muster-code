/**
 * #1331 Issues screen: the list's data. One `github.issue.search` across the folders in scope, re-read every minute while
 * the window is active (a read: it never writes); Load more follows the cursors; the last page of each scope is kept on this
 * computer and shown dimmed until the first read answers. Resting on a row reads its issue ahead of the click.
 *
 * Portions derived from T3 Code (apps/web/src/state/issues.ts, packages/client-runtime/src/state/issues.ts and
 * apps/web/src/components/issue/useIssueIntentPrefetch.ts at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License.
 * See THIRD_PARTY_NOTICES.md.
 */
import {useCallback, useEffect, useRef, useState} from 'react';
import type {IssueRow, IssueSearchInput, IssueSearchResult} from '../../../shared/domains/github-protocol';
import {invoke} from '../../bridge';
import {startActiveInterval} from '../../windowActivity';
import {cleanIpcError} from '../resourceErrors';
import {INTENT_DELAY_MS} from '../pulls/usePullRequestList';
import {issueEntryKey} from './issueList.logic';

const POLL_MS = 60_000;
export const ISSUE_SNAPSHOT_KEY = 'muster.issues.snapshot.v1';
const SNAPSHOT_SCOPES = 8;
/** Past this many rows the list stops offering more: narrow the search instead. */
export const MAX_ISSUE_ROWS = 500;

export interface IssueListView {
  data: IssueSearchResult | null;
  /** The shown data is the saved snapshot of an earlier visit: dimmed until the first read answers. */
  stale: boolean;
  pending: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  /** The last Load more failed; the rows already shown stay. */
  moreError: string | null;
  /** Nothing could be read at all (the whole call failed). */
  error: string | null;
  refresh: () => void;
  /** Read again without the refresh spinner: after a write to one of the issues. */
  reload: () => void;
  loadMore: () => void;
}

type Query = Omit<IssueSearchInput, 'refresh' | 'cursors'>;
type Snapshot = Record<string, {at: number; data: IssueSearchResult}>;

function readSnapshot(key: string): IssueSearchResult | null {
  try {
    const hit = (JSON.parse(localStorage.getItem(ISSUE_SNAPSHOT_KEY) ?? '{}') as Snapshot)[key];
    return hit && Array.isArray(hit.data?.rows) && Array.isArray(hit.data?.trackers) ? hit.data : null;
  } catch { return null; }
}
function writeSnapshot(key: string, data: IssueSearchResult): void {
  try {
    const all = JSON.parse(localStorage.getItem(ISSUE_SNAPSHOT_KEY) ?? '{}') as Snapshot;
    // Only the first page: a snapshot is for first paint, not for keeping everything read.
    all[key] = {at: Date.now(), data: {...data, rows: data.rows.slice(0, 100)}};
    const kept = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, SNAPSHOT_SCOPES);
    localStorage.setItem(ISSUE_SNAPSHOT_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch { /* storage full or unavailable: no snapshot next time */ }
}

export function useIssueList(query: Query, enabled = true): IssueListView {
  const key = JSON.stringify(query);
  const [state, setState] = useState<{key: string; data: IssueSearchResult | null; stale: boolean; error: string | null}>(() => {
    const snapshot = readSnapshot(key);
    return {key, data: snapshot, stale: !!snapshot, error: null};
  });
  const [pending, setPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const ticket = useRef(0);
  const current = useRef(state);
  current.current = state;
  // A new scope starts from its own snapshot (or nothing), never from another scope's rows.
  if (state.key !== key) {
    const snapshot = readSnapshot(key);
    const next = {key, data: snapshot, stale: !!snapshot, error: null};
    current.current = next;
    setState(next);
  }
  const load = useCallback(async (refresh: boolean, manual: boolean) => {
    if (!enabled) return;
    const mine = ++ticket.current;
    setPending(true);
    if (manual) setRefreshing(true);
    try {
      const data = await invoke('github.issue.search', {...query, refresh});
      if (mine !== ticket.current) return;
      setState({key, data, stale: false, error: null});
      setMoreError(null);
      if (!data.errors.length) writeSnapshot(key, data);
    } catch (cause) {
      if (mine !== ticket.current) return;
      // A failed refresh keeps the rows already shown; the banner says what failed.
      setState(previous => ({...previous, key, error: cleanIpcError(cause)}));
    } finally {
      if (mine === ticket.current) { setPending(false); setRefreshing(false); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names the whole query
  }, [key, enabled]);
  useEffect(() => {
    if (!enabled) return;
    void load(false, false);
    return startActiveInterval(() => void load(true, false), POLL_MS);
  }, [load, enabled]);
  const refresh = useCallback(() => void load(true, true), [load]);
  const reload = useCallback(() => void load(true, false), [load]);
  const loadMore = useCallback(() => {
    const held = current.current.data;
    if (!held || !Object.keys(held.cursors).length || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    const mine = ticket.current;
    invoke('github.issue.search', {...query, cursors: held.cursors}).then(more => {
      if (mine !== ticket.current) return;
      const seen = new Set(held.rows.map(issueEntryKey));
      const rows: IssueRow[] = [...held.rows, ...more.rows.filter(row => !seen.has(issueEntryKey(row)))];
      // Repositories that failed this page keep their cursor, so Retry asks for the same page again.
      const failed = new Set(more.errors.map(error => error.repository).filter(Boolean));
      const cursors = {...more.cursors, ...Object.fromEntries(Object.entries(held.cursors).filter(([repository]) => failed.has(repository)))};
      setState({key, data: {...held, rows, cursors}, stale: false, error: null});
      if (more.errors.length) setMoreError(more.errors[0]!.message || 'The next page failed.');
    }, cause => { if (mine === ticket.current) setMoreError(cleanIpcError(cause) || 'The next page failed.'); })
      .finally(() => setLoadingMore(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names the whole query
  }, [key, loadingMore]);
  const shown = state.key === key ? state : {data: null, stale: false, error: null};
  return {data: shown.data, stale: shown.stale, error: shown.error, pending, refreshing, loadingMore, moreError, refresh, reload, loadMore};
}

/**
 * Reads the issue a row's panel will ask for once the pointer or focus rests on it for 150 ms, so the click paints from the
 * runtime's cache. A row restored from the snapshot loads nothing ahead: its issue may have changed since.
 */
export function useIssueIntentPrefetch(isListed: (row: IssueRow) => boolean) {
  const [target, setTarget] = useState<IssueRow | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const listed = target !== null && isListed(target);
  if (target !== null && !listed) setTarget(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const fetched = useRef(new Set<string>());
  useEffect(() => {
    if (!target) return;
    const id = `${target.folderId} ${target.number}`;
    if (fetched.current.has(id)) return;
    fetched.current.add(id);
    void invoke('github.issue.get', {folderId: target.folderId, number: target.number}).catch(() => fetched.current.delete(id));
  }, [target]);
  return useCallback((next: IssueRow | null) => {
    clearTimeout(timer.current);
    if (next === null) { setTarget(null); return; }
    timer.current = setTimeout(() => setTarget(next), INTENT_DELAY_MS);
  }, []);
}
