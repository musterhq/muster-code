import React from 'react';
import { Route } from 'lucide-react';
import type { ProviderInfo, ReasoningEffort } from '../../shared/protocol';
import { ProviderLogo, type BrandKey } from './ProviderLogo';
import { PluginIcon } from './PluginIcon';

/** The company that made a model, read from its id, router group (`owned_by`) or name. Undefined for a router's own agents ("Advisor"). */
export function modelVendor(model: { id: string; name: string; group?: string }, providerId?: string): BrandKey | undefined {
  if (providerId === 'claude-code') return 'claude';
  if (providerId && /^(openai-direct|codex)/.test(providerId)) return 'openai';
  const hay = `${model.group ?? ''} ${model.id} ${model.name}`.toLowerCase();
  if (/\b(claude|anthropic)\b/.test(hay)) return 'claude';
  if (/\b(gpt|openai|o\d)\b|gpt-/.test(hay)) return 'openai';
  if (/\b(gemini|google)\b/.test(hay)) return 'gemini';
  if (/\bdeepseek\b/.test(hay)) return 'deepseek';
  if (/\bmistral\b/.test(hay)) return 'mistral';
  // Local model tags ("qwen3-coder:30b") run on the user's own server.
  if (/:\d+(\.\d+)?b\b/.test(hay)) return 'ollama';
  return undefined;
}

/** A router serves several vendors' models behind one endpoint (OmniRoute, OpenRouter, a team gateway). */
export function isRouterProvider(provider: Pick<ProviderInfo, 'id' | 'name' | 'models' | 'endpoint'>): boolean {
  if (/route|router|gateway/i.test(`${provider.id} ${provider.name} ${provider.endpoint ?? ''}`)) return true;
  const vendors = new Set(provider.models.slice(0, 40).map(model => modelVendor(model)).filter(Boolean));
  return vendors.size > 1;
}

/** "Hybrow OmniRoute (explicit models)" → "Hybrow OmniRoute": config detail stays in Settings. */
export const cleanProviderName = (name: string): string => name.replace(/\s*\([^)]*\)\s*$/, '').replace(/^Local:\s*/, '');

/** A model's mark: its vendor's glyph, else the provider's; a router's row can carry a small router badge (option A). */
export function ModelMark({ model, provider, size = 16, routerBadge = false }: { model: { id: string; name: string; group?: string }; provider: Pick<ProviderInfo, 'id' | 'name' | 'endpoint'> & { models?: ProviderInfo['models'] }; size?: number; routerBadge?: boolean }): React.ReactElement {
  const vendor = modelVendor(model, provider.id);
  // A router's own agents ("Advisor", "auto/fast") have bare ids; vendor models are "vendor/model".
  const prefix = model.id.includes('/') && !/^auto\//i.test(model.id) ? model.id.split('/')[0] : '';
  const routerOwn = !vendor && !prefix && isRouterProvider({ ...provider, models: [] } as Pick<ProviderInfo, 'id' | 'name' | 'models' | 'endpoint'>);
  return <span className={`model-mark${routerBadge ? ' has-router-badge' : ''}${vendor ? ` is-${vendor}` : routerOwn ? ' is-router-own' : ''}`} style={{ width: size, height: size }} aria-hidden="true">
    {vendor ? <ProviderLogo id={provider.id} name={provider.name} brand={vendor} size={size} />
      : routerOwn ? <Route size={size - 2} strokeWidth={1.75} />
        : prefix ? <PluginIcon name={prefix} seed={prefix} shape="round" size={size} />
          : <ProviderLogo id={provider.id} name={provider.name} endpoint={provider.endpoint} size={size} />}
    {routerBadge && <span className="model-mark-badge"><Route size={7} strokeWidth={2.6} /></span>}
  </span>;
}

const LEVELS: ReasoningEffort[] = ['low', 'medium', 'high', 'xhigh'];
/** Four ascending bars, the chosen level's bars lit: effort at a glance in the chip and the picker. */
export function EffortBars({ effort, size = 12 }: { effort: ReasoningEffort; size?: number }): React.ReactElement {
  const lit = LEVELS.indexOf(effort) + 1;
  return <svg className="effort-bars" width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
    {[0, 1, 2, 3].map(i => <rect key={i} x={i * 3} y={9 - i * 2.5} width="2" height={3 + i * 2.5} rx=".6" className={i < lit ? 'is-lit' : ''} />)}
  </svg>;
}
export const EFFORT_HINTS: Record<ReasoningEffort, string> = { low: 'Quick edits', medium: 'Everyday work', high: 'Hard problems', xhigh: 'Deepest, slowest' };

export {shortModelName} from './modelNames.ts';

/** "claude-sonnet-5-5" → "Sonnet 5.5", "gpt-6-codex" → "GPT-6 Codex", tags stay as typed. */
export function modelLabel(id: string | undefined): string {
  if (!id) return '';
  if (id.includes(':')) return id;
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id);
  if (claude) return `${claude[1][0].toUpperCase()}${claude[1].slice(1)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}`;
  const cap = (part: string) => part ? part[0].toUpperCase() + part.slice(1) : part;
  const parts = id.split('/').at(-1)!.split('-');
  if (/^gpt$/i.test(parts[0]) && parts[1]) return ['GPT-' + parts[1], ...parts.slice(2).map(cap)].join(' ');
  return parts.map(cap).join(' ');
}
