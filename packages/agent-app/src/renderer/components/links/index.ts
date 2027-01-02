/** #1331 part 4: chat ↔ pull request / issue links. The PR and issue headers (parts 2 and 3) mount `LinkToChatPalette`
 *  (or `LinkToChatButton`) and `LinkedChatsChip` from here. */
export {LinkToChatPalette, LinkToChatButton, chatLinkCandidates, chatLinkMatcher} from './LinkToChatPalette';
export {LinkedChatsChip, linkedChatsLabel, useLinkedChats} from './LinkedChatsChip';
export {LinkedItemsPanel} from './LinkedItemsPanel';
export {LinkPullRequestDialogHost, openLinkPullRequestDialog, closeLinkPullRequestDialog} from './LinkPullRequestDialog';
export {ChatLinkBadges} from './ChatLinkBadges';
export {SummaryLinkedItems} from './SummaryLinkedItems';
