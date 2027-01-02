/**
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/PullRequestDetailActions.tsx at 62a7f1bc),
 * Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331: the header's controls: the one primary control (Merge, Resolve conflicts, Ready for review, Auto-merge or the
 * merged/closed badge), Approve on someone else's pull request, and the Check out menu. Adapted to Muster's buttons,
 * menus and tooltips; the review box below keeps #1317's own-PR rule (Comment only).
 */
import React, {useState, type ReactNode} from 'react';
import {Menu} from '@base-ui/react/menu';
import {Check, ChevronDown, FolderGit2, GitBranch, GitMerge, GitPullRequest, GitPullRequestClosed, MessageSquare, TriangleAlert} from 'lucide-react';
import type {GitHubPullRequest, GitHubRepo, GitHubReviewEvent} from '../../../shared/domains/github-protocol';
import type {ForgeTerms} from '../../../shared/forge';
import {forgeFeatures} from '../../../shared/forge';
import {invoke} from '../../bridge';
import {notifySuccess, openBrowserTab} from '../../store';
import {reviewEvents, viewerIsAuthor} from '../../pullRequestReview';
import {cleanIpcError} from '../resourceErrors';
import {Tip} from '../Tooltip';
import {ArrowUpRight} from 'lucide-react';
import type {PullRequestAction, PullRequestPrimaryControl} from './pullRequestDetail.logic';
import {useInlineConfirm} from './useInlineConfirm';

export type PerformPullRequestAction = (action: PullRequestAction, options?: {method?: string}) => Promise<boolean>;

/** The idle label is laid out invisibly under the current one, so the button never shrinks below it; arming widens it. */
function SteadyLabel({idle, children}: {idle: string; children: ReactNode}): React.ReactElement {
  return <span className="prd-steady"><span aria-hidden="true" className="prd-steady-ghost">{idle}</span><span className="prd-steady-text">{children}</span></span>;
}

export function PullRequestResolveConflictsButton({handoff, unavailable, onResolve}: {handoff: string | null; unavailable: boolean; onResolve: () => void}): React.ReactElement {
  const label = handoff === 'conflicts' ? 'Preparing…' : 'Resolve conflicts';
  return <Tip label={label}>
    <button type="button" className="prd-button is-danger-outline" disabled={handoff !== null || unavailable} onClick={onResolve} aria-label={label}>
      <TriangleAlert size={14} aria-hidden="true"/><span className="prd-button-text">{label}</span>
    </button>
  </Tip>;
}

/** The header's one prominent control, which depends on where the pull request stands. */
export function PullRequestPrimaryAction({
  pullRequestKey, primaryAction, mergeBlockedReason, armedCaution, autoMergeArmed, armedAutoMergeLabel, selectedMergeMethodLabel,
  state, pendingAction, perform, resolveConflicts,
}: {
  pullRequestKey: string;
  primaryAction: PullRequestPrimaryControl;
  mergeBlockedReason: string | null;
  /** "2 checks are failing.": said by the armed control's tooltip, as the old confirm sheet did. */
  armedCaution: string | null;
  autoMergeArmed: boolean;
  armedAutoMergeLabel: string;
  selectedMergeMethodLabel: string;
  state: GitHubPullRequest['state'];
  pendingAction: PullRequestAction | null;
  perform: PerformPullRequestAction;
  resolveConflicts: ReactNode;
}): React.ReactElement | null {
  const inlineConfirm = useInlineConfirm(pullRequestKey);
  const actionPending = pendingAction !== null;
  const armedBadge = <Tip label={`${armedAutoMergeLabel}: the host will merge this on its own once its requirements are met`}>
    <span className="prd-badge is-info" role="img" aria-label={armedAutoMergeLabel} tabIndex={0}><GitMerge size={14} aria-hidden="true"/><span className="prd-button-text">{armedAutoMergeLabel}</span></span>
  </Tip>;
  const confirmable = (action: 'merge' | 'enable-auto-merge', idle: string, confirm: string, busy: string) => {
    const armed = inlineConfirm.isArmed(action);
    const label = pendingAction === action ? busy : armed ? confirm : idle;
    const tip = mergeBlockedReason ?? (armed && armedCaution ? `${confirm} ${armedCaution}` : label);
    return <Tip label={tip}>
      <button type="button" className={`prd-button is-primary${armed ? ' is-armed' : ''}`} data-action={action}
        disabled={actionPending}
        aria-disabled={mergeBlockedReason !== null || undefined}
        aria-description={mergeBlockedReason ?? (armed ? armedCaution ?? undefined : undefined)}
        {...(mergeBlockedReason === null ? inlineConfirm.props(action, () => void perform(action)) : {})}
        aria-label={label}>
        {armed ? <Check size={14} aria-hidden="true"/> : <GitMerge size={14} aria-hidden="true"/>}
        <span className="prd-button-text"><SteadyLabel idle={idle}>{label}</SteadyLabel></span>
      </button>
    </Tip>;
  };
  return <>
    {autoMergeArmed && primaryAction !== 'auto-merge-armed' ? armedBadge : null}
    {primaryAction === 'resolve' ? resolveConflicts
      : primaryAction === 'ready' ? <Tip label="Ready for review">
        <button type="button" className="prd-button is-primary" disabled={actionPending} onClick={() => void perform('ready')} aria-label="Ready for review">
          <GitPullRequest size={14} aria-hidden="true"/><span className="prd-button-text">{pendingAction === 'ready' ? 'Marking…' : 'Ready for review'}</span>
        </button>
      </Tip>
      : primaryAction === 'enable-auto-merge' ? confirmable('enable-auto-merge', 'Auto-merge', 'Confirm auto-merge?', 'Enabling…')
      : primaryAction === 'auto-merge-armed' ? armedBadge
      : primaryAction === 'merge' ? confirmable('merge', selectedMergeMethodLabel, 'Confirm merge?', 'Merging…')
      : primaryAction === 'merged' || primaryAction === 'closed' ? <span className={`prd-badge is-state pr-state is-${state}`} data-pr-state={state}>
        {state === 'merged' ? <GitMerge size={14} aria-hidden="true"/> : <GitPullRequestClosed size={14} aria-hidden="true"/>}{state === 'merged' ? 'Merged' : 'Closed'}
      </span>
      : null}
  </>;
}

/** One-click Approve on someone else's pull request: two clicks, then "You approved" until the head moves. */
export function PullRequestApproveAction({folderId, number, pullRequestKey, headSha, approved, emphasized, onApproved, onFailure}: {
  folderId: string; number: number; pullRequestKey: string; headSha: string;
  /** The viewer's latest review approves this head. */
  approved: boolean; emphasized: boolean;
  onApproved: () => void;
  onFailure: (title: string, detail: string) => void;
}): React.ReactElement {
  const inlineConfirm = useInlineConfirm(pullRequestKey);
  const [pending, setPending] = useState(false);
  // Holds the approved state until the head moves (a later read of the reviews then says it by itself).
  const [approvedHead, setApprovedHead] = useState<string | null>(null);
  if (approvedHead !== null && approvedHead !== headSha) setApprovedHead(null);
  if (approved || approvedHead !== null) {
    return <Tip label="You approved"><span className="prd-badge" role="img" aria-label="You approved" tabIndex={0}><Check size={14} aria-hidden="true"/><span className="prd-button-text">You approved</span></span></Tip>;
  }
  const approve = async () => {
    if (pending) return;
    setPending(true);
    try {
      await invoke('github.pr.review', {folderId, number, event: 'APPROVE', body: ''});
      setApprovedHead(headSha);
      notifySuccess('Review submitted');
      onApproved();
    } catch (cause) {
      onFailure('The review could not be submitted', cleanIpcError(cause) || 'Something went wrong. Try again.');
    } finally { setPending(false); }
  };
  const armed = inlineConfirm.isArmed('approve-review');
  const label = pending ? 'Approving…' : armed ? 'Confirm approve?' : 'Approve';
  return <Tip label={label}>
    <button type="button" className={`prd-button ${emphasized ? 'is-primary' : 'is-outline'}${armed ? ' is-armed' : ''}`} data-action="approve" disabled={pending}
      {...inlineConfirm.props('approve-review', () => void approve())} aria-label={label}>
      <Check size={14} aria-hidden="true"/><span className="prd-button-text"><SteadyLabel idle="Approve">{label}</SteadyLabel></span>
    </button>
  </Tip>;
}

/** Check out in a separate worktree (its own folder, nothing you have open moves) or in this repository. */
export function PullRequestCheckoutMenu({handoff, canCheckout, onCheckout, terms}: {
  handoff: string | null; canCheckout: boolean; onCheckout: (mode: 'worktree' | 'local') => void; terms: ForgeTerms;
}): React.ReactElement {
  const label = handoff?.startsWith('checkout') ? 'Checking out…' : 'Check out';
  return <Menu.Root>
    <Tip label={`Check out this ${terms.noun}`}>
      <Menu.Trigger className="prd-button is-outline" disabled={handoff !== null || !canCheckout} aria-label={label}>
        <GitBranch size={14} aria-hidden="true"/><span className="prd-button-text">{label}</span><ChevronDown size={13} aria-hidden="true" className="prd-dim"/>
      </Menu.Trigger>
    </Tip>
    <Menu.Portal><Menu.Positioner side="bottom" align="end" sideOffset={4} className="ui-menu-positioner">
      <Menu.Popup className="ui-menu prd-menu" aria-label={`Check out this ${terms.noun}`}>
        <Menu.Item onClick={() => onCheckout('worktree')}>
          <GitBranch size={14} aria-hidden="true"/>
          <span className="prd-menu-two"><span>In a separate worktree</span><span className="prd-menu-hint">Its own folder and chat. Nothing you have open moves.</span></span>
        </Menu.Item>
        <Menu.Item onClick={() => onCheckout('local')}>
          <FolderGit2 size={14} aria-hidden="true"/>
          <span className="prd-menu-two"><span>In this repository</span><span className="prd-menu-hint">Switches the branch you are working in.</span></span>
        </Menu.Item>
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>;
}

/** The review box and reviewer requests (GIT-12), opened from the header's Review control. #1317: on your own PR
 *  GitHub only takes a comment, so Approve and Request changes are not offered. Form errors stay inline. */
export function PullRequestReviewPanel({folderId, pr, repo, terms, initialPanel, onChanged, onClose}: {
  folderId: string; pr: GitHubPullRequest; repo?: GitHubRepo; terms: ForgeTerms; initialPanel: 'review' | 'reviewers';
  onChanged: () => void; onClose: () => void;
}): React.ReactElement | null {
  const features = forgeFeatures(repo?.forge);
  const [busy, setBusy] = useState<string>();
  const [panel, setPanel] = useState<'review' | 'reviewers'>(initialPanel);
  const [reviewers, setReviewers] = useState('');
  const [chosenEvent, setReviewEvent] = useState<GitHubReviewEvent>('COMMENT');
  const own = viewerIsAuthor(pr, repo?.viewerLogin);
  const reviewEvent: GitHubReviewEvent = own ? 'COMMENT' : chosenEvent;
  const [reviewBody, setReviewBody] = useState('');
  const [error, setError] = useState('');
  if (pr.state !== 'open') return null;
  const run = async (label: string, action: () => Promise<unknown>, success: string) => {
    setBusy(label); setError('');
    try { await action(); notifySuccess(success); onChanged(); return true; }
    catch (cause) { setError(cleanIpcError(cause)); return false; }
    finally { setBusy(undefined); }
  };
  return <div className="pr-actions prd-review-panel">
    <div className="prd-review-tabs" role="tablist" aria-label="Review">
      {features.reviews && <button type="button" role="tab" aria-selected={panel === 'review'} onClick={() => setPanel('review')}><MessageSquare size={13} aria-hidden="true"/>Review</button>}
      {features.reviewers && <button type="button" role="tab" aria-selected={panel === 'reviewers'} onClick={() => setPanel('reviewers')}>Request review</button>}
      <button type="button" className="pr-link prd-review-close" onClick={onClose}>Close</button>
    </div>
    {panel === 'reviewers' && <form className="pr-inline-form" onSubmit={event => { event.preventDefault(); const names = reviewers.split(/[\s,]+/).filter(Boolean); void run('reviewers', () => invoke('github.pr.requestReview', {folderId, number: pr.number, reviewers: names}), `Requested review from ${names.join(', ')}`).then(ok => { if (ok) { setReviewers(''); onClose(); } }); }}>
      <input value={reviewers} placeholder="GitHub usernames or org/team, comma separated" aria-label="Reviewers" onChange={event => setReviewers(event.target.value)} autoFocus/>
      <button type="submit" className="pr-button is-primary" disabled={!!busy || !reviewers.trim()}>{busy === 'reviewers' ? 'Requesting…' : 'Request'}</button>
    </form>}
    {panel === 'review' && <form className="pr-inline-form is-review" onSubmit={event => { event.preventDefault(); void run('review', () => invoke('github.pr.review', {folderId, number: pr.number, event: reviewEvent, body: reviewBody}), reviewEvent === 'APPROVE' ? 'Approved' : reviewEvent === 'REQUEST_CHANGES' ? 'Requested changes' : 'Review submitted').then(ok => { if (ok) { setReviewBody(''); onClose(); } }); }}>
      <textarea value={reviewBody} rows={3} placeholder={reviewEvent === 'REQUEST_CHANGES' ? 'Summarize your review (required to request changes)' : 'Summarize your review (optional)'} aria-label="Review summary" onChange={event => setReviewBody(event.target.value)}/>
      <fieldset className="pr-review-events"><legend className="pr-sr">Review outcome</legend>
        {reviewEvents(own).map(([id, label]) =>
          <label key={id}><input type="radio" name="pr-review-event" checked={reviewEvent === id} onChange={() => setReviewEvent(id)}/>{label}</label>)}
      </fieldset>
      {own && <p className="pr-muted" role="note">You opened this {terms.noun}, so GitHub only takes a comment from you.</p>}
      <button type="submit" className="pr-button is-primary" disabled={!!busy || (reviewEvent !== 'APPROVE' && !reviewBody.trim())}>{busy === 'review' ? 'Submitting…' : 'Submit review'}</button>
    </form>}
    {(!features.reviews || !features.markReady) && <p className="pr-muted" role="note">Reviews, reviewer requests{pr.draft ? ', marking ready' : ''} and line comments are GitHub-only here for now. <button type="button" className="pr-link" onClick={() => openBrowserTab(pr.url)}>Open on {terms.label}<ArrowUpRight size={11} aria-hidden="true"/></button></p>}
    {error && <p className="pr-error" role="alert">{error}</p>}
  </div>;
}
