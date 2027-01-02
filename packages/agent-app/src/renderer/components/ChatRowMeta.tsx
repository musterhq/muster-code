/**
 * Round 2 (item 4): what a sidebar chat row says about its chat besides the title: the provider's mark, the sub-agents
 * still working, and the folder in lists that mix folders. The linked pull request and issue are ChatLinkBadges.
 *
 * Only data the renderer already holds is read:
 * - provider and model: `chat.providerId` / `chat.model`, matched against the loaded provider list;
 * - sub-agents: the chat's cached timeline (`state.timelines`), which the renderer keeps for open chats only. A chat in
 *   the background shows no count until the snapshot carries one (see NOTES: missing data).
 */
import React from 'react';
import {Bot} from 'lucide-react';
import type {Chat} from '../../shared/protocol';
import {useStoreSelector} from '../useStore';
import {getSubagentActivity} from '../subagentActivity';
import {ModelMark, shortModelName} from './modelVendor';
import {Tip} from './Tooltip';

// ---- Round 2 selector (renderer-only) ---------------------------------------------------------------------------------
/** Sub-agents of this chat that are working now, from its cached timeline; 0 when the timeline is not loaded. */
export function useRunningSubagents(chatId: string): number {
  return useStoreSelector(state => {
    const items = state.timelines[chatId]?.value;
    return items ? getSubagentActivity(items).counts.working : 0;
  });
}
// -----------------------------------------------------------------------------------------------------------------------

/** The chat's provider as a 14px mark (the model's vendor where the provider is a router), with the model in the tooltip. */
export function ChatProviderMark({chat}: {chat: Pick<Chat, 'providerId' | 'model'>}): React.ReactElement | null {
  const provider = useStoreSelector(state => state.providers.value?.find(item => item.id === chat.providerId));
  if (!provider) return null;
  const model = provider.models.find(item => item.id === chat.model) ?? {id: chat.model, name: chat.model};
  const label = `${shortModelName(model.name)} · ${provider.name}`;
  return <span className="chat-row-provider" role="img" aria-label={label} title={label} data-testid="chat-row-provider"><ModelMark model={model} provider={provider} size={14}/></span>;
}

/** "⚙ 3": sub-agents working in this chat right now. Nothing once they finish. */
export function ChatSubagentBadge({chatId}: {chatId: string}): React.ReactElement | null {
  const running = useRunningSubagents(chatId);
  if (!running) return null;
  const label = `${running} ${running === 1 ? 'sub-agent' : 'sub-agents'} working`;
  return <Tip label={label}><span className="chat-link-badge chat-subagent-badge" role="img" aria-label={label} data-testid="chat-row-subagents"><Bot size={12} aria-hidden="true"/><span aria-hidden="true">{running}</span></span></Tip>;
}
