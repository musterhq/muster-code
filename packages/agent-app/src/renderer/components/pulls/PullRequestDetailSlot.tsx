/**
 * #1331: the one seam between the Pull requests list and the pull request shown beside it. It hosts the detail view
 * (part 2) on the page: the view's own chrome carries #N, maximize and close.
 */
import React from 'react';
import type {PullRequestRow} from '../../../shared/domains/github-protocol';
import {LazyBoundary, LazyPullRequestDetail} from '../../lazyScreens';

export function PullRequestDetailSlot({entry, onClose, maximized = false, onMaximize}: {
  entry: PullRequestRow; onClose: () => void; maximized?: boolean; onMaximize?: () => void;
}) {
  return <aside className="pulls-detail" aria-label={`Pull request #${entry.number}`}>
    <div className="pulls-detail-body">
      <LazyBoundary label="pull request">
        <LazyPullRequestDetail key={`${entry.folderId}:${entry.number}`} folderId={entry.folderId} number={entry.number} context="page"
          expectedUrl={entry.url} onClose={onClose} maximized={maximized} {...(onMaximize ? {onMaximize} : {})}/>
      </LazyBoundary>
    </div>
  </aside>;
}
