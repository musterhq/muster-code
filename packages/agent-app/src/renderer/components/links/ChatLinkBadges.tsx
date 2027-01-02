/**
 * Sidebar chat row badges (#1331 part 4): the linked pull request count and the linked issue number (`⤴1 ⊙11`), each with
 * a short hover list; a click opens the chat's Linked items.
 *
 * Ported from T3 Code (https://github.com/pingdotgg/t3code, commit 62a7f1bc), MIT License, Copyright (c) 2026 T3 Tools Inc.:
 * `ThreadPullRequestBadgeControl`, `ThreadLinkedIssueBadgeControl`, `ThreadLinkBadge` and `LinkedItemsOverflow` of
 * `apps/web/src/components/ThreadStatusIndicators.tsx`. Adapted to Muster's sidebar, runtime links and tokens. Full licence
 * text: licenses/t3code-MIT.txt.
 */
import React from 'react';
import {CircleDot, GitPullRequest} from 'lucide-react';
import type {Chat} from '../../../shared/protocol';
import {chatLinkKey, type ChatLink} from '../../../shared/chat-links';
import {useLinkedItem} from '../../chatLinks';
import {openLinkedItemsTab, selectChat} from '../../store';
import {Tip} from '../Tooltip';
import {IssueStateIcon, LinkGlyph, issueStateLabel, linkTitle, useChatFolderIds} from './linkShared';
import './links.css';

// Hover previews stay short; the full list lives in Linked items.
const PREVIEW_LIMIT = 8;
const NO_LINKS: readonly ChatLink[] = [];

function MiniRow({link, folderIds}: {link: ChatLink; folderIds: readonly string[]}): React.ReactElement {
  const state = useLinkedItem(link, folderIds);
  return <li className="link-mini-row"><LinkGlyph link={link} state={state} size={13}/><span className="link-mini-title">{linkTitle(link, state)}</span><span className="link-mini-number">#{link.number}</span></li>;
}
function MiniList({links, folderIds}: {links: readonly ChatLink[]; folderIds: readonly string[]}): React.ReactElement {
  const hidden = links.length - PREVIEW_LIMIT;
  return <div className="link-mini"><ul className="link-mini-list">{links.slice(0, PREVIEW_LIMIT).map(link => <MiniRow key={chatLinkKey(link)} link={link} folderIds={folderIds}/>)}</ul>
    {hidden > 0 && <p className="link-mini-more">+{hidden} more in Linked items</p>}</div>;
}

/** `interactive`: the badges are buttons that open Linked items, with a hover list. The sidebar row keeps them as labels: its
 *  trailing zone yields to the row actions on hover, so the chat's summary card and Linked items carry the actions there. */
export function ChatLinkBadges({chat, interactive = false}: {chat: Pick<Chat, 'id' | 'links'>; interactive?: boolean}): React.ReactElement | null {
  const links = chat.links ?? NO_LINKS;
  const folderIds = useChatFolderIds(chat.id);
  const pulls = links.filter(link => link.kind === 'pr'), issues = links.filter(link => link.kind === 'issue');
  // A lone pull request's badge takes its state's colour; several read as open.
  const firstPull = useLinkedItem(pulls.length === 1 ? pulls[0] : undefined, folderIds);
  const firstIssue = useLinkedItem(issues.length === 1 ? issues[0] : undefined, folderIds);
  if (!links.length) return null;
  const openList = (event: React.MouseEvent) => { event.preventDefault(); event.stopPropagation(); void selectChat(chat.id).then(() => openLinkedItemsTab(chat.id)); };
  const stop = (event: React.SyntheticEvent) => event.stopPropagation();
  const pullLabel = pulls.length === 1 && firstPull.pr ? `Pull request #${pulls[0]!.number}: ${firstPull.pr.title}, ${firstPull.pr.draft && firstPull.pr.state === 'open' ? 'draft' : firstPull.pr.state}` : `${pulls.length} linked ${pulls.length === 1 ? 'pull request' : 'pull requests'}`;
  const issueLabel = issues.length === 1 ? `Issue #${issues[0]!.number}${firstIssue.issue ? `: ${firstIssue.issue.title}, ${issueStateLabel(firstIssue.issue)}` : ''}` : `${issues.length} linked issues`;
  const pullGlyph = pulls.length === 1 ? <LinkGlyph link={pulls[0]!} state={firstPull} size={12}/> : <GitPullRequest size={12} aria-hidden="true" className="git-state-icon pr-state is-open"/>;
  const issueGlyph = issues.length === 1 ? <IssueStateIcon issue={firstIssue.issue} size={12}/> : <CircleDot size={12} aria-hidden="true" className="git-state-icon pr-state is-open"/>;
  const issueText = issues.length === 1 ? issues[0]!.number : `+${issues.length}`;
  if (!interactive) return <span className="chat-link-badges" data-testid="chat-link-badges">
    {pulls.length > 0 && <span className="chat-link-badge" data-kind="pr" role="img" aria-label={pullLabel} title={pullLabel}>{pullGlyph}<span aria-hidden="true">{pulls.length}</span></span>}
    {issues.length > 0 && <span className="chat-link-badge" data-kind="issue" role="img" aria-label={issueLabel} title={issueLabel}>{issueGlyph}<span aria-hidden="true">{issueText}</span></span>}
  </span>;
  return <span className="chat-link-badges" data-testid="chat-link-badges">
    {pulls.length > 0 && <Tip side="right" label={<MiniList links={pulls} folderIds={folderIds}/>}>
      <button type="button" className="chat-link-badge" data-kind="pr" aria-label={pullLabel} onPointerDown={stop} onClick={openList}>{pullGlyph}<span aria-hidden="true">{pulls.length}</span></button>
    </Tip>}
    {issues.length > 0 && <Tip side="right" label={<MiniList links={issues} folderIds={folderIds}/>}>
      <button type="button" className="chat-link-badge" data-kind="issue" aria-label={issueLabel} onPointerDown={stop} onClick={openList}>{issueGlyph}<span aria-hidden="true">{issueText}</span></button>
    </Tip>}
  </span>;
}
