/** Shared pieces of the Usage screen and the chat usage popover (kept out of the lazy Usage chunk). */
import React from 'react';
import type {ProviderInfo} from '../../shared/protocol';
import type {UsageFigures, UsageModelRow} from '../../shared/usage-summary';
import {ProviderLogo, providerBrand} from './ProviderLogo';
import {ModelMark, cleanProviderName, modelLabel} from './modelVendor';

export function providerName(providers: readonly ProviderInfo[] | undefined, id: string): string {
  const row = providers?.find(entry => entry.id === id);
  return row ? cleanProviderName(row.name) : id === 'unknown' ? 'Unknown provider' : id;
}
export function ProviderMark({providers, id, size = 16}: {providers: readonly ProviderInfo[] | undefined; id: string; size?: number}) {
  const row = providers?.find(entry => entry.id === id);
  return <ProviderLogo id={id} name={row?.name ?? id} endpoint={row?.endpoint} size={size} />;
}
export function ModelCell({providers, row, via = true}: {providers: readonly ProviderInfo[] | undefined; row: Pick<UsageModelRow, 'providerId' | 'model' | 'served'>; via?: boolean}) {
  const provider = providers?.find(entry => entry.id === row.providerId) ?? {id: row.providerId, name: row.providerId};
  const known = providers?.find(entry => entry.id === row.providerId)?.models.find(model => model.id === row.model);
  return <span className="usage-model-cell">
    <ModelMark model={{id: row.model, name: known?.name ?? row.model, ...(known?.group ? {group: known.group} : {})}} provider={provider} size={14} />
    <span className="usage-model-name" title={`${row.model} · ${providerName(providers, row.providerId)}`}>{known?.name ?? modelLabel(row.model)}</span>
    {row.served && via && <span className="usage-served" title="Served model: the provider named it as the one that answered, so a router alias is counted against its real model.">via {providerName(providers, row.providerId)}</span>}
  </span>;
}

/** Input that was neither read from nor written to the cache. */
export const uncachedInput = (f: UsageFigures) => Math.max(0, f.input - f.cached - f.cacheWrite);

/** A provider's chart colour: its brand's muted hue when it has one (Claude warm, OpenAI neutral), else the next free
 *  muted colour in order. Muted token mixes live in usage-screen.css. */
export function providerColors(ids: readonly string[], providers: readonly ProviderInfo[] | undefined): Map<string, string> {
  const BRAND: Record<string, number> = {openai: 1, claude: 2, anthropic: 2, gemini: 3, ollama: 5, lmstudio: 5};
  const out = new Map<string, string>(), used = new Set<number>();
  for (const id of ids) { const row = providers?.find(entry => entry.id === id); const slot = BRAND[providerBrand(id, row?.name, row?.endpoint) ?? '']; if (slot && !used.has(slot)) { out.set(id, `var(--usage-series-${slot})`); used.add(slot); } }
  let next = 1;
  for (const id of ids) { if (out.has(id)) continue; while (used.has(next) && next < 6) next++; out.set(id, `var(--usage-series-${next})`); used.add(next); }
  return out;
}
