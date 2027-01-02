import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Cpu, Search, Star } from 'lucide-react';
import type { ProviderInfo, ReasoningEffort } from '../../shared/protocol';
import { applyVisibility } from '../../shared/model-catalog';
import { ALL_TAB, FAVORITES_TAB, favoriteKey, initialPickerTab, pickerModels, pickerSections, type PickerModel, type PickerSelection } from '../../shared/model-picker';
import { useModelPolicy } from '../modelPolicy';
import { EFFORT_LABELS } from './composerMenus';
import { ProviderLogo } from './ProviderLogo';
import { cleanProviderName, EffortBars, EFFORT_HINTS, isRouterProvider, ModelMark, modelVendor } from './modelVendor';
import { Tip } from './Tooltip';
import './model-picker.css';
import {exhaustedUsage, reportsUsage, useSharedProviderUsage} from './ProviderUsage';

export const MODEL_FAVORITES_KEY = 'muster.composer.model-favorites.v1';
function readFavorites(): string[] {
  try { const value: unknown = JSON.parse(window.localStorage.getItem(MODEL_FAVORITES_KEY) ?? 'null'); return Array.isArray(value) && value.every(item => typeof item === 'string') ? value : []; } catch { return []; }
}
function writeFavorites(value: string[]): void {
  try { window.localStorage.setItem(MODEL_FAVORITES_KEY, JSON.stringify(value)); } catch { /* kept for this session only */ }
}

/** #920: the Fast row under the model list. Shown only for a model that offers a faster tier. */
export interface ModelPickerFast {
  /** The provider's name for the tier ("Fast") and the speed it quotes ("1.5x"). */
  label: string;
  speed?: string;
  /** The tier uses more of the account's usage or credits. */
  extraUsage: boolean;
  /** What the next message asks for. */
  enabled: boolean;
  /** A choice is being saved. */
  pending?: boolean;
  /** The account's credits, apart from its rate limits. */
  credits: string;
  /** Why standard speed would be used now; empty when Fast would be used. */
  fallback?: string;
  error?: string;
}

export interface ModelPickerProps {
  /** Providers whose models can be chosen (the host passes only ready ones). */
  providers: readonly ProviderInfo[];
  /** The current choice; the picker opens on its provider with it scrolled into view. */
  selected: PickerSelection | null;
  onSelect: (model: PickerModel) => void;
  /** providers.list state, for the loading and error notes. */
  phase?: string;
  error?: string;
  /** Accessible name of the listbox. */
  label?: string;
  listId?: string;
  /** A first row that is not a model ("Built-in default", "Use my default", "Folder default"). */
  emptyOption?: { label: string; selected: boolean; onSelect: () => void };
  optionDisabled?: (model: PickerModel) => boolean;
  optionTitle?: (model: PickerModel) => string | undefined;
  /** "N hidden by your model settings · Manage". */
  onManageHidden?: () => void;
  /** Reasoning levels of the chosen model; the segmented control shows when non-empty. */
  efforts?: readonly ReasoningEffort[];
  effort?: ReasoningEffort;
  onEffort?: (effort: ReasoningEffort) => void;
  effortLabel?: string;
  /** #920: the Fast row, with the choice's handler. Absent for a model with no faster tier. */
  fast?: ModelPickerFast;
  onFast?: (on: boolean) => void;
  /** Extra notes above the reasoning control. */
  notes?: React.ReactNode;
  /** Where focus lands on open: the search box (typing filters straight away) or the current option (roving focus). */
  initialFocus?: 'search' | 'selected';
  /** Tab out of the list (hosts that close on Tab). */
  onTabOut?: () => void;
}

/**
 * The one model picker: a provider rail (All, Favorites, each provider), a search that spans every provider, compact
 * one-line rows with only declared capabilities, `auto/…` router combos folded under "Auto routes", the hidden-models
 * note and the reasoning control. Hosts own the trigger and the popover shell; this renders the inside.
 */
export function ModelPicker(props: ModelPickerProps): React.ReactElement {
  const { providers, selected, onSelect, phase = 'ready', error, label = 'Available models', listId, emptyOption, optionDisabled, optionTitle,
    onManageHidden, efforts = [], effort, onEffort, effortLabel = 'Reasoning effort', fast, onFast, notes, initialFocus = 'search', onTabOut } = props;
  const policy = useModelPolicy();
  const usage = useSharedProviderUsage(providers.some(reportsUsage));
  const exhausted = new Set([...usage.values()].filter(row => exhaustedUsage(row)).map(row => row.providerId));
  const all = useMemo(() => pickerModels(providers), [providers]);
  const { shown, hidden } = useMemo(() => applyVisibility(all, policy, selected ? selected : undefined), [all, policy, selected?.providerId, selected?.model]);
  const railProviders = useMemo(() => providers.filter(provider => shown.some(model => model.providerId === provider.id)), [providers, shown]);
  const [favorites, setFavorites] = useState<string[]>(readFavorites);
  const [tab, setTab] = useState(() => initialPickerTab(railProviders.map(provider => provider.id), selected));
  const [query, setQuery] = useState('');
  const [openRoutes, setOpenRoutes] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const showRail = railProviders.length > 1;
  const favoriteCount = shown.filter(model => favorites.includes(favoriteKey(model))).length;
  // A tab whose provider went away (or favorites emptied) falls back to All instead of an empty list.
  const activeTab = !showRail ? ALL_TAB : tab === FAVORITES_TAB ? (favoriteCount ? tab : ALL_TAB) : tab === ALL_TAB || railProviders.some(provider => provider.id === tab) ? tab : ALL_TAB;
  const sections = useMemo(() => pickerSections(shown, providers, { tab: activeTab, query, favorites, selected }), [shown, providers, activeTab, query, favorites, selected?.providerId, selected?.model]);
  const routerStyle = (typeof window !== 'undefined' && window.localStorage.getItem('muster.design.router-style')) || 'c';
  const providerById = useMemo(() => new Map(providers.map(provider => [provider.id, provider])), [providers]);
  const routers = useMemo(() => new Set(providers.filter(isRouterProvider).map(provider => provider.id)), [providers]);
  const hintOf = (model: PickerModel): string => {
    const own = routers.has(model.providerId) && !model.id.includes('/') || /^auto\//i.test(model.id);
    const parts = [own ? (/^auto/i.test(model.id) ? 'Auto route' : 'Router agent') : ''];
    if (typeof model.contextWindow === 'number' && model.contextWindow > 0) parts.push(`${model.contextWindow >= 1e6 ? `${model.contextWindow / 1e6}M` : `${Math.round(model.contextWindow / 1000)}K`} context`);
    if (model.images) parts.push('images');
    return parts.filter(Boolean).join(' · ');
  };
  const options = () => Array.from(list.current?.querySelectorAll<HTMLElement>('[role="option"]:not(:disabled)') ?? []);

  // Open: the current choice is scrolled into view (and focused, for roving-focus hosts); otherwise the search box is.
  useLayoutEffect(() => {
    const current = list.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    if (initialFocus === 'selected') (current ?? options()[0])?.focus();
    else search.current?.focus();
    if (current && typeof current.scrollIntoView === 'function') current.scrollIntoView({ block: 'nearest' });
    // Mount only: later renders keep the user's own scroll and focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A new tab or search starts at the top of its list.
  useEffect(() => { if (list.current) list.current.scrollTop = 0; }, [activeTab, query]);

  const toggleFavorite = (key: string) => setFavorites(current => { const next = current.includes(key) ? current.filter(item => item !== key) : [...current, key]; writeFavorites(next); return next; });
  const toggleRoutes = (providerId: string) => setOpenRoutes(current => current.includes(providerId) ? current.filter(id => id !== providerId) : [...current, providerId]);
  const chooseTab = (id: string) => { setTab(id); setQuery(''); };
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const inSearch = event.target === search.current;
    if (event.key === 'Tab' && !inSearch && onTabOut) { onTabOut(); return; }
    if (inSearch && event.key === 'Enter') { const first = options()[0]; if (first) { event.preventDefault(); first.click(); } return; }
    const keys = inSearch ? ['ArrowDown', 'ArrowUp'] : ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const items = options();
    if (!items.length) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowDown' ? (at + 1) % items.length : (at <= 0 ? items.length - 1 : at - 1);
    items[next]?.focus();
  };

  const row = (model: PickerModel) => {
    const key = favoriteKey(model), favorite = favorites.includes(key);
    const isSelected = Boolean(selected && selected.providerId === model.providerId && selected.model === model.id);
    const provider = providerById.get(model.providerId) ?? { id: model.providerId, name: model.provider };
    const viaRouter = routers.has(model.providerId);
    const hint = hintOf(model);
    const via = viaRouter && routerStyle === 'b' ? `via ${cleanProviderName(model.provider)}` : '';
    return <div className="model-picker-row" key={key}>
      <button type="button" role="option" aria-selected={isSelected} tabIndex={-1} data-model={model.id} disabled={optionDisabled?.(model) ?? false}
        title={optionTitle?.(model) ?? `${model.provider} · ${model.id}`} onClick={() => onSelect(model)} className={via ? 'has-via' : undefined}>
        <ModelMark model={model} provider={provider} size={16} routerBadge={viaRouter && routerStyle === 'a' && model.id.includes('/') && !/^auto\//i.test(model.id)} />
        <span className="model-picker-label"><span className="model-picker-name">{model.name}</span>{via ? <span className="model-picker-via">{via}{hint ? ` · ${hint}` : ''}</span> : hint && <span className="model-picker-hint">{hint}</span>}</span>
        <span className="model-picker-check">{isSelected && <Check size={14} aria-hidden="true" />}</span>
      </button>
      <Tip label={favorite ? 'Remove favorite' : 'Add favorite'}><button type="button" className="model-picker-favorite" tabIndex={-1} aria-label={`${favorite ? 'Remove' : 'Add'} ${model.name} ${model.provider} ${favorite ? 'from' : 'to'} favorites`} aria-pressed={favorite} onClick={() => toggleFavorite(key)}><Star size={12} fill={favorite ? 'currentColor' : 'none'} /></button></Tip>
    </div>;
  };

  const loading = (phase === 'loading' || phase === 'idle') && !all.length;
  return <div ref={root} className={`model-picker${showRail ? ' has-rail' : ''}${efforts.length > 0 && onEffort ? ' has-effort' : ''}`} data-router-style={routerStyle} onKeyDown={onKeyDown}>
    {showRail && <div className="model-picker-rail" role="tablist" aria-label="Providers" aria-orientation="vertical">
      <Tip label="All providers"><button type="button" role="tab" aria-selected={activeTab === ALL_TAB && !query} aria-label="All providers" onClick={() => chooseTab(ALL_TAB)}><Cpu size={14} /></button></Tip>
      {favoriteCount > 0 && <Tip label="Favorites"><button type="button" role="tab" aria-selected={activeTab === FAVORITES_TAB && !query} aria-label="Favorites" onClick={() => chooseTab(FAVORITES_TAB)}><Star size={14} /></button></Tip>}
      {railProviders.map(provider => <Tip key={provider.id} label={provider.name}><button type="button" role="tab" aria-selected={activeTab === provider.id && !query} aria-label={provider.name} onClick={() => chooseTab(provider.id)}>
        <ProviderLogo id={provider.id} name={provider.name} endpoint={provider.endpoint} size={18} /></button></Tip>)}
    </div>}
    <div className="model-picker-pane">
      <label className="model-picker-search"><Search size={13} aria-hidden="true" /><input ref={search} type="search" aria-label="Search models" placeholder="Search models…" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div ref={list} id={listId} className="model-picker-list" role="listbox" aria-label={label}>
        {emptyOption && !query && <div className="model-picker-row"><button type="button" role="option" aria-selected={emptyOption.selected} tabIndex={-1} onClick={emptyOption.onSelect}>
          <span className="model-picker-name">{emptyOption.label}</span><span className="model-picker-check">{emptyOption.selected && <Check size={13} aria-hidden="true" />}</span></button></div>}
        {phase === 'error' ? <p className="model-picker-note is-error">{error ?? 'Models could not be loaded.'}</p>
          : loading ? <p className="model-picker-note" role="status">Loading models…</p>
            : !all.length ? <p className="model-picker-note">No runnable models reported.</p>
              : !sections.length ? <p className="model-picker-note">{query ? 'No models match this search.' : 'No models here.'}</p>
                : sections.map(section => {
                  const open = openRoutes.includes(section.providerId);
                  return <div key={section.providerId} className="model-picker-group" role="group" aria-label={section.title}>
                    <div className={`model-picker-section${routers.has(section.providerId) ? ' is-router' : ''}`} role="presentation">
                      {(() => { const provider = providerById.get(section.providerId); return provider ? <ProviderLogo id={provider.id} name={provider.name} endpoint={provider.endpoint} size={12} /> : null; })()}
                      <span className="model-picker-section-name">{cleanProviderName(section.title)}</span>
                      {routers.has(section.providerId) && routerStyle === 'c' && <span className="model-picker-router-tag">Router · {new Set(section.models.map(model => modelVendor(model)).filter(Boolean)).size} vendors</span>}{exhausted.has(section.providerId) && <span className="model-picker-limit"> · Limit reached</span>}</div>
                    {section.models.map(row)}
                    {section.routes.length > 0 && <>
                      <button type="button" className="model-picker-routes" tabIndex={-1} aria-expanded={open} onClick={() => toggleRoutes(section.providerId)}>
                        <ChevronRight size={12} aria-hidden="true" /><span>Auto routes</span><span className="model-picker-count">{section.routes.length}</span></button>
                      {open && section.routes.map(row)}
                    </>}
                  </div>;
                })}
      </div>
      {hidden.length > 0 && <p className="model-picker-note model-picker-hidden">{hidden.length} hidden by your model settings{onManageHidden && <> · <button type="button" onClick={onManageHidden}>Manage</button></>}</p>}
      {notes}
      {fast && onFast && <div className="model-picker-fast" data-testid="model-picker-fast">
        <div className="model-picker-fast-head">
          <span className="model-picker-effort-title">{fast.label}{fast.speed ? ` · ${fast.speed} speed` : ''}</span>
          <button type="button" role="switch" className="model-picker-switch" aria-label={`Use ${fast.label} when available`} aria-checked={fast.enabled} disabled={fast.pending} onClick={() => onFast(!fast.enabled)}><span /></button>
        </div>
        <p className="model-picker-fast-text">Same model and reasoning.{fast.extraUsage ? ' Can use more credits than standard speed.' : ''} Used only when this account’s credits cover it.</p>
        <p className="model-picker-fast-credits" data-testid="model-picker-fast-credits">{fast.credits}</p>
        {fast.fallback && <p className="model-picker-fast-fallback" role="status" data-testid="model-picker-fast-fallback">{fast.fallback}</p>}
        {fast.error && <p className="model-picker-fast-fallback is-error" role="alert">{fast.error}</p>}
      </div>}
    </div>
    {efforts.length > 0 && onEffort && <div className="model-picker-effort">
      <div className="model-picker-effort-head"><span className="model-picker-effort-title">Reasoning</span><span className="model-picker-effort-model">{(selected && all.find(model => model.providerId === selected.providerId && model.id === selected.model)?.name) ?? ''}</span></div>
      <div className="model-picker-levels" role="radiogroup" aria-label={effortLabel}>
        {efforts.map(value => <button key={value} type="button" role="radio" aria-checked={effort === value} onClick={() => onEffort(value)}>
          <EffortBars effort={value} size={12} /><span className="model-picker-level-text"><span>{EFFORT_LABELS[value]}</span><small>{EFFORT_HINTS[value]}</small></span>{effort === value && <Check size={14} aria-hidden="true" />}</button>)}
      </div>
      <p className="model-picker-effort-keys"><kbd>⌥</kbd><kbd>E</kbd> cycles</p>
    </div>}
  </div>;
}
