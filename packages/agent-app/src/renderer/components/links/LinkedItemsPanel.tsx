/**
 * Linked items (#1331 part 4): the chat's linked issues and pull requests in the resource pane, with a sort, a row menu
 * (Copy link / Open / Unlink from chat), a footer ("n linked · n open · synced …") and Link pull request.
 *
 * Ported from T3 Code (https://github.com/pingdotgg/t3code, commit 62a7f1bc), MIT License, Copyright (c) 2026 T3 Tools Inc.:
 * `apps/web/src/components/pullRequest/ThreadPullRequestsPanel.tsx` (ThreadPullRequestsPanel, EnabledThreadPullRequestsPanel,
 * LinkRow, the source labels and the footer) and the issue rows of `apps/web/src/components/chat/ThreadDetailsIssueRows.tsx`.
 * Adapted to Muster's runtime links, IPC and tokens. Full licence text: licenses/t3code-MIT.txt.
 */
import React, {useEffect, useState} from 'react';
import {Menu} from '@base-ui/react/menu';
import {ArrowDownUp, ArrowUpRight, Check, Link2, MessageSquare, MoreHorizontal, Plus, Unlink2} from 'lucide-react';
import {LINKED_SORTS, LINKED_SORT_LABELS, SOURCE_LABELS, chatLinkKey, chatLinkUrl, sortLinks, type ChatLink, type LinkedSort} from '../../../shared/chat-links';
import {invoke} from '../../bridge';
import {linkedItemState, rankStatus, readLinkedItem, unlinkChat, useLinkedItem, useLinkedItems, type LinkedItemState} from '../../chatLinks';
import {notifyError, openBrowserTab, openPullResource} from '../../store';
import {useStoreSelector} from '../../useStore';
import {useActiveNow} from '../../windowActivity';
import {CheckStateIcon} from '../GitStatus';
import {Tip} from '../Tooltip';
import {openLinkPullRequestDialog} from './LinkPullRequestDialog';
import {LinkGlyph, ago, issueStateLabel, linkTitle, useChatFolderIds, useChatLinks} from './linkShared';
import './links.css';

const SORT_STORAGE_KEY = 'muster.linkedItemsSort';
function readSort(): LinkedSort {
  try { const value = localStorage.getItem(SORT_STORAGE_KEY); if ((LINKED_SORTS as readonly string[]).includes(value ?? '')) return value as LinkedSort; } catch { /* default */ }
  return 'updated';
}

/** Opens a linked item: a pull request in its own review tab when a chat folder reads it, else on the host. */
function openLink(link: ChatLink, state: LinkedItemState, chatId: string): void {
  const url = state.pr?.url || state.issue?.url || chatLinkUrl(link);
  if (link.kind === 'pr' && state.folderId) openPullResource(state.folderId, link.number, `#${link.number} · ${link.repo.split('/')[1]}`, url, chatId);
  else openBrowserTab(url);
}

function ChecksGlyph({state}: {state: LinkedItemState}): React.ReactElement | null {
  const checks = state.checks;
  if (!checks || checks.passed + checks.failed + checks.pending === 0) return null;
  const tone = checks.failed ? 'failure' : checks.pending ? 'pending' : 'success';
  const label = checks.failed ? `${checks.failed} of ${checks.passed + checks.failed + checks.pending} checks failing` : checks.pending ? `${checks.pending} checks running` : 'All checks passed';
  return <Tip label={label}><span className="link-row-signal" role="img" aria-label={label}><CheckStateIcon tone={tone} size={13}/></span></Tip>;
}

function RowMenu({link, state, chatId, onUnlink}: {link: ChatLink; state: LinkedItemState; chatId: string; onUnlink: (link: ChatLink) => void}): React.ReactElement {
  const url = state.pr?.url || state.issue?.url || chatLinkUrl(link);
  return <Menu.Root>
    <Menu.Trigger className="icon-button link-row-menu" aria-label={`Actions for #${link.number}`}><MoreHorizontal size={14}/></Menu.Trigger>
    <Menu.Portal><Menu.Positioner side="bottom" align="end" sideOffset={4} className="file-action-positioner"><Menu.Popup className="ui-menu link-row-menu-popup" data-native-preview-overlay>
      <Menu.Item onClick={() => void invoke('clipboard.write', {text: url}).catch(notifyError)}><Link2 size={13}/>Copy link</Menu.Item>
      <Menu.Item onClick={() => openLink(link, state, chatId)}><ArrowUpRight size={13}/>Open</Menu.Item>
      <Menu.Item onClick={() => onUnlink(link)}><Unlink2 size={13}/>Unlink from chat</Menu.Item>
    </Menu.Popup></Menu.Positioner></Menu.Portal>
  </Menu.Root>;
}

/** One linked pull request (T3 LinkRow). */
function LinkRow({link, chatId, folderIds, showRepository, onUnlink, now}: {link: ChatLink; chatId: string; folderIds: readonly string[]; showRepository: boolean; onUnlink: (link: ChatLink) => void; now: number}): React.ReactElement {
  const state = useLinkedItem(link, folderIds);
  const pr = state.pr;
  const open = !pr || pr.state === 'open';
  const identity = `${link.repo}\n${SOURCE_LABELS[link.source]}\nlinked ${ago(link.addedAt, now)}`;
  return <div className="link-row" data-testid="linked-pr-row" data-link-kind="pr">
    <span className="link-row-glyph"><LinkGlyph link={link} state={state} size={15}/></span>
    <a className="link-row-main" href={pr?.url || chatLinkUrl(link)} onClick={event => { event.preventDefault(); openLink(link, state, chatId); }}>
      <span className="link-row-line">
        <Tip label={<span className="link-row-tip">{identity}</span>}><span className="link-row-number">{showRepository ? null : <span className="sr-only">{`${link.repo} `}</span>}#{link.number}</span></Tip>
        <span className="link-row-title">{linkTitle(link, state)}</span>
        {open && <span className="link-row-signals"><ChecksGlyph state={state}/></span>}
        {pr && <span className="link-row-stat"><span className="link-add">+{pr.additions}</span> <span className="link-del">−{pr.deletions}</span></span>}
      </span>
      <span className="link-row-line link-row-meta">
        {pr ? <>
          <span className="link-row-author"><span className="link-avatar" aria-hidden="true">{pr.author.slice(0, 1).toUpperCase()}</span>{pr.author}</span>
          {showRepository && <span className="link-row-repo">{link.repo}</span>}
          <span className="link-row-branches" title={`${pr.headRef} → ${pr.baseRef}`}>{pr.headRef} <span aria-hidden="true">→</span> {pr.baseRef}</span>
        </> : <span className="link-row-repo">{state.phase === 'unavailable' ? `${link.host}/${link.repo}` : 'Waiting for host state'}</span>}
        <span className="link-row-time">{pr ? ago(pr.updatedAt, now) : ''}</span>
      </span>
    </a>
    <span className="link-row-actions"><RowMenu link={link} state={state} chatId={chatId} onUnlink={onUnlink}/></span>
  </div>;
}

/** One linked issue (T3 ThreadDetailsIssueRows, full size). */
function IssueRow({link, chatId, folderIds, onUnlink, now}: {link: ChatLink; chatId: string; folderIds: readonly string[]; onUnlink: (link: ChatLink) => void; now: number}): React.ReactElement {
  const state = useLinkedItem(link, folderIds);
  const issue = state.issue;
  return <div className="link-row" data-testid="linked-issue-row" data-link-kind="issue">
    <span className="link-row-glyph"><LinkGlyph link={link} state={state} size={15}/></span>
    <a className="link-row-main" href={issue?.url || chatLinkUrl(link)} onClick={event => { event.preventDefault(); openLink(link, state, chatId); }}>
      <span className="link-row-line">
        <Tip label={<span className="link-row-tip">{`${link.repo}\n${SOURCE_LABELS[link.source]}\nlinked ${ago(link.addedAt, now)}`}</span>}><span className="link-row-number">#{link.number}</span></Tip>
        <span className="link-row-title">{linkTitle(link, state)}</span>
        {issue && issue.comments > 0 && <span className="link-row-comments" aria-label={`${issue.comments} comments`}><MessageSquare size={12} aria-hidden="true"/>{issue.comments}</span>}
      </span>
      <span className="link-row-line link-row-meta">
        {issue ? <>
          <span className="link-row-author"><span className="link-avatar" aria-hidden="true">{issue.author.slice(0, 1).toUpperCase()}</span>{issue.author}</span>
          <span className="link-row-repo">{link.repo}</span>
          <span className="link-row-state">{issueStateLabel(issue)}</span>
        </> : <span className="link-row-repo">{state.phase === 'unavailable' ? `${link.host}/${link.repo}` : 'Waiting for host state'}</span>}
        <span className="link-row-time">{issue ? ago(issue.updatedAt, now) : ''}</span>
      </span>
    </a>
    <span className="link-row-actions"><RowMenu link={link} state={state} chatId={chatId} onUnlink={onUnlink}/></span>
  </div>;
}

function SortMenu({value, onChange}: {value: LinkedSort; onChange: (sort: LinkedSort) => void}): React.ReactElement {
  return <Menu.Root>
    <Menu.Trigger className="link-sort" aria-label="Sort pull requests"><ArrowDownUp size={13} aria-hidden="true"/>Sort</Menu.Trigger>
    <Menu.Portal><Menu.Positioner side="bottom" align="end" sideOffset={4} className="file-action-positioner"><Menu.Popup className="ui-menu link-sort-popup" data-native-preview-overlay>
      <Menu.RadioGroup value={value}>{LINKED_SORTS.map(sort => <Menu.RadioItem key={sort} value={sort} closeOnClick onClick={() => onChange(sort)}>
        <span className="link-sort-label">{LINKED_SORT_LABELS[sort]}</span>{value === sort && <Check size={13} className="link-sort-check"/>}
      </Menu.RadioItem>)}</Menu.RadioGroup>
    </Menu.Popup></Menu.Positioner></Menu.Portal>
  </Menu.Root>;
}

export function LinkedItemsPanel({chatId}: {chatId: string}): React.ReactElement {
  const exists = useStoreSelector(state => !!state.snapshot?.chats.some(chat => chat.id === chatId));
  if (!exists) return <div className="links-empty" role="status"><p className="links-empty-title">Linked items unavailable</p><p className="links-empty-text">This chat is not available.</p></div>;
  return <EnabledLinkedItemsPanel chatId={chatId}/>;
}

function EnabledLinkedItemsPanel({chatId}: {chatId: string}): React.ReactElement {
  const links = useChatLinks(chatId);
  const folderIds = useChatFolderIds(chatId);
  const now = useActiveNow(30_000);
  const [sort, setSortState] = useState<LinkedSort>(readSort);
  const setSort = (next: LinkedSort) => { setSortState(next); try { localStorage.setItem(SORT_STORAGE_KEY, next); } catch { /* session only */ } };
  const live = useLinkedItems();
  const issues = links.filter(link => link.kind === 'issue');
  const pulls = links.filter(link => link.kind === 'pr');
  const folderKey = folderIds.join('\n');
  // Rows refresh when the panel opens; the minute poll keeps them current after.
  useEffect(() => { for (const link of links) void readLinkedItem(link, folderIds, true); }, [chatId, folderKey, links.length]);
  const sorted = sortLinks(pulls, sort, link => rankStatus(live.get(chatLinkKey(link))));
  const showRepository = new Set(pulls.map(link => `${link.host}/${link.repo}`.toLowerCase())).size > 1;
  // Rows drop a lone repository, so name it once where keyboard and touch users can read it.
  const sharedRepository = showRepository ? null : pulls[0]?.repo ?? null;
  const linkCount = pulls.length;
  const openCount = pulls.filter(link => { const state = linkedItemState(link); return (state?.pr?.state ?? 'open') === 'open'; }).length;
  let lastSynced: string | undefined;
  for (const link of links) { const at = live.get(chatLinkKey(link))?.syncedAt; if (at && (!lastSynced || at > lastSynced)) lastSynced = at; }
  const unlink = (link: ChatLink) => void unlinkChat(chatId, link).catch(notifyError);
  const openDialog = () => openLinkPullRequestDialog(chatId);
  const sortMenu = linkCount > 1 ? <SortMenu value={sort} onChange={setSort}/> : null;

  if (linkCount === 0 && issues.length === 0) {
    return <div className="links-empty" data-testid="linked-items-empty">
      <Link2 size={24} className="links-empty-glyph" aria-hidden="true"/>
      <p className="links-empty-title">No linked pull requests</p>
      <p className="links-empty-text">Pull requests the agent opens from this chat land here. Link one yourself from a URL or a number.</p>
      <button type="button" className="links-button" onClick={openDialog}><Plus size={13} aria-hidden="true"/>Link pull request</button>
    </div>;
  }
  return <div className="links-panel" data-testid="linked-items">
    <div className="links-list">
      {issues.length > 0 && <section aria-label="Linked issues" className="links-section">
        <h2 className="links-heading">Issues</h2>
        {issues.map(link => <IssueRow key={chatLinkKey(link)} link={link} chatId={chatId} folderIds={folderIds} onUnlink={unlink} now={now}/>)}
      </section>}
      {linkCount > 0 && <section aria-label="Linked pull requests" className="links-section">
        <div className={`links-heading-row${issues.length ? ' has-rule' : ''}`}>
          <h2 className="links-heading"><span>{issues.length ? 'Pull requests' : ''}</span>{sharedRepository && <span className="links-repo">{sharedRepository}</span>}</h2>
          {sortMenu}
        </div>
        {sorted.map(link => <LinkRow key={chatLinkKey(link)} link={link} chatId={chatId} folderIds={folderIds} showRepository={showRepository} onUnlink={unlink} now={now}/>)}
      </section>}
    </div>
    <footer className="links-footer">
      <span className="links-footer-facts">
        {linkCount > 0 && <><span>{linkCount} linked</span><span>{openCount} open</span></>}
        {lastSynced && <span>synced {ago(lastSynced, now)}</span>}
      </span>
      <button type="button" className="links-footer-action" onClick={openDialog}><Plus size={13} aria-hidden="true"/>Link pull request</button>
    </footer>
  </div>;
}
