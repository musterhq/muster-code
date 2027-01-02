/**
 * #1331: where the issue header's chat links go: the "Link to chat" button and the "Linked from n chats" chip.
 *
 * TODO(#1333): mount `LinkToChatButton` and `LinkedChatsChip` from `src/renderer/components/links/` here once #1333 lands,
 * passing `{kind: 'issue', host, repository, number, url, title}`. Until then this renders nothing, so the header keeps its
 * layout and no control offers a link that cannot be saved yet.
 */
import type React from 'react';

export interface IssueChatLinkTarget {kind: 'issue'; host: string; repository: string; number: number; url: string; title: string}

export function IssueChatLinksSlot(_props: {target: IssueChatLinkTarget}): React.ReactElement | null {
  return null;
}
