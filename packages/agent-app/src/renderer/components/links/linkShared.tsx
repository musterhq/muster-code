/**
 * Shared pieces of the Linked items surfaces (#1331 part 4): the chat's folders, state glyphs and short times.
 *
 * Adapted from T3 Code (https://github.com/pingdotgg/t3code, commit 62a7f1bc), MIT License, Copyright (c) 2026 T3 Tools Inc.:
 * the state presentation of `apps/web/src/components/pullRequest/pullRequestIcons.tsx` and
 * `apps/web/src/components/issue/issuePresentation.ts`. Full licence text: licenses/t3code-MIT.txt.
 */
import React, {useMemo} from 'react';
import {CircleCheck, CircleDot, CircleSlash, GitPullRequest} from 'lucide-react';
import type {Chat, Snapshot} from '../../../shared/protocol';
import type {ChatLink} from '../../../shared/chat-links';
import type {GitHubIssueSummary} from '../../../shared/domains/github-protocol';
import {summaryIssueState} from '../../../shared/issue-state';
import {useStoreSelector} from '../../useStore';
import {compactAge} from '../../relativeTime';
import {PrStateIcon} from '../GitStatus';
import type {LinkedItemState} from '../../chatLinks';

const NO_LINKS: readonly ChatLink[] = [];
const NO_FOLDERS: readonly string[] = [];

/** The folders a chat reads repositories from: its project's folders, else its own folder. */
export function chatFolderIds(snapshot: Snapshot | null | undefined, chat: Pick<Chat, 'folderId' | 'projectId'> | undefined): string[] {
  if (!snapshot || !chat) return [];
  const project = chat.projectId ? snapshot.projects.find(item => item.id === chat.projectId) : undefined;
  const ids = project?.folderIds.length ? [...(chat.folderId && project.folderIds.includes(chat.folderId) ? [chat.folderId] : []), ...project.folderIds.filter(id => id !== chat.folderId)] : chat.folderId ? [chat.folderId] : [];
  const known = new Set(snapshot.folders.filter(folder => !folder.missing).map(folder => folder.id));
  return ids.filter(id => known.has(id));
}
export function useChatFolderIds(chatId: string | undefined): readonly string[] {
  const key = useStoreSelector(state => { const chat = state.snapshot?.chats.find(item => item.id === chatId); return chatFolderIds(state.snapshot, chat).join('\n'); });
  return useMemo(() => key ? key.split('\n') : NO_FOLDERS, [key]);
}
export function useChatLinks(chatId: string | undefined): readonly ChatLink[] {
  return useStoreSelector(state => state.snapshot?.chats.find(item => item.id === chatId)?.links) ?? NO_LINKS;
}

/** "13m ago", "just now". */
export function ago(value: string | undefined, now = Date.now()): string {
  if (!value) return '';
  const age = compactAge(value, now);
  return !age ? '' : age === 'now' ? 'just now' : `${age} ago`;
}

export function issueStateLabel(issue: Pick<GitHubIssueSummary, 'state' | 'stateReason'>): string {
  // The Issues screen's vocabulary; a closed issue with no reason still reads as done here, as it always has.
  const state = summaryIssueState(issue);
  return state.name === 'Closed' ? 'Completed' : state.name;
}
/** Open: green dot · completed: merged violet tick · not planned / duplicate: grey slash. */
export function IssueStateIcon({issue, size = 14}: {issue?: Pick<GitHubIssueSummary, 'state' | 'stateReason'>; size?: number}): React.ReactElement {
  if (!issue) return <CircleDot size={size} className="git-state-icon link-state-unknown" aria-label="Waiting for host state"/>;
  const label = `${issueStateLabel(issue)} issue`;
  if (issue.state === 'open') return <CircleDot size={size} className="git-state-icon pr-state is-open" aria-label={label}/>;
  if (issue.stateReason === 'not_planned' || issue.stateReason === 'duplicate') return <CircleSlash size={size} className="git-state-icon pr-state is-draft" aria-label={label}/>;
  return <CircleCheck size={size} className="git-state-icon pr-state is-merged" aria-label={label}/>;
}
export function LinkGlyph({link, state, size = 14}: {link: ChatLink; state: LinkedItemState; size?: number}): React.ReactElement {
  if (link.kind === 'issue') return <IssueStateIcon issue={state.issue} size={size}/>;
  if (!state.pr) return <GitPullRequest size={size} className="git-state-icon link-state-unknown" aria-label="Waiting for host state"/>;
  return <PrStateIcon state={state.pr.state} draft={state.pr.draft} size={size}/>;
}
export function linkTitle(link: ChatLink, state: LinkedItemState): string {
  return (link.kind === 'pr' ? state.pr?.title : state.issue?.title) || link.repo;
}
