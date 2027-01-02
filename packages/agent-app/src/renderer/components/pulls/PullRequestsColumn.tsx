/**
 * #1331 Pull requests screen: the list column. Title, the toolbar (search · Sort · Filters · Views · host · refresh) and
 * the list body slot. ⌘F / Ctrl+F focuses the search. Ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md);
 * the condensing top bar is left out.
 */
import React, {useEffect, useRef, type ReactNode} from 'react';
import {RefreshCw, X} from 'lucide-react';
import {isPullRequestSearchShortcut} from './pullRequestList.logic';

const FIND_BLOCKER_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"], dialog[open]';

export function PullRequestRefreshControl({refreshing, onRefresh, label = 'Refresh pull requests'}: {refreshing: boolean; onRefresh: () => void; label?: string}) {
  return <button type="button" className="pulls-tool is-icon" aria-label={label} title={label} onClick={onRefresh} disabled={refreshing}>
    <RefreshCw size={15} aria-hidden="true" className={refreshing ? 'is-spinning' : undefined}/>
  </button>;
}

export function PullRequestsColumn({refreshing, onRefresh, scopeLabel, onClearScope, searchInput, searchRef, sortMenu, filtersMenu, savedViewsMenu, hostMenu, listBody, active,
  title = 'Pull requests', refreshLabel = 'Refresh pull requests'}: {
  refreshing: boolean;
  onRefresh: () => void;
  /** The one folder the list is narrowed to, when it is. */
  scopeLabel?: string | undefined;
  onClearScope?: () => void;
  searchInput: ReactNode;
  searchRef: React.RefObject<HTMLInputElement | null>;
  sortMenu: ReactNode;
  filtersMenu: ReactNode;
  savedViewsMenu: ReactNode;
  hostMenu: ReactNode;
  listBody: ReactNode;
  active: boolean;
  /** The screen's name; the Issues screen (#1331) shares this column. */
  title?: string;
  refreshLabel?: string;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isPullRequestSearchShortcut(event)) return;
      if (event.target instanceof Element && event.target.closest(FIND_BLOCKER_SELECTOR)) return;
      // The pull request beside the list keeps its own find.
      if (event.target instanceof Element && event.target.closest('.pulls-detail')) return;
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, searchRef]);
  return <div className="pulls-column">
    <header className="pulls-topbar">
      <nav className="pulls-breadcrumb" aria-label={`${title} breadcrumb`}>
        <h1>{title}</h1>
        {scopeLabel && <span className="pulls-scope-chip">in {scopeLabel}
          {onClearScope && <button type="button" className="icon-button" aria-label="Show every folder" title="Show every folder" onClick={onClearScope}><X size={12}/></button>}
        </span>}
      </nav>
    </header>
    <div ref={scrollRef} className="pulls-scroll">
      <div className="pulls-container">
        <div className="pulls-toolbar">
          <div className="pulls-toolbar-search">{searchInput}</div>
          <div className="pulls-toolbar-tools">
            {sortMenu}
            {filtersMenu}
            {savedViewsMenu}
            {hostMenu}
            <PullRequestRefreshControl refreshing={refreshing} onRefresh={onRefresh} label={refreshLabel}/>
          </div>
        </div>
        {listBody}
      </div>
    </div>
  </div>;
}
