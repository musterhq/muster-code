/**
 * Link to chat (#1331 part 4): a search palette over the unarchived chats (by title, project or folder name) that links a
 * pull request or an issue to the chosen chat. The PR header's ⋯ menu and the issue header's chain icon open it.
 *
 * Ported from T3 Code (https://github.com/pingdotgg/t3code, commit 62a7f1bc), MIT License, Copyright (c) 2026 T3 Tools Inc.:
 * `apps/web/src/components/ThreadLinkPicker.tsx`, the picker dialog of `apps/web/src/components/pullRequest/PullRequestThreadLinks.tsx`
 * and `threadLinkMatcher` / `threadLinkCandidates` of `packages/client-runtime/src/threadLinkPicker.ts`. Adapted to Muster's
 * chats, runtime links and the command palette's look. Full licence text: licenses/t3code-MIT.txt.
 */
import React, {useId, useRef, useState} from 'react';
import {Dialog} from '@base-ui/react/dialog';
import {Check, Link2, MessageSquare, Search} from 'lucide-react';
import type {Chat, Snapshot} from '../../../shared/protocol';
import {chatLinkKey, type ChatLinkTarget} from '../../../shared/chat-links';
import {linkChat} from '../../chatLinks';
import {notifyError} from '../../store';
import {useStoreSelector} from '../../useStore';
import {Tip} from '../Tooltip';
import '../spotlight-search.css';
import './links.css';

/** 2 for the whole phrase, 1 when every word matches somewhere, else 0 (T3 threadLinkMatcher). */
export function chatLinkMatcher(query: string): (text: string) => number {
  const phrase = query.trim().toLocaleLowerCase();
  if (!phrase) return () => 2;
  const words = phrase.split(/\s+/).filter(Boolean);
  return text => {
    const haystack = text.toLocaleLowerCase();
    return haystack.includes(phrase) ? 2 : words.every(word => haystack.includes(word)) ? 1 : 0;
  };
}
/** Unarchived chats ranked by the match, then most recently updated (T3 threadLinkCandidates). */
export function chatLinkCandidates(snapshot: Snapshot | null | undefined, query: string): {chat: Chat; place: string}[] {
  if (!snapshot) return [];
  const matches = chatLinkMatcher(query);
  const place = (chat: Chat) => snapshot.projects.find(project => project.id === chat.projectId)?.name ?? snapshot.folders.find(folder => folder.id === chat.folderId)?.name ?? '';
  return snapshot.chats.filter(chat => !chat.archived)
    .map(chat => ({chat, place: place(chat), rank: matches(`${chat.title} ${place(chat)}`)}))
    .filter(entry => entry.rank > 0)
    .sort((a, b) => b.rank - a.rank || b.chat.updatedAt.localeCompare(a.chat.updatedAt))
    .map(({chat, place}) => ({chat, place}));
}

const NOUN = {pr: 'pull request', issue: 'issue'} as const;

export function LinkToChatPalette({target, open, onOpenChange, onLinked}: {target: ChatLinkTarget; open: boolean; onOpenChange: (open: boolean) => void; onLinked?: (chatId: string) => void}): React.ReactElement | null {
  if (!open) return null;
  return <Dialog.Root open onOpenChange={next => { if (!next) onOpenChange(false); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="spotlight-backdrop"/>
      <Dialog.Popup className="spotlight-panel link-palette" aria-label={`Link ${NOUN[target.kind]} to a chat`} data-testid="link-to-chat-palette">
        <Dialog.Title className="sr-only">Link {NOUN[target.kind]} to a chat</Dialog.Title>
        <ChatLinkPicker target={target} onDone={chatId => { onOpenChange(false); onLinked?.(chatId); }}/>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

function ChatLinkPicker({target, onDone}: {target: ChatLinkTarget; onDone: (chatId: string) => void}): React.ReactElement {
  const snapshot = useStoreSelector(state => state.snapshot);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const key = chatLinkKey(target);
  const candidates = chatLinkCandidates(snapshot, query);
  const linked = (chat: Chat) => !!chat.links?.some(link => chatLinkKey(link) === key);
  const index = Math.min(active, Math.max(0, candidates.length - 1));
  const select = async (chat: Chat) => {
    if (pending || linked(chat)) return;
    setPending(true);
    try { await linkChat(chat.id, target, 'user'); onDone(chat.id); }
    catch (cause) { setPending(false); notifyError(cause); }
  };
  return <>
    <label className="spotlight-search-field">
      <Search size={16} aria-hidden="true"/>
      <input ref={input} autoFocus type="text" value={query} disabled={pending} placeholder="Search chats or projects..." aria-label="Choose a chat" role="combobox" aria-expanded aria-controls={listId}
        aria-activedescendant={candidates.length ? `link-chat-row-${index}` : undefined} autoComplete="off" spellCheck={false} maxLength={256}
        onChange={event => { setQuery(event.target.value); setActive(0); }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setActive(Math.min(candidates.length - 1, index + 1)); }
          else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(Math.max(0, index - 1)); }
          else if (event.key === 'Enter') { if (event.nativeEvent.isComposing) return; event.preventDefault(); const row = candidates[index]; if (row) void select(row.chat); }
        }}/>
    </label>
    <div className="spotlight-results" id={listId} role="listbox" aria-label="Chats">
      {candidates.length === 0
        ? <div role="status" className="spotlight-empty">{query.trim() ? 'No matching active chats.' : 'No active chats found.'}</div>
        : <div className="spotlight-section">
          <div className="spotlight-section-label">Chats</div>
          {candidates.map(({chat, place}, position) => {
            const isLinked = linked(chat);
            return <button key={chat.id} id={`link-chat-row-${position}`} type="button" role="option" aria-selected={position === index} aria-disabled={pending || isLinked || undefined}
              className={`spotlight-row${isLinked ? ' is-disabled' : ''}`} data-active={position === index ? '' : undefined}
              onMouseEnter={() => setActive(position)} onClick={() => void select(chat)}>
              <span className="spotlight-row-icon"><MessageSquare size={14}/></span>
              <span className="spotlight-row-text">
                <span className="spotlight-row-title">{chat.title || 'Untitled chat'}</span>
                {place && <span className="spotlight-row-snippet">{place}</span>}
              </span>
              {isLinked && <span className="spotlight-row-location link-palette-linked"><Check size={13} aria-hidden="true"/>Linked</span>}
            </button>;
          })}
        </div>}
    </div>
  </>;
}

/** The header control that opens the palette ("Link to chat"), for the PR and issue headers. */
export function LinkToChatButton({target, className = 'icon-button'}: {target: ChatLinkTarget; className?: string}): React.ReactElement {
  const [open, setOpen] = useState(false);
  return <>
    <Tip label="Link to chat"><button type="button" className={className} aria-label="Link to chat" aria-haspopup="dialog" onClick={() => setOpen(true)}><Link2 size={15}/></button></Tip>
    <LinkToChatPalette target={target} open={open} onOpenChange={setOpen}/>
  </>;
}
