/**
 * #1331 Issues screen: every folder's issues in one list, grouped per tracker ("GitHub · github.com · 2 folders"), with the
 * selected issue open on the right. Search (debounced), Sort (Recently updated / Newest), Filters (State, Involvement,
 * Folders, Labels, Assignee), saved views, the tracker menu and refresh share the Pull requests screen's toolbar. A tracker
 * that cannot be read, or a repository that failed, says so where its rows would be; the last page of a scope is restored
 * from this computer and shown dimmed until the first read answers.
 *
 * Portions derived from T3 Code (apps/web/src/components/issue/IssuesPage.tsx at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc.,
 * MIT License. See THIRD_PARTY_NOTICES.md.
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {CircleDot, Plus, X} from 'lucide-react';
import type {IssueRow as Row, PullRequestRow} from '../../../shared/domains/github-protocol';
import {useStoreSelector} from '../../useStore';
import {getState, openAppSettings, pickFolder} from '../../store';
import {useDebouncedSearch} from '../pulls/usePullRequestList';
import {PullRequestsColumn} from '../pulls/PullRequestsColumn';
import {PullRequestSearchInput} from '../pulls/PullRequestListFilters';
import {SavedViewsMenu} from '../pulls/SavedViewsMenu';
import {PullRequestListGhost} from '../pulls/PullRequestGhosts';
import {ListEmpty, PullRequestListBanner, PullRequestsUnavailableState} from '../pulls/PullRequestListEmptyState';
import {PullRequestDetailSlot} from '../pulls/PullRequestDetailSlot';
import {ISSUE_SAVED_VIEWS, readIssueListPreferences, writeIssueListPreferences, type IssueListPreferences} from './issueListPreferences';
import {collectIssueFacets, groupIssues, issueEntryKey, issueTrackerKey, looseIssueErrors, TRACKER_NAMES, type IssueGroup} from './issueList.logic';
import {useIssueIntentPrefetch, useIssueList, MAX_ISSUE_ROWS} from './useIssueList';
import {IssueFiltersMenu, IssueSortMenu, IssueTrackerMenu} from './IssueListFilterPickers';
import {IssueRow} from './IssueRow';
import {IssueDetailPanel} from './IssueDetailPanel';
import {IssueTrackerIcon} from './issuePresentation';
import '../pulls/pulls.css';
import './issues.css';

const AUTH = /gh auth login|credential|sign in|signed in/i;
const PAGE_SIZE = 50;

type Selection = {kind: 'issue'; row: Row} | {kind: 'pull'; entry: PullRequestRow; from: Row};

function TrackerGroup({group, query, selected, folderCount, loadingMore, moreError, onLoadMore, onSelect, onIntent}: {
  group: IssueGroup; query: string; selected: string | null; folderCount: number; loadingMore: boolean; moreError: string | null;
  onLoadMore: () => void; onSelect: (row: Row) => void; onIntent: (row: Row | null) => void;
}) {
  const name = TRACKER_NAMES[group.tracker.tracker];
  const showRepository = new Set(group.rows.map(row => row.repository.toLowerCase())).size > 1;
  return <section className="issues-group" aria-label={`${name} · ${group.tracker.host}`}>
    <h2 className="issues-group-head">
      <IssueTrackerIcon tracker={group.tracker.tracker}/>
      <span className="issues-group-name">{name}</span>
      <span className="issues-group-detail">{name.toLowerCase() !== group.tracker.host ? `· ${group.tracker.host} ` : ''}· {folderCount === 1 ? '1 folder' : `${folderCount} folders`}</span>
    </h2>
    {!group.tracker.configured && <p className="issues-group-note">{group.tracker.detail ?? 'This tracker cannot be read right now.'}</p>}
    {group.errors.map(error => <p key={`${error.label}:${error.message}`} className="issues-group-error" role="alert">{error.label}: {error.message}</p>)}
    {group.tracker.configured && group.rows.length === 0 && group.errors.length === 0 && <p className="issues-group-note">{query ? 'Nothing matches that.' : 'No issues under these filters.'}</p>}
    <div className="issues-group-rows">
      {group.rows.map(row => <IssueRow key={issueEntryKey(row)} entry={row} selected={selected === issueEntryKey(row)} showRepository={showRepository} onSelect={onSelect} onIntent={onIntent}/>)}
    </div>
    {group.more && <>
      {moreError && <p className="issues-group-error">{moreError}</p>}
      <button type="button" className="pulls-button issues-more" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? 'Loading…' : moreError ? 'Retry' : 'Load more'}</button>
    </>}
  </section>;
}

export function IssuesScreen(): React.ReactElement {
  const folders = useStoreSelector(state => state.snapshot?.folders ?? []);
  const requestedFolder = useStoreSelector(state => state.issuesFolderId);
  const request = useStoreSelector(state => state.issuesRequest);
  const active = useStoreSelector(state => state.screen === 'issues');
  const [preferences, setPreferencesState] = useState<IssueListPreferences>(() => {
    const saved = readIssueListPreferences();
    const folderId = getState().issuesFolderId;
    return folderId ? {...saved, folderId} : saved;
  });
  const setPreferences = useCallback((next: IssueListPreferences) => { setPreferencesState(next); writeIssueListPreferences(next); }, []);
  const lastRequest = useRef(request);
  useEffect(() => {
    if (request === lastRequest.current) return;
    lastRequest.current = request;
    if (requestedFolder) setPreferencesState(previous => ({...previous, folderId: requestedFolder}));
  }, [request, requestedFolder]);
  const folderIds = useMemo(() => {
    const known = folders.map(folder => folder.id);
    return preferences.folderId && known.includes(preferences.folderId) ? [preferences.folderId] : known;
  }, [folders, preferences.folderId]);
  const scopeFolder = preferences.folderId ? folders.find(folder => folder.id === preferences.folderId) : undefined;
  const folderName = useCallback((id: string) => folders.find(folder => folder.id === id)?.name, [folders]);

  const search = useDebouncedSearch(preferences.q ?? '', q => setPreferencesState(previous => {
    const next = {...previous, q: q || undefined};
    writeIssueListPreferences(next);
    return next;
  }));
  const q = preferences.q ?? '';
  const sort = preferences.order ?? 'updated';
  const list = useIssueList({
    folderIds, state: preferences.status, involvement: preferences.who, first: PAGE_SIZE,
    ...(q ? {q} : {}), ...(preferences.order ? {sort: preferences.order} : {}),
    ...(preferences.label?.length ? {labels: [...preferences.label]} : {}), ...(preferences.assignee ? {assignee: preferences.assignee} : {}),
  }, folderIds.length > 0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const data = list.data;
  const groups = useMemo(() => data ? groupIssues(data, sort, folderName, preferences.host) : [], [data, sort, folderName, preferences.host]);
  const loose = useMemo(() => data ? looseIssueErrors(data, folderName) : [], [data, folderName]);
  const facets = useMemo(() => collectIssueFacets(data?.rows ?? []), [data]);
  const shownKeys = useMemo(() => new Set(groups.flatMap(group => group.rows.map(issueEntryKey))), [groups]);
  // A row restored from the snapshot may be out of date: nothing is read ahead for it.
  const setIntent = useIssueIntentPrefetch(row => !list.stale && shownKeys.has(issueEntryKey(row)));

  const [selection, setSelection] = useState<Selection | null>(null);
  const selectedRow = selection?.kind === 'issue' ? selection.row : selection?.from ?? null;
  const selectedKey = selectedRow ? issueEntryKey(selectedRow) : null;
  // The row shown for the open issue is the freshest one the list holds.
  const seed = selectedKey ? groups.flatMap(group => group.rows).find(row => issueEntryKey(row) === selectedKey) ?? selectedRow : null;
  const allErrors = [...(list.error ? [{message: list.error}] : []), ...loose];
  const openSettings = allErrors.some(error => AUTH.test(error.message)) ? () => openAppSettings('integrations') : undefined;
  const rowsShown = data?.rows.length ?? 0;

  let body: React.ReactNode;
  if (folders.length === 0) {
    body = <ListEmpty art={<span className="pulls-unavailable-icon" aria-hidden="true"><CircleDot size={18}/></span>} title="No folders in this workspace" description="Add a folder, and the issues from its repository appear here.">
      <button type="button" className="pulls-button is-primary" onClick={() => void pickFolder()}><Plus size={13} aria-hidden="true"/>Add folder</button>
    </ListEmpty>;
  } else if (!data && !list.error) {
    body = q ? <PullRequestListGhost rows={5} ariaLabel="Loading issues" caption={`Searching every tracker for “${q.length > 48 ? `${q.slice(0, 48)}…` : q}”`}/> : <PullRequestListGhost rows={7} ariaLabel="Loading issues"/>;
  } else if (!data) {
    body = <PullRequestsUnavailableState icon={<CircleDot size={18}/>} title="Could not load issues" error={list.error ?? undefined} onRetry={list.refresh} refreshing={list.refreshing} onOpenSettings={openSettings}/>;
  } else if (data.trackers.length === 0 && loose.length === 0) {
    body = <ListEmpty art={<span className="pulls-unavailable-icon" aria-hidden="true"><CircleDot size={18}/></span>} title="No trackers to read" description="Add a folder whose remote is on a supported tracker."/>;
  } else if (groups.length === 0 && loose.length > 0 && !data.rows.length) {
    body = <PullRequestsUnavailableState icon={<CircleDot size={18}/>} title="Could not load issues" error={loose.map(error => `${error.label}: ${error.message}`).join(' ')} onRetry={list.refresh} refreshing={list.refreshing} onOpenSettings={openSettings}/>;
  } else {
    const banner = list.error ? `${list.error} Showing the issues that loaded.` : loose.length ? `${loose[0]!.label}: ${loose[0]!.message}` : '';
    const searching = q.length > 0 && list.pending && list.stale;
    body = <>
      {banner && <PullRequestListBanner message={banner} onRetry={list.refresh} onOpenSettings={openSettings} refreshing={list.refreshing}/>}
      {searching ? <PullRequestListGhost rows={5} ariaLabel="Loading issues" caption={`Searching every tracker for “${q}”`}/> : <div className={`issues-groups${list.stale ? ' pulls-list is-stale' : ''}`} aria-busy={list.stale || undefined}>
        {groups.map(group => <TrackerGroup key={issueTrackerKey(group.tracker)} group={group} query={q} selected={selectedKey}
          folderCount={group.tracker.folderIds.length} loadingMore={list.loadingMore} moreError={list.moreError}
          onLoadMore={rowsShown < MAX_ISSUE_ROWS ? list.loadMore : () => undefined}
          onSelect={row => setSelection({kind: 'issue', row})} onIntent={setIntent}/>)}
      </div>}
      {rowsShown >= MAX_ISSUE_ROWS && Object.keys(data.cursors).length > 0 && <footer className="pulls-footer"><span>Narrow your search to find more issues.</span></footer>}
    </>;
  }

  const closeDetail = () => setSelection(null);
  return <section className="pulls-screen issues-screen" aria-label="Issues" data-detail={selection ? 'open' : undefined}>
    <PullRequestsColumn active={active} refreshing={list.refreshing} onRefresh={list.refresh} title="Issues" refreshLabel="Refresh issues"
      scopeLabel={scopeFolder?.name} onClearScope={() => setPreferences({...preferences, folderId: undefined})}
      searchRef={searchRef}
      searchInput={<PullRequestSearchInput inputRef={searchRef} value={search.value} busy={(search.value.trim() !== q) || (list.pending && !!q)} label="Search issues" placeholder="Search issues"
        onChange={search.change} onSubmit={search.submit}/>}
      sortMenu={<IssueSortMenu value={sort} onChange={next => setPreferences({...preferences, order: next === 'created' ? 'created' : undefined})}/>}
      filtersMenu={<IssueFiltersMenu state={preferences.status} onState={status => setPreferences({...preferences, status})}
        involvement={preferences.who} onInvolvement={who => setPreferences({...preferences, who})}
        labels={preferences.label ?? []} onLabels={label => setPreferences({...preferences, label: label.length ? [...label] : undefined})}
        assignee={preferences.assignee} onAssignee={assignee => setPreferences({...preferences, assignee})}
        labelOptions={facets.labels} assigneeOptions={facets.assignees} folderIds={folderIds}
        folders={folders.map(folder => ({id: folder.id, name: folder.name}))} folderId={preferences.folderId} onFolder={folderId => setPreferences({...preferences, folderId})}/>}
      savedViewsMenu={<SavedViewsMenu kind={ISSUE_SAVED_VIEWS} preferences={preferences} onApply={next => { setPreferences(next); search.set(next.q ?? ''); }}/>}
      hostMenu={(data?.trackers.length ?? 0) > 0 || preferences.host ? <IssueTrackerMenu host={preferences.host} trackers={data?.trackers ?? []} onHost={host => setPreferences({...preferences, host})}/> : null}
      listBody={body}/>
    {selection?.kind === 'issue' && <aside className="pulls-detail issues-detail" aria-label={`Issue #${selection.row.number}`}>
      <header className="issues-detail-head">
        <span className="issues-detail-tab"><CircleDot size={12} aria-hidden="true"/>#{selection.row.number}</span>
        <button type="button" className="icon-button" aria-label="Close issue" title="Close issue" onClick={closeDetail}><X size={15}/></button>
      </header>
      <div className="pulls-detail-body">
        <IssueDetailPanel key={`${selection.row.folderId}:${issueEntryKey(selection.row)}`} folderId={selection.row.folderId} number={selection.row.number} url={selection.row.url} seed={seed} onWritten={list.reload}
          onOpenPullRequest={link => setSelection({kind: 'pull', from: selection.row, entry: {
            folderId: selection.row.folderId, host: selection.row.host, repository: link.repository, number: link.number, title: link.title, url: link.url,
            state: link.state, isDraft: link.isDraft, createdAt: '', updatedAt: '', additions: 0, deletions: 0, author: null, labels: [],
            viewerReviewRequested: false, viewerDidAuthor: false, headBranch: '', baseBranch: '',
          }})}/>
      </div>
    </aside>}
    {selection?.kind === 'pull' && <PullRequestDetailSlot entry={selection.entry} onClose={() => setSelection({kind: 'issue', row: selection.from})}/>}
  </section>;
}
