/**
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/PullRequestActionsMenu.tsx at 62a7f1bc),
 * Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331: everything else the reader can do with the pull request, behind the header's overflow button. Items the
 * viewer may not use are left out rather than shown disabled; Close arms in place like Merge.
 */
import React from 'react';
import {Menu} from '@base-ui/react/menu';
import {
  ArrowUpRight, BookOpen, Copy, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Hammer, Link as LinkIcon,
  MessageCircleQuestion, MoreHorizontal, RefreshCw, RotateCcw, Trash2,
} from 'lucide-react';
import type {GitHubMergeMethod, GitHubPullRequest} from '../../../shared/domains/github-protocol';
import type {ForgeTerms} from '../../../shared/forge';
import {Tip} from '../Tooltip';
import {PULL_REQUEST_MERGE_METHOD_LABELS, pullRequestActionMenuHasGroup, type PullRequestAction} from './pullRequestDetail.logic';
import type {PerformPullRequestAction} from './PullRequestDetailActions';
import {useInlineConfirm} from './useInlineConfirm';

export interface PullRequestMenuPermissions {
  /** Convert to draft / Ready for review. */
  draftToggle: boolean;
  /** Close (open PR) or Reopen (closed PR). */
  closeReopen: boolean;
  /** Merge methods offered as a radio group (more than one allowed and the viewer may merge). */
  mergeMethods: boolean;
  /** Enable or disable auto-merge. */
  autoMerge: boolean;
  /** Delete the head branch (merged or closed, with write access). */
  deleteBranch: boolean;
}

export function PullRequestActionsMenu({
  pullRequestKey, pr, terms, refreshing, refreshFromHost, handoff, askAboutPullRequest, explainPullRequest, canFixFindings, startFixFindings,
  can, autoMergeArmed, allowedMergeMethods, selectedMergeMethod, onSelectMergeMethod, pendingAction, perform, confirmDeleteBranch,
  openOnHostText, onOpenOnHost, copyReference, shortcutLabels,
}: {
  pullRequestKey: string;
  pr: Pick<GitHubPullRequest, 'url' | 'state' | 'draft' | 'headRef' | 'number'>;
  terms: ForgeTerms;
  refreshing: boolean;
  refreshFromHost: () => void;
  handoff: string | null;
  askAboutPullRequest: () => void;
  explainPullRequest: () => void;
  canFixFindings: boolean;
  startFixFindings: () => void;
  can: PullRequestMenuPermissions;
  autoMergeArmed: boolean;
  allowedMergeMethods: ReadonlyArray<GitHubMergeMethod>;
  selectedMergeMethod: GitHubMergeMethod;
  onSelectMergeMethod: (method: GitHubMergeMethod) => void;
  pendingAction: PullRequestAction | null;
  perform: PerformPullRequestAction;
  confirmDeleteBranch: () => void;
  openOnHostText: string;
  onOpenOnHost: () => void;
  copyReference: (value: string, what: 'link' | 'number') => void;
  shortcutLabels: {copyLink: string; copyNumber: string};
}): React.ReactElement {
  const inlineConfirm = useInlineConfirm(pullRequestKey);
  const actionPending = pendingAction !== null;
  const label = refreshing ? `Refreshing ${terms.noun}` : `More ${terms.noun} actions`;
  const open = pr.state === 'open';
  const showsDraftToggle = open && can.draftToggle;
  const showsAutoMerge = open && can.autoMerge;
  const showsMergeMethods = open && can.mergeMethods && allowedMergeMethods.length > 1;
  const closeArmed = inlineConfirm.isArmed('close');
  return <Menu.Root>
    <Tip label={label}>
      <Menu.Trigger className="prd-icon-button" aria-label={label}>
        {refreshing ? <RefreshCw size={14} className="pr-spin" aria-hidden="true"/> : <MoreHorizontal size={16} aria-hidden="true"/>}
      </Menu.Trigger>
    </Tip>
    <Menu.Portal><Menu.Positioner side="bottom" align="end" sideOffset={4} className="ui-menu-positioner">
      <Menu.Popup className="ui-menu prd-menu" aria-label={`More ${terms.noun} actions`}>
        <Menu.Item disabled={refreshing} onClick={refreshFromHost}><RefreshCw size={14} aria-hidden="true"/>Refresh</Menu.Item>
        <Menu.Item disabled={handoff !== null} onClick={askAboutPullRequest}>
          <MessageCircleQuestion size={14} aria-hidden="true"/>
          <span className="prd-menu-two"><span>{handoff === 'ask' ? 'Opening…' : 'Ask a question'}</span><span className="prd-menu-hint">Opens a chat that knows which {terms.noun} you mean.</span></span>
        </Menu.Item>
        <Menu.Item disabled={handoff !== null} onClick={explainPullRequest}>
          <BookOpen size={14} aria-hidden="true"/>
          <span className="prd-menu-two"><span>{handoff === 'explain' ? 'Opening…' : `Explain this ${terms.short}`}</span><span className="prd-menu-hint">A walk through the diff and what to read closely.</span></span>
        </Menu.Item>
        <Menu.Item disabled={handoff !== null || !canFixFindings} onClick={startFixFindings}>
          <Hammer size={14} aria-hidden="true"/>{handoff === 'findings' ? 'Preparing…' : 'Fix findings in a chat'}
        </Menu.Item>
        <Menu.Separator/>
        {open && <>
          {showsDraftToggle && <Menu.Item disabled={actionPending} onClick={() => void perform(pr.draft ? 'ready' : 'draft')}>
            {pr.draft ? <GitPullRequest size={14} aria-hidden="true"/> : <GitPullRequestDraft size={14} aria-hidden="true"/>}
            {pr.draft ? 'Ready for review' : 'Convert to draft'}
          </Menu.Item>}
          {autoMergeArmed && can.autoMerge ? <Menu.Item disabled={actionPending} onClick={() => void perform('disable-auto-merge')}>
            <GitMerge size={14} aria-hidden="true"/>Disable auto-merge
          </Menu.Item> : showsAutoMerge ? <Menu.Item closeOnClick={inlineConfirm.isArmed('enable-auto-merge')} disabled={actionPending}
            aria-label={inlineConfirm.isArmed('enable-auto-merge') ? 'Confirm auto-merge?' : 'Enable auto-merge'}
            {...inlineConfirm.props('enable-auto-merge', () => void perform('enable-auto-merge'))}>
            <GitMerge size={14} aria-hidden="true"/>{inlineConfirm.isArmed('enable-auto-merge') ? 'Confirm auto-merge?' : 'Enable auto-merge'}
          </Menu.Item> : null}
          {showsMergeMethods && <>
            {showsDraftToggle || showsAutoMerge ? <Menu.Separator/> : null}
            <Menu.RadioGroup value={selectedMergeMethod} onValueChange={value => onSelectMergeMethod(value as GitHubMergeMethod)} aria-label="Merge method">
              {allowedMergeMethods.map(method => <Menu.RadioItem key={method} value={method} disabled={actionPending} closeOnClick className="prd-menu-radio">
                <GitMerge size={14} aria-hidden="true"/><span>{PULL_REQUEST_MERGE_METHOD_LABELS[method]}</span>
                <Menu.RadioItemIndicator className="prd-menu-check" keepMounted={false}>✓</Menu.RadioItemIndicator>
              </Menu.RadioItem>)}
            </Menu.RadioGroup>
          </>}
          {pullRequestActionMenuHasGroup(showsDraftToggle, showsAutoMerge, showsMergeMethods) ? <Menu.Separator/> : null}
        </>}
        <Menu.Item onClick={onOpenOnHost}><ArrowUpRight size={14} aria-hidden="true"/>{openOnHostText}</Menu.Item>
        <Menu.Item onClick={() => copyReference(pr.url, 'link')}>
          <LinkIcon size={14} aria-hidden="true"/>Copy link<span className="prd-menu-shortcut">{shortcutLabels.copyLink}</span>
        </Menu.Item>
        <Menu.Item onClick={() => copyReference(`${terms.sigil}${pr.number}`, 'number')}>
          <Copy size={14} aria-hidden="true"/>Copy {terms.short} number<span className="prd-menu-shortcut">{shortcutLabels.copyNumber}</span>
        </Menu.Item>
        {can.closeReopen && open ? <>
          <Menu.Separator/>
          <Menu.Item className="is-danger" closeOnClick={closeArmed} aria-label={closeArmed ? 'Confirm close?' : `Close ${terms.noun}`} disabled={actionPending}
            {...inlineConfirm.props('close', () => void perform('close'))}>
            <GitPullRequestClosed size={14} aria-hidden="true"/>{closeArmed ? 'Confirm close?' : `Close ${terms.noun}`}
          </Menu.Item>
        </> : can.closeReopen && pr.state === 'closed' ? <>
          <Menu.Separator/>
          <Menu.Item disabled={actionPending} onClick={() => void perform('reopen')}><RotateCcw size={14} aria-hidden="true"/>Reopen {terms.noun}</Menu.Item>
        </> : null}
        {can.deleteBranch && !open ? <>
          <Menu.Separator/>
          <Menu.Item className="is-danger" disabled={actionPending} onClick={confirmDeleteBranch}>
            <Trash2 size={14} aria-hidden="true"/>
            <span className="prd-menu-two"><span>{pendingAction === 'delete-branch' ? 'Deleting branch…' : 'Delete branch'}</span><span className="prd-menu-hint prd-mono">{pr.headRef}</span></span>
          </Menu.Item>
        </> : null}
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>;
}
