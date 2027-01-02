/**
 * One chat's usage, under the context meter: each model that served the chat with its turns, tokens and cost, the
 * tokens by kind, and a link to the Usage screen. A router chat lists one line per real model (the provider named it),
 * never the alias it was sent to. The running turn counts as it reports usage.
 */
import React, {useEffect, useState} from 'react';
import {invoke, subscribe} from '../bridge';
import {openUsageScreen} from '../store';
import {useStoreSelector} from '../useStore';
import {formatUsd} from '../../shared/model-catalog';
import {formatTokensCompact, type ChatUsageBreakdown} from '../../shared/usage-summary';
import {ModelCell, providerName, uncachedInput} from './usageParts';
import './usage-screen.css';

export function useChatUsage(chatId: string): {usage: ChatUsageBreakdown | null; error: string} {
  const [usage, setUsage] = useState<ChatUsageBreakdown | null>(null), [error, setError] = useState('');
  const status = useStoreSelector(state => state.snapshot?.chats.find(chat => chat.id === chatId)?.status);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    invoke('models.usage.chatModels', {chatId}).then(next => { if (live) { setUsage(next); setError(''); } }, cause => { if (live) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { live = false; };
  }, [chatId, status, tick]);
  useEffect(() => subscribe(event => { if (event.type === 'modelUsageChanged' && event.chatId === chatId) setTick(n => n + 1); }), [chatId]);
  return {usage, error};
}

export function ChatUsageView({usage, providers, alias, onOpenUsage}: {usage: ChatUsageBreakdown; providers: Parameters<typeof ModelCell>[0]['providers']; alias?: string; onOpenUsage?: () => void}): React.ReactElement {
  const f = usage.figures, routes = [...new Set(usage.rows.filter(row => row.served).map(row => row.providerId))];
  return <section className="chat-usage" aria-label="Usage by model" data-testid="chat-usage">
    <div className="chat-usage-head"><h3>Usage by model</h3><span>{f.costUsd === null ? `${formatTokensCompact(f.tokens)} tokens` : `${formatUsd(f.costUsd)} · ${formatTokensCompact(f.tokens)} tokens`}</span></div>
    {routes.length > 0 && <p className="chat-usage-served" data-testid="chat-usage-served">{alias ? `${alias} on ` : 'Served through '}{routes.map(id => providerName(providers, id)).join(', ')}{alias ? ` answered with ${usage.rows.filter(row => row.served).length === 1 ? 'this model' : 'these models'}` : ''}</p>}
    {usage.rows.length === 0 ? <p className="usage-empty">No token usage reported yet.</p> : <ul className="chat-usage-list">
      {usage.rows.map(row => {
        const turns = Math.round(row.figures.turns);
        return <li key={`${row.providerId}:${row.model}`} className="chat-usage-row" data-testid="chat-usage-row">
          <ModelCell providers={providers} row={row} via={false} />
          <b>{row.figures.costUsd === null ? '—' : formatUsd(row.figures.costUsd)}</b>
          <span className="chat-usage-detail">{turns} {turns === 1 ? 'turn' : 'turns'} · {formatTokensCompact(row.figures.input)} in · {formatTokensCompact(row.figures.output)} out{row.figures.cached ? ` · ${formatTokensCompact(row.figures.cached)} cached` : ''}{row.figures.requests > 1 ? ` · ${row.figures.requests} requests` : ''}{row.running && <span className="chat-usage-live"> · running</span>}</span>
        </li>;
      })}
    </ul>}
    {f.tokens > 0 && <div className="chat-usage-kinds" role="list" aria-label="Tokens by type">
      {([['Input', uncachedInput(f)], ['Cache read', f.cached], ['Output', f.output], ['Reasoning', f.reasoning]] as const).map(([label, value]) => <span key={label} role="listitem"><small>{label}</small><b>{formatTokensCompact(value)}</b></span>)}
    </div>}
    {onOpenUsage && <button type="button" className="chat-usage-open" onClick={onOpenUsage}>Open Usage →</button>}
  </section>;
}

export function ChatUsage({chatId}: {chatId: string}): React.ReactElement {
  const {usage, error} = useChatUsage(chatId);
  const providers = useStoreSelector(state => state.providers.value);
  const alias = useStoreSelector(state => { const chat = state.snapshot?.chats.find(entry => entry.id === chatId); return chat ? state.providers.value?.find(p => p.id === chat.providerId)?.models.find(m => m.id === chat.model)?.name ?? chat.model : undefined; });
  if (!usage) return <section className="chat-usage" aria-label="Usage by model"><p className="usage-empty">{error ? `Usage unavailable: ${error}` : 'Loading…'}</p></section>;
  return <ChatUsageView usage={usage} providers={providers} {...(alias ? {alias} : {})} onOpenUsage={openUsageScreen} />;
}
