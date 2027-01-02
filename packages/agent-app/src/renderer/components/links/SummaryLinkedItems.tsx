/**
 * The summary card's linked pull requests and issues (#1331 part 4): every link with its state, checks or comments.
 *
 * Adapted from T3 Code (https://github.com/pingdotgg/t3code, commit 62a7f1bc), MIT License, Copyright (c) 2026 T3 Tools Inc.:
 * the linked rows of the thread details card (`apps/web/src/components/ThreadStatusIndicators.tsx` ThreadPullRequestsMiniList
 * and `apps/web/src/components/chat/ThreadDetailsIssueRows.tsx`, compact). Full licence text: licenses/t3code-MIT.txt.
 */
import React from 'react';
import {MessageSquare} from 'lucide-react';
import {chatLinkKey, chatLinkUrl, type ChatLink} from '../../../shared/chat-links';
import {useLinkedItem} from '../../chatLinks';
import {openBrowserTab, openLinkedItemsTab, openPullResource} from '../../store';
import {LinkGlyph, linkTitle, useChatFolderIds, useChatLinks} from './linkShared';
import './links.css';

const SHOWN = 6;

function checksText(checks: {passed: number; failed: number; pending: number} | undefined): string {
  if (!checks) return '';
  const total = checks.passed + checks.failed + checks.pending;
  if (!total) return '';
  if (checks.failed) return `${checks.failed} of ${total} failing`;
  if (checks.pending) return `${checks.pending} awaiting action`;
  return 'All checks passed';
}

function SummaryLinkRow({link, chatId, folderIds}: {link: ChatLink; chatId: string; folderIds: readonly string[]}): React.ReactElement {
  const state = useLinkedItem(link, folderIds);
  const open = () => {
    const url = state.pr?.url || state.issue?.url || chatLinkUrl(link);
    if (link.kind === 'pr' && state.folderId) openPullResource(state.folderId, link.number, `#${link.number} · ${link.repo.split('/')[1]}`, url, chatId);
    else openBrowserTab(url);
  };
  const checks = link.kind === 'pr' && state.pr?.state === 'open' ? checksText(state.checks) : '';
  return <button type="button" className="summary-row summary-link-row" data-link-kind={link.kind} onClick={open} title={`${link.repo} #${link.number}`}>
    <span className="summary-row-icon" aria-hidden="true"><LinkGlyph link={link} state={state} size={15}/></span>
    <span className="summary-link-text">
      <span className="summary-link-title">{linkTitle(link, state)}</span>
      <span className="summary-link-meta">
        <span>#{link.number}</span>
        {checks && <span>{checks}</span>}
        {link.kind === 'issue' && state.issue && state.issue.comments > 0 && <span className="summary-link-comments"><MessageSquare size={11} aria-hidden="true"/>{state.issue.comments}</span>}
      </span>
    </span>
  </button>;
}

/** Nothing when the chat links nothing. */
export function SummaryLinkedItems({chatId}: {chatId: string}): React.ReactElement | null {
  const links = useChatLinks(chatId);
  const folderIds = useChatFolderIds(chatId);
  if (!links.length) return null;
  // Pull requests first, then issues, newest link first within each.
  const ordered = [...links.filter(link => link.kind === 'pr').reverse(), ...links.filter(link => link.kind === 'issue').reverse()];
  return <section className="summary-section" aria-label="Linked items" data-testid="summary-linked-items">
    <header className="summary-section-head"><span>Linked</span></header>
    {ordered.slice(0, SHOWN).map(link => <SummaryLinkRow key={chatLinkKey(link)} link={link} chatId={chatId} folderIds={folderIds}/>)}
    {ordered.length > SHOWN
      ? <button type="button" className="summary-row summary-more" onClick={() => openLinkedItemsTab(chatId)}><span className="summary-row-icon"/><span className="summary-row-label">View all {ordered.length}</span></button>
      : <button type="button" className="summary-row summary-more" onClick={() => openLinkedItemsTab(chatId)}><span className="summary-row-icon"/><span className="summary-row-label">Open Linked items</span></button>}
  </section>;
}
