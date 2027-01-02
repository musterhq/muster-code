/**
 * #1331 Pull requests screen: every folder's pull requests in one list, with the selected one open on the right. Search,
 * sort, filters, saved views, grouping, the status word, hover prefetch and the empty, loading and error states are
 * ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md). Adapted for Muster: its store and IPC instead of
 * routes and server RPC, folders instead of projects, and the Watching list kept as an involvement.
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {PullRequestRow} from '../../../shared/domains/github-protocol';
import {device} from '../../../shared/device-noun';
import {useStoreSelector} from '../../useStore';
import {getState, openAppSettings, pickFolder} from '../../store';
import {
  collectPullRequestListFacets, filterPullRequestsByInvolvement, matchesPullRequestFilters, narrowPullRequestsToState, pullRequestEntryKey,
  pullRequestGroups, rankPullRequestMatches, sortPullRequestGroups, type PullRequestListSort,
} from './pullRequestList.logic';
import {listFilters, readPullRequestListPreferences, writePullRequestListPreferences, type PullRequestListPreferences} from './pullRequestListPreferences';
import {usePullRequestIntentPrefetch, usePullRequestList, useDebouncedSearch, MAX_ROWS} from './usePullRequestList';
import {usePullWatches, watchIdentity} from './watches';
import {PullRequestsColumn} from './PullRequestsColumn';
import {PullRequestFiltersMenu, PullRequestHostMenu, PullRequestSearchInput, PullRequestSortMenu} from './PullRequestListFilters';
import {SavedViewsMenu} from './SavedViewsMenu';
import {PullRequestListGroups} from './PullRequestListGroups';
import {PullRequestListGhost} from './PullRequestGhosts';
import {PullRequestListBanner, PullRequestListEmptyState, PullRequestsUnavailableState, PullRequestWatchingEmpty} from './PullRequestListEmptyState';
import {PullRequestDetailSlot} from './PullRequestDetailSlot';
import './pulls.css';

const AUTH = /gh auth login|credential|sign in|signed in|glab auth/i;

export function PullRequestsScreen(): React.ReactElement {
  const folders = useStoreSelector(state => state.snapshot?.folders ?? []);
  const requestedFolder = useStoreSelector(state => state.pullsFolderId);
  const request = useStoreSelector(state => state.pullsRequest);
  const active = useStoreSelector(state => state.screen === 'pulls');
  const [preferences, setPreferencesState] = useState<PullRequestListPreferences>(() => {
    const saved = readPullRequestListPreferences();
    const folderId = getState().pullsFolderId;
    return folderId ? {...saved, folderId} : {...saved, folderId: undefined};
  });
  const setPreferences = useCallback((next: PullRequestListPreferences) => { setPreferencesState(next); writePullRequestListPreferences(next); }, []);
  // The Git tab's Pull requests button opens the screen on its folder; the sidebar opens it on every folder.
  const lastRequest = useRef(request);
  useEffect(() => {
    if (request === lastRequest.current) return;
    lastRequest.current = request;
    setPreferencesState(previous => ({...previous, folderId: requestedFolder}));
  }, [request, requestedFolder]);
  const folderIds = useMemo(() => {
    const known = folders.map(folder => folder.id);
    return preferences.folderId && known.includes(preferences.folderId) ? [preferences.folderId] : known;
  }, [folders, preferences.folderId]);
  const scopeFolder = preferences.folderId ? folders.find(folder => folder.id === preferences.folderId) : undefined;

  const search = useDebouncedSearch(preferences.q ?? '', q => setPreferencesState(previous => {
    const next = {...previous, q: q || undefined};
    writePullRequestListPreferences(next);
    return next;
  }));
  const q = preferences.q ?? '';
  const filters = useMemo(() => listFilters(preferences), [preferences]);
  const list = usePullRequestList({folderIds, state: preferences.state, involvement: preferences.involvement, ...(q ? {q} : {}), filters, first: 99}, folderIds.length > 0);
  const watches = usePullWatches(folders.map(folder => folder.id), list.revision);
  const [host, setHost] = useState<string>();
  const searchRef = useRef<HTMLInputElement | null>(null);

  const data = list.data;
  const viewers = data?.viewers ?? {};
  const watching = preferences.involvement === 'watching';
  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    const scoped = all.filter(row => host === undefined || row.host === host);
    if (watching) {
      const watchedRows = filterPullRequestsByInvolvement(scoped, viewers, 'watching', watches.watched);
      const listed = new Set(watchedRows.map(watchIdentity));
      // Watched pull requests in another state or past the first page come from their own reads.
      const others = watches.missing(listed).flatMap(item => item.row ? [item.row] : []).filter(row => host === undefined || row.host === host);
      return [...watchedRows, ...others];
    }
    // The host applies these already; a snapshot, an open-only host or a just-changed filter is checked here too.
    return filterPullRequestsByInvolvement(narrowPullRequestsToState(scoped, preferences.state).filter(row => matchesPullRequestFilters(row, filters)), viewers, preferences.involvement);
  }, [data, host, watching, watches.watched, watches.missing, viewers, preferences.state, preferences.involvement, filters]);
  const sort: PullRequestListSort = preferences.sort ?? 'ready';
  const groups = useMemo(() => sortPullRequestGroups(pullRequestGroups(rankPullRequestMatches(rows, q), viewers, preferences.involvement), sort, q, preferences.involvement), [rows, q, viewers, preferences.involvement, sort]);
  const facets = useMemo(() => collectPullRequestListFacets(data?.rows ?? [], preferences.state), [data, preferences.state]);
  const hosts = useMemo(() => [...new Set((data?.rows ?? []).map(row => row.host))].sort(), [data]);
  const shownKeys = useMemo(() => new Set(groups.flatMap(group => group.entries.map(pullRequestEntryKey))), [groups]);
  const setIntent = usePullRequestIntentPrefetch(row => shownKeys.has(pullRequestEntryKey(row)));

  const [selected, setSelected] = useState<PullRequestRow | null>(null);
  const [maximized, setMaximized] = useState(false);
  const selectedKey = selected ? pullRequestEntryKey(selected) : null;
  const folderName = (id?: string) => folders.find(folder => folder.id === id)?.name;
  const listErrors = (data?.errors ?? []).map(error => ({message: `${error.repository ?? folderName(error.folderId) ?? 'A folder'}: ${error.message}`}));
  const allErrors = list.error ? [{message: list.error}, ...listErrors] : listErrors;
  const authFailure = allErrors.some(error => AUTH.test(error.message));
  const openSettings = authFailure ? () => openAppSettings('integrations') : undefined;
  const filtered = preferences.state !== 'open' || preferences.involvement !== 'all' || !!preferences.folderId || !!host || Object.keys(filters).length > 0;
  const total = groups.reduce((sum, group) => sum + group.entries.length, 0);
  const canLoadMore = !!data && Object.keys(data.cursors).length > 0 && (data.rows.length < MAX_ROWS);
  const searching = q.length > 0 && list.pending && (list.stale || !data);
  const clearSearch = () => { search.submit(''); searchRef.current?.focus(); };
  const addFolder = () => { void pickFolder(); };

  let body: React.ReactNode;
  if (folders.length === 0) {
    body = <PullRequestListEmptyState query="" filtered={false} searching={false} listErrors={[]} hasFolders={false} canLoadMore={false} loadingMore={false} refreshing={false}
      onClearQuery={clearSearch} onLoadMore={list.loadMore} onRefresh={list.refresh} onAddFolder={addFolder}/>;
  } else if (!data && !list.error) {
    body = q ? <PullRequestListGhost rows={5} caption={`Searching every host for “${q.length > 48 ? `${q.slice(0, 48)}…` : q}”`}/> : <PullRequestListGhost rows={7} caption="Loading pull requests…"/>;
  } else if (!data) {
    body = <PullRequestsUnavailableState error={list.error ?? undefined} onRetry={list.refresh} refreshing={list.refreshing} onOpenSettings={openSettings}/>;
  } else if (total === 0 && watching && watches.count === 0) {
    body = <PullRequestWatchingEmpty/>;
  } else if (total === 0 && !(watching && watches.count > 0)) {
    body = <PullRequestListEmptyState query={q} filtered={filtered} searching={searching} listErrors={allErrors} hasFolders canLoadMore={canLoadMore} loadingMore={list.loadingMore}
      refreshing={list.refreshing} onClearQuery={clearSearch} onLoadMore={list.loadMore} onRefresh={list.refresh} onAddFolder={addFolder}/>;
  } else {
    const banner = list.error ? `${list.error} Showing the last pull requests loaded.`
      : listErrors.length ? `${listErrors[0]!.message}${listErrors.length > 1 ? ` ${listErrors.length - 1 === 1 ? '1 more folder' : `${listErrors.length - 1} more folders`} could not be read.` : ''}` : '';
    const missing = watching ? watches.missing(new Set(rows.map(watchIdentity))).filter(item => !item.row) : [];
    body = <>
      {banner && <PullRequestListBanner message={banner} onRetry={list.refresh} onOpenSettings={openSettings} refreshing={list.refreshing}/>}
      {data.openOnly.length > 0 && <p className="pulls-note">{data.openOnly.length === 1 ? `${data.openOnly[0]} lists open requests only.` : `${data.openOnly.length} repositories list open requests only.`}</p>}
      {watches.saveError && <p className="pulls-note is-error" role="alert">Watch history could not be saved on {device().lower}.</p>}
      <div className={`pulls-list${list.stale ? ' is-stale' : ''}`} aria-busy={list.stale || undefined}>
        <PullRequestListGroups groups={groups} query={q} selected={selectedKey} showRepository onSelect={setSelected} onIntent={setIntent}
          watchOf={entry => {
            const id = watchIdentity(entry);
            return {watched: watches.watched.has(id), disabled: watches.full(entry), failed: watches.failed.has(id), history: watches.history(entry), onToggle: () => watches.toggle(entry)};
          }}/>
        {missing.map(item => <div key={`${item.repository}#${item.number}`} className="pulls-watch-missing">
          <span>{item.repository} #{item.number} · {watches.failed.has(watchIdentity(item)) ? 'Unavailable' : 'Checking…'}</span>
          <button type="button" className="pulls-button" onClick={() => watches.toggle(item)}>Stop watching</button>
        </div>)}
      </div>
      <footer className="pulls-footer">
        {list.loadingMore ? <span>Loading more</span>
          : canLoadMore ? <button type="button" className="pulls-button" onClick={list.loadMore}>Load more pull requests</button>
            : data.rows.length >= MAX_ROWS && Object.keys(data.cursors).length ? <span>Narrow your search to find more pull requests.</span>
              : list.stale && list.pending ? <span>Updating pull requests</span> : null}
      </footer>
    </>;
  }

  return <section className="pulls-screen" aria-label="Pull requests" data-detail={selected ? 'open' : undefined} data-maximized={selected && maximized ? 'true' : undefined}>
    <PullRequestsColumn active={active} refreshing={list.refreshing} onRefresh={list.refresh}
      scopeLabel={scopeFolder?.name} onClearScope={() => setPreferences({...preferences, folderId: undefined})}
      searchRef={searchRef}
      searchInput={<PullRequestSearchInput inputRef={searchRef} value={search.value} busy={list.pending && !!q} label="Search pull requests" placeholder="Search pull requests, or label:bug"
        onChange={search.change} onSubmit={search.submit}/>}
      sortMenu={<PullRequestSortMenu value={sort} onChange={next => setPreferences({...preferences, sort: next === 'ready' ? undefined : next})}/>}
      filtersMenu={<PullRequestFiltersMenu state={preferences.state} onState={state => setPreferences({...preferences, state})}
        involvement={preferences.involvement} onInvolvement={involvement => setPreferences({...preferences, involvement})}
        filters={filters} onFilters={next => setPreferences({...preferences, draft: next.draft, review: next.review, checks: next.checks, author: next.author, labels: next.labels})}
        authorOptions={facets.authors} labelOptions={facets.labels} folderIds={folderIds}
        folders={folders.map(folder => ({id: folder.id, name: folder.name}))} folderId={preferences.folderId} onFolder={folderId => setPreferences({...preferences, folderId})}/>}
      savedViewsMenu={<SavedViewsMenu preferences={preferences} onApply={next => { setPreferences(next); search.set(next.q ?? ''); }}/>}
      hostMenu={<PullRequestHostMenu host={host} hosts={hosts} onHost={setHost}/>}
      listBody={body}/>
    {selected && <PullRequestDetailSlot entry={selected} onClose={() => { setSelected(null); setMaximized(false); }} maximized={maximized} onMaximize={() => setMaximized(value => !value)}/>}
  </section>;
}
