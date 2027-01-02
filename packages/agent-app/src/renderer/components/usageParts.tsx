/** Shared pieces of the Usage screen and the chat usage popover (kept out of the lazy Usage chunk). */
import React from 'react';
import type {ProviderInfo} from '../../shared/protocol';
import type {UsageFigures, UsageModelRow} from '../../shared/usage-summary';
import {ProviderLogo} from './ProviderLogo';
import {ModelMark, cleanProviderName, modelLabel} from './modelVendor';

export function providerName(providers: readonly ProviderInfo[] | undefined, id: string): string {
  const row = providers?.find(entry => entry.id === id);
  return row ? cleanProviderName(row.name) : id === 'unknown' ? 'Unknown provider' : id;
}
export function ProviderMark({providers, id, size = 16}: {providers: readonly ProviderInfo[] | undefined; id: string; size?: number}) {
  const row = providers?.find(entry => entry.id === id);
  return <ProviderLogo id={id} name={row?.name ?? id} endpoint={row?.endpoint} size={size} />;
}
export function ModelCell({providers, row}: {providers: readonly ProviderInfo[] | undefined; row: Pick<UsageModelRow, 'providerId' | 'model' | 'served'>}) {
  const provider = providers?.find(entry => entry.id === row.providerId) ?? {id: row.providerId, name: row.providerId};
  const known = providers?.find(entry => entry.id === row.providerId)?.models.find(model => model.id === row.model);
  return <span className="usage-model-cell">
    <ModelMark model={{id: row.model, name: known?.name ?? row.model, ...(known?.group ? {group: known.group} : {})}} provider={provider} size={14} />
    <span className="usage-model-name" title={`${row.model} · ${providerName(providers, row.providerId)}`}>{known?.name ?? modelLabel(row.model)}</span>
    {row.served && <span className="usage-served" title="The provider named this model as the one that answered (a router alias resolved to its real model).">served</span>}
  </span>;
}

/** Input that was neither read from nor written to the cache. */
export const uncachedInput = (f: UsageFigures) => Math.max(0, f.input - f.cached - f.cacheWrite);
