/**
 * #1331: the one seam between the Pull requests list and the pull request shown beside it. Today it hosts the existing
 * pull request view; the detail panel that replaces it plugs in here and nowhere else.
 */
import React from 'react';
import {X} from 'lucide-react';
import type {PullRequestRow} from '../../../shared/domains/github-protocol';
import type {WorkspaceTab} from '../../store';
import {LazyBoundary, LazyPullRequestTab} from '../../lazyScreens';

export function PullRequestDetailSlot({entry, onClose}: {entry: PullRequestRow; onClose: () => void}) {
  const tab: WorkspaceTab = {id: `pull:${entry.folderId}:${entry.number}`, kind: 'pullRequest', folderId: entry.folderId, prNumber: entry.number, url: entry.url, title: entry.title};
  return <aside className="pulls-detail" aria-label={`Pull request #${entry.number}`}>
    <header className="pulls-detail-head">
      <span className="pulls-detail-tab">#{entry.number}</span>
      <button type="button" className="icon-button" aria-label="Close pull request" title="Close pull request" onClick={onClose}><X size={15}/></button>
    </header>
    <div className="pulls-detail-body">
      <LazyBoundary label="pull request"><LazyPullRequestTab key={tab.id} tab={tab}/></LazyBoundary>
    </div>
  </aside>;
}
