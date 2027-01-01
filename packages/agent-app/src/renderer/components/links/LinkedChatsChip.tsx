/**
 * The "💬 n" chip on a pull request or issue header (#1331 part 4): "Linked from n chats", with a popover of those chats.
 * Reads the runtime's reverse lookup (`chat.links.byTarget`) and follows `chatLinksChanged`.
 *
 * Ported from T3 Code (https://github.com/pingdotgg/t3code, commit 62a7f1bc), MIT License, Copyright (c) 2026 T3 Tools Inc.:
 * the `display="count"` chip of `apps/web/src/components/pullRequest/PullRequestThreadLinks.tsx` and the linked-threads list
 * of `apps/web/src/components/issue/IssueThreadLinks.tsx`. Adapted to Muster's IPC and tokens. Full licence text:
 * licenses/t3code-MIT.txt.
 */
import React, {useEffect, useState} from 'react';
import {Popover} from '@base-ui/react/popover';
import {MessageSquare} from 'lucide-react';
import {SOURCE_LABELS, chatLinkKey, type ChatLinkTarget, type LinkedChat} from '../../../shared/chat-links';
import {invoke, subscribe} from '../../bridge';
import {selectChat} from '../../store';
import {useStoreSelector} from '../../useStore';
import './links.css';

export function linkedChatsLabel(count: number): string {
  return count > 0 ? `Linked from ${count} ${count === 1 ? 'chat' : 'chats'}` : 'Linked chats';
}

/** The chats linking to `target`; re-read when any chat's links change. Keeps the last answer while it refreshes. */
export function useLinkedChats(target: ChatLinkTarget): LinkedChat[] | null {
  const key = chatLinkKey(target);
  const [chats, setChats] = useState<LinkedChat[] | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => void invoke('chat.links.byTarget', {kind: target.kind, host: target.host, repo: target.repo, number: target.number})
      .then(value => { if (live) setChats(value); }, () => undefined);
    read();
    const stop = subscribe(event => { if (event.type === 'chatLinksChanged') read(); });
    return () => { live = false; stop(); };
  }, [key]);
  return chats;
}

export function LinkedChatsChip({target, className = ''}: {target: ChatLinkTarget; className?: string}): React.ReactElement | null {
  const chats = useLinkedChats(target);
  const places = useStoreSelector(state => state.snapshot);
  const [open, setOpen] = useState(false);
  if (!chats?.length) return null;
  const label = linkedChatsLabel(chats.length);
  const place = (chat: LinkedChat) => places?.projects.find(project => project.id === chat.projectId)?.name ?? places?.folders.find(folder => folder.id === chat.folderId)?.name ?? '';
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className={`link-chip ${className}`.trim()} aria-label={label} title={label} data-testid="linked-chats-chip">
      <MessageSquare size={14} aria-hidden="true"/><span aria-hidden="true">{chats.length}</span>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="end" sideOffset={6} className="link-chip-positioner">
        <Popover.Popup className="link-chip-popup" data-native-preview-overlay aria-label={label} data-testid="linked-chats-popover">
          <p className="link-chip-heading">{label}</p>
          <ul className="link-chip-list">
            {chats.map(chat => <li key={chat.chatId}>
              <button type="button" className="link-chip-row" onClick={() => { setOpen(false); void selectChat(chat.chatId); }}>
                <MessageSquare size={14} aria-hidden="true" className="link-chip-row-icon"/>
                <span className="link-chip-row-text"><span className="link-chip-row-title">{chat.title || 'Untitled chat'}</span><span className="link-chip-row-meta">{[place(chat), SOURCE_LABELS[chat.source]].filter(Boolean).join(' · ')}</span></span>
                <span className="link-chip-row-tag">Linked chat</span>
              </button>
            </li>)}
          </ul>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
