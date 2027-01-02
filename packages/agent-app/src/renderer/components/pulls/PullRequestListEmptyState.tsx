/**
 * #1331 Pull requests screen: the list's loading ghosts, its empty and error states, and the banner for a partial read.
 * Ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md); the copy says folder where it said project.
 */
import React from 'react';
import {GitPullRequest, Plus, RefreshCw, Search, Settings} from 'lucide-react';
import {PullRequestListGhost} from './PullRequestGhosts';

function shortQuery(query: string): string {
  const chars = [...query];
  return chars.length <= 48 ? query : `${chars.slice(0, 48).join('').trimEnd()}…`;
}

function BranchMark() {
  return <svg aria-hidden="true" viewBox="0 0 120 72" className="pulls-branch-mark" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 58h100" className="is-faint"/>
    <circle cx="10" cy="58" r="5" fill="currentColor" fillOpacity={0.25}/>
    <circle cx="110" cy="58" r="5" fill="currentColor" fillOpacity={0.25}/>
    <path d="M30 58c0-18 8-26 24-26h4"/>
    <path d="M90 58c0-18-8-26-24-26h-4" strokeDasharray="2 7" className="is-dim"/>
    <circle cx="60" cy="32" r={4} fill="none" className="is-dim"/>
  </svg>;
}

/** The centred empty or error block of a list screen (shared with the Issues screen, #1331). */
export function ListEmpty({title, description, children, art = <BranchMark/>}: {title: React.ReactNode; description?: React.ReactNode; children?: React.ReactNode; art?: React.ReactNode}) {
  return <div className="pulls-empty" role="status">
    {art}
    <h2 className="pulls-empty-title">{title}</h2>
    {description ? <p className="pulls-empty-description">{description}</p> : null}
    {children ? <div className="pulls-empty-actions">{children}</div> : null}
  </div>;
}

function CheckAgain({refreshing, onRefresh}: {refreshing: boolean; onRefresh: () => void}) {
  return <button type="button" className="pulls-button" disabled={refreshing} onClick={onRefresh}>
    <RefreshCw size={13} aria-hidden="true" className={refreshing ? 'is-spinning' : undefined}/>{refreshing ? 'Checking...' : 'Check again'}
  </button>;
}

export interface PullRequestListError {readonly message: string}

export function PullRequestListEmptyState({query, filtered, searching, listErrors, hasFolders, canLoadMore, loadingMore, refreshing, onClearQuery, onLoadMore, onRefresh, onAddFolder}: {
  query: string;
  filtered: boolean;
  searching: boolean;
  listErrors: ReadonlyArray<PullRequestListError>;
  hasFolders: boolean;
  canLoadMore: boolean;
  loadingMore: boolean;
  refreshing: boolean;
  onClearQuery: () => void;
  onLoadMore: () => void;
  onRefresh: () => void;
  onAddFolder: () => void;
}) {
  const shownQuery = shortQuery(query);
  const loadMoreButton = canLoadMore ? <button type="button" className="pulls-button" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? 'Loading...' : 'Load more pull requests'}</button> : null;
  if (!hasFolders) return <ListEmpty title="No folders in this workspace" description="Add a folder, and the pull requests from its repository appear here.">
    <button type="button" className="pulls-button is-primary" onClick={onAddFolder}><Plus size={13} aria-hidden="true"/>Add folder</button>
  </ListEmpty>;
  if (searching) return <PullRequestListGhost rows={5} caption={`Searching every host for “${shownQuery}”`}/>;
  const listError = listErrors[0];
  const others = listErrors.length - 1;
  const errorDetail = listError === undefined || others === 0 ? listError?.message
    : `${listError.message} ${others === 1 ? '1 more folder could not be searched.' : `${others} more folders could not be searched.`}`;
  if (query.length > 0) return <ListEmpty
    title={listError ? <>Could not finish searching for “{shownQuery}”</> : <>Nothing matches “{shownQuery}”</>}
    description={listError === undefined
      ? canLoadMore ? 'Nothing loaded so far matches it. Load more pull requests to search older ones, or try fewer words.' : 'The hosts were searched for it. Try fewer words, or search by number, author or branch.'
      : errorDetail}>
    {loadMoreButton}
    <button type="button" className="pulls-button" onClick={onClearQuery}><Search size={13} aria-hidden="true"/>Clear search</button>
    <CheckAgain refreshing={refreshing} onRefresh={onRefresh}/>
  </ListEmpty>;
  return <ListEmpty
    title={listError ? 'Could not load pull requests' : filtered ? 'Nothing under these filters' : 'No pull requests'}
    description={errorDetail ?? (filtered ? 'Widen the state, involvement or folder filter to see more.' : 'Pull requests from every folder in this workspace appear here.')}>
    {loadMoreButton}
    <CheckAgain refreshing={refreshing} onRefresh={onRefresh}/>
  </ListEmpty>;
}

/** Muster's Watching list with nothing watched yet. */
export function PullRequestWatchingEmpty() {
  return <ListEmpty title="Nothing watched yet" description="Use the bell beside a pull request to follow it. Its checks and reviews are read each minute while this list is open."/>;
}

/** Nothing could be read at all: the host refused, the CLI is signed out, or it could not be reached. */
export function PullRequestsUnavailableState({title = 'Could not load pull requests', error, onRetry, refreshing, onOpenSettings, icon = <GitPullRequest size={18}/>, children}: {
  title?: string; error?: string | undefined; onRetry?: () => void; refreshing?: boolean; onOpenSettings?: (() => void) | undefined;
  /** The mark above the title; the Issues screen (#1331) shows its own. */
  icon?: React.ReactNode;
  /** More actions after Retry (the issue detail's Open on GitHub). */
  children?: React.ReactNode;
}) {
  return <ListEmpty art={<span className="pulls-unavailable-icon" aria-hidden="true">{icon}</span>} title={title} description={error}>
    {onOpenSettings && <button type="button" className="pulls-button" onClick={onOpenSettings}><Settings size={13} aria-hidden="true"/>Open settings</button>}
    {onRetry && <button type="button" className="pulls-button" disabled={refreshing} onClick={onRetry}><RefreshCw size={13} aria-hidden="true" className={refreshing ? 'is-spinning' : undefined}/>Retry</button>}
    {children}
  </ListEmpty>;
}

/** Rows are shown, but part of the read failed (one folder, or a refresh): what failed, and Retry. */
export function PullRequestListBanner({message, onRetry, onOpenSettings, refreshing}: {message: string; onRetry: () => void; onOpenSettings?: (() => void) | undefined; refreshing: boolean}) {
  return <div className="pulls-banner" role="alert">
    <span>{message}</span>
    {onOpenSettings && <button type="button" className="pulls-button" onClick={onOpenSettings}>Open settings</button>}
    <button type="button" className="pulls-button" disabled={refreshing} onClick={onRetry}>Retry</button>
  </div>;
}
