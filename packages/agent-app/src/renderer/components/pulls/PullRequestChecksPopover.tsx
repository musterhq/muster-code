/**
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/PullRequestChecksPopover.tsx at 62a7f1bc),
 * Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331: the checks at the right end of the tab bar ("All checks passed", "1 of 5 failing", "1 check awaiting action").
 * Opening it lists each check with its status and a Details link, needing attention first; "Show all checks" goes to
 * the full Checks section, where CI repair lives.
 */
import React, {useState} from 'react';
import {Popover} from '@base-ui/react/popover';
import {CircleCheck, CircleDashed, CircleDot, CircleSlash, CircleX, Loader2, OctagonX} from 'lucide-react';
import type {GitHubCheck} from '../../../shared/domains/github-protocol';
import {openBrowserTab} from '../../store';
import {
  CHECK_STATUS_LABELS, CHECKS_STATE_LABELS, groupPullRequestChecks, pullRequestCheckStatus, summarizePullRequestChecks,
  type PullRequestCheckStatus, type PullRequestChecksState,
} from './pullRequestDetail.logic';

const STATUS_ICON: Record<PullRequestCheckStatus, typeof CircleCheck> = {
  pending: Loader2, 'action-required': CircleDot, success: CircleCheck, failure: CircleX, cancelled: OctagonX, skipped: CircleSlash, neutral: CircleDashed,
};
const STATE_ICON: Record<PullRequestChecksState, typeof CircleCheck> = {passing: CircleCheck, failing: CircleX, pending: CircleDot};

export function PullRequestCheckStatusIcon({status, size = 14}: {status: PullRequestCheckStatus; size?: number}): React.ReactElement {
  const Icon = STATUS_ICON[status];
  return <Icon size={size} aria-hidden="true" className={`prd-check-icon${status === 'pending' ? ' pr-spin' : ''}`} data-check-status={status}/>;
}

function ChecksBody({checks, onShowAll}: {checks: ReadonlyArray<GitHubCheck>; onShowAll?: () => void}): React.ReactElement {
  const [showAll, setShowAll] = useState(false);
  const {attention, running, completed} = groupPullRequestChecks(checks);
  const canCollapse = attention.length + running.length > 0 && completed.length > 0;
  const visible = [...attention, ...running, ...(showAll || !canCollapse ? completed : [])];
  if (checks.length === 0) return <p className="prd-popover-muted">No checks reported</p>;
  return <>
    <ul className="prd-checks-list">
      {visible.map((check, index) => {
        const status = pullRequestCheckStatus(check);
        return <li key={`${index}:${check.id}`} className="prd-checks-row" data-check-status={status}>
          <PullRequestCheckStatusIcon status={status}/>
          <span className="prd-checks-name" dir="auto" title={check.name}>{check.name}</span>
          <span className="prd-checks-status">{CHECK_STATUS_LABELS[status]}</span>
          {check.url ? <button type="button" className="prd-link" onClick={() => openBrowserTab(check.url!)}>Details</button> : <span/>}
        </li>;
      })}
    </ul>
    <div className="prd-popover-foot">
      {canCollapse && <button type="button" className="prd-link" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show less' : 'Show all'}</button>}
      {onShowAll && <button type="button" className="prd-link" onClick={onShowAll}>Open the Checks section</button>}
    </div>
  </>;
}

/** The trigger names its summary ("1 of 5 failing"); `stale` says the list is older than the summary beside it. */
export function PullRequestChecksPopover({checksState, checks, summary, stale = false, onShowAll}: {
  checksState: PullRequestChecksState | null;
  checks: ReadonlyArray<GitHubCheck> | undefined;
  /** The words beside the icon; defaults to the summary of `checks`. */
  summary?: string;
  stale?: boolean;
  onShowAll?: () => void;
}): React.ReactElement {
  const text = summary ?? (checks ? summarizePullRequestChecks(checks) : 'Loading checks…');
  const Icon = checksState ? STATE_ICON[checksState] : CircleDot;
  const title = checksState ? CHECKS_STATE_LABELS[checksState] : 'Checks';
  return <Popover.Root>
    <Popover.Trigger className="prd-checks-trigger" data-checks-state={checksState ?? 'none'} aria-label={`Open checks: ${text}`}>
      <Icon size={14} aria-hidden="true" className="prd-checks-trigger-icon"/>
      <span className="prd-checks-trigger-text">{text}</span>
    </Popover.Trigger>
    <Popover.Portal><Popover.Positioner side="bottom" align="end" sideOffset={6} className="ui-menu-positioner">
      <Popover.Popup className="prd-popover prd-checks-popover" aria-label="Checks">
        <p className="prd-popover-title">{title}</p>
        {!stale && checks && <p className="prd-popover-muted">{summarizePullRequestChecks(checks)}</p>}
        {stale ? <p className="prd-popover-muted">Check details are out of date. Refresh the pull request to update them.</p>
          : checks ? <ChecksBody checks={checks} {...(onShowAll ? {onShowAll} : {})}/>
          : <p className="prd-popover-muted">Loading checks…</p>}
      </Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>;
}
