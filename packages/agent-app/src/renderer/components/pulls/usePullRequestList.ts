/**
 * #1331 Pull requests screen: the list's data. One `github.pr.search` across the folders in scope, re-read every minute
 * while the window is active; Load more follows the cursors; the last page of each scope is kept on this computer and
 * shown dimmed until the first read answers. Hover intent prefetches a row's detail. Ported from an MIT-licensed
 * upstream (see THIRD_PARTY_NOTICES.md): the search debounce, the intent delay and the snapshot restore; Muster's IPC
 * replaces the upstream's server RPC and atoms.
 */
import {useCallback, useEffect, useRef, useState} from 'react';
import type {PullRequestRow, PullRequestSearchInput, PullRequestSearchResult} from '../../../shared/domains/github-protocol';
import {invoke} from '../../bridge';
import {startActiveInterval} from '../../windowActivity';
import {cleanIpcError} from '../resourceErrors';

export const SEARCH_DEBOUNCE_MS = 250;
export const INTENT_DELAY_MS = 150;
const POLL_MS = 60_000;
export const SNAPSHOT_KEY = 'muster.pulls.snapshot.v1';
const SNAPSHOT_SCOPES = 8;
/** Narrow your search after this many rows: past it the list stops offering more. */
export const MAX_ROWS = 500;

export interface PullRequestListView {
  data: PullRequestSearchResult | null;
  /** The shown data is the saved snapshot of an earlier visit: dimmed until the first read answers. */
  stale: boolean;
  pending: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  /** Nothing could be read at all (the whole call failed). */
  error: string | null;
  refresh: () => void;
  loadMore: () => void;
  /** Bumps on every answered read, so dependants (watches) re-read with it. */
  revision: number;
}

type Query = Omit<PullRequestSearchInput, 'refresh' | 'cursors'>;
const scopeKey = (query: Query) => JSON.stringify(query);

function readSnapshot(key: string): PullRequestSearchResult | null {
  try {
    const all = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? '{}') as Record<string, {at: number; data: PullRequestSearchResult}>;
    const hit = all[key];
    return hit && Array.isArray(hit.data?.rows) ? hit.data : null;
  } catch { return null; }
}
function writeSnapshot(key: string, data: PullRequestSearchResult): void {
  try {
    const all = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? '{}') as Record<string, {at: number; data: PullRequestSearchResult}>;
    // Only the first page: a snapshot is for first paint, not for keeping everything read.
    all[key] = {at: Date.now(), data: {...data, rows: data.rows.slice(0, 99)}};
    const kept = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, SNAPSHOT_SCOPES);
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch { /* storage full or unavailable: no snapshot next time */ }
}

export function usePullRequestList(query: Query, enabled = true): PullRequestListView {
  const key = scopeKey(query);
  const [state, setState] = useState<{key: string; data: PullRequestSearchResult | null; stale: boolean; error: string | null}>(() => {
    const snapshot = readSnapshot(key);
    return {key, data: snapshot, stale: !!snapshot, error: null};
  });
  const [pending, setPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [revision, setRevision] = useState(0);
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
      const data = await invoke('github.pr.search', {...query, refresh});
      if (mine !== ticket.current) return;
      setState({key, data, stale: false, error: null});
      if (!data.errors.length) writeSnapshot(key, data);
      setRevision(value => value + 1);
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
  const loadMore = useCallback(() => {
    const held = current.current.data;
    if (!held || !Object.keys(held.cursors).length || loadingMore) return;
    setLoadingMore(true);
    const mine = ticket.current;
    invoke('github.pr.search', {...query, cursors: held.cursors}).then(more => {
      if (mine !== ticket.current) return;
      const seen = new Set(held.rows.map(row => `${row.host} ${row.repository} ${row.number}`));
      const rows: PullRequestRow[] = [...held.rows, ...more.rows.filter(row => !seen.has(`${row.host} ${row.repository} ${row.number}`))];
      setState({key, data: {...held, rows, cursors: more.cursors, errors: [...held.errors, ...more.errors]}, stale: false, error: null});
    }, cause => { if (mine === ticket.current) setState(previous => ({...previous, error: cleanIpcError(cause)})); })
      .finally(() => setLoadingMore(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names the whole query
  }, [key, loadingMore]);
  const shown = state.key === key ? state : {data: null, stale: false, error: null};
  return {data: shown.data, stale: shown.stale, error: shown.error, pending, refreshing, loadingMore, refresh, loadMore, revision};
}

/** The typed search, committed after a pause (or at once on Enter), so each keystroke does not start a read. */
export function useDebouncedSearch(initial: string, onCommit: (value: string) => void) {
  const [value, setValue] = useState(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = useCallback((next: string) => {
    setValue(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => commit.current(next.trim()), SEARCH_DEBOUNCE_MS);
  }, []);
  const submit = useCallback((next: string) => {
    clearTimeout(timer.current);
    setValue(next);
    commit.current(next.trim());
  }, []);
  return {value, change, submit, set: setValue};
}

/**
 * Reads the detail a row's pane will ask for once the pointer or focus rests on it for 150 ms, so the click paints from
 * the runtime's cache. Only the pull request itself: checks, files and the conversation wait for the click.
 */
export function usePullRequestIntentPrefetch(isListed: (row: PullRequestRow) => boolean) {
  const [target, setTarget] = useState<PullRequestRow | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A removed row fires no leave event.
  const listed = target !== null && isListed(target);
  if (target !== null && !listed) setTarget(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const fetched = useRef(new Set<string>());
  useEffect(() => {
    if (!target) return;
    const id = `${target.folderId} ${target.number}`;
    if (fetched.current.has(id)) return;
    fetched.current.add(id);
    void invoke('github.pr.get', {folderId: target.folderId, number: target.number}).catch(() => fetched.current.delete(id));
  }, [target]);
  return useCallback((next: PullRequestRow | null) => {
    clearTimeout(timer.current);
    if (next === null) { setTarget(null); return; }
    timer.current = setTimeout(() => setTarget(next), INTENT_DELAY_MS);
  }, []);
}
