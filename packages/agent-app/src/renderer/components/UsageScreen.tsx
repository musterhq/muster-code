/**
 * Usage (route `usage`, opened from the sidebar): what every chat spent, from Muster's own turn ledger.
 *
 * The layout and the figures follow the reference app's usage page (MIT, see THIRD_PARTY_NOTICES.md): the headline cost
 * or token figure with its chats, each provider with its share, a daily chart per provider, the totals by token kind, a
 * share bar, a Model / Day breakdown and the rate-limit windows. Muster adds the top chats, and a router chat is broken
 * down by the models that actually served it (a "served" row), never by the alias it was sent to.
 */
import React, {useEffect, useMemo, useState} from 'react';
import {ArrowLeft, Info, RefreshCw} from 'lucide-react';
import {invoke, subscribe} from '../bridge';
import {closeSettings, selectChat} from '../store';
import {useStoreSelector} from '../useStore';
import {formatUsd} from '../../shared/model-catalog';
import {formatTokensCompact, type UsageFigures, type UsageModelRow, type UsageSummary} from '../../shared/usage-summary';
import type {ProviderInfo} from '../../shared/protocol';
import {UsageChart, type ChartSeries} from './UsageChart';
import {ModelCell, ProviderMark, providerColors, providerName, uncachedInput} from './usageParts';
import {resetLabel, useProviderUsages, windowName} from './ProviderUsage';
import './usage-screen.css';

export type UsageMetric = 'cost' | 'tokens' | 'limits';
export const USAGE_PERIODS = [{days: 7, label: '7 days'}, {days: 30, label: '30 days'}, {days: 90, label: '90 days'}] as const;
export const USAGE_METRICS: readonly {value: UsageMetric; label: string}[] = [{value: 'cost', label: 'Cost'}, {value: 'tokens', label: 'Tokens'}, {value: 'limits', label: 'Limits'}];
const PREFS_KEY = 'muster.usage.prefs.v1';
const readPrefs = (): {days: number; metric: UsageMetric} => {
  try { const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as {days?: number; metric?: UsageMetric}; return {days: USAGE_PERIODS.some(p => p.days === saved.days) ? saved.days! : 30, metric: USAGE_METRICS.some(m => m.value === saved.metric) ? saved.metric! : 'cost'}; } catch { return {days: 30, metric: 'cost'}; }
};
/** Muted series colours (usage-screen.css): token mixes that stay quiet on the black theme. */
export const seriesColor = (index: number) => `var(--usage-series-${(index % 6) + 1})`;
const percent = (value: number) => `${value >= 0.1 ? Math.round(value * 100) : (value * 100).toFixed(1)}%`;
const money = (value: number | null) => value === null ? '—' : formatUsd(value);
const turnsLabel = (n: number) => { const r = Math.round(n); return `${r.toLocaleString('en-US')} ${r === 1 ? 'turn' : 'turns'}`; };
const chatsLabel = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'chat' : 'chats'}`;
const formatDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'});

function Metric({label, value, title}: {label: string; value: string; title?: string}) {
  return <div className="usage-metric" title={title}><dt>{label}</dt><dd>{value}</dd></div>;
}

export interface ShareSegment { label: string; value: number; color: string }
export function UsageShareBar({label, segments, format}: {label: string; segments: readonly ShareSegment[]; format: (value: number) => string}) {
  const visible = segments.filter(segment => segment.value > 0), total = visible.reduce((sum, segment) => sum + segment.value, 0);
  if (total <= 0) return null;
  return <div className="usage-share">
    <h3>{label}</h3>
    <div className="usage-share-bar" aria-hidden="true">{visible.map(segment => <span key={segment.label} title={`${segment.label} · ${format(segment.value)} · ${percent(segment.value / total)}`} style={{flex: `${(segment.value / total) * 100} 1 0`, background: segment.color}} />)}</div>
    <ul aria-label={label}>{visible.map(segment => <li key={segment.label}><i style={{background: segment.color}} aria-hidden="true" /><span>{segment.label}</span> <b>{format(segment.value)}</b><span className="visually-hidden">, {percent(segment.value / total)}</span></li>)}</ul>
  </div>;
}
export function tokenSegments(f: UsageFigures): ShareSegment[] {
  return [
    {label: 'Input', value: uncachedInput(f), color: 'var(--usage-kind-input)'},
    {label: 'Cache read', value: f.cached, color: 'var(--usage-kind-cache-read)'},
    {label: 'Cache write', value: f.cacheWrite, color: 'var(--usage-kind-cache-write)'},
    {label: 'Reasoning', value: f.reasoning, color: 'var(--usage-kind-reasoning)'},
    {label: f.reasoning > 0 ? 'Other output' : 'Output', value: Math.max(0, f.output - f.reasoning), color: 'var(--usage-kind-output)'},
  ];
}

function LimitsSection({providers}: {providers: readonly ProviderInfo[] | undefined}) {
  const {rows, loaded} = useProviderUsages(true);
  const windows = rows.flatMap(row => [row.primary, row.secondary].filter(Boolean).map(window => ({row, window: window!})));
  if (!loaded) return <p className="usage-empty">Reading rate-limit windows…</p>;
  if (!windows.length) return <p className="usage-empty">No provider has reported rate-limit windows yet. Codex sign-ins and gateways that run through the Codex client report them after their first turn.</p>;
  return <section className="usage-limits" aria-label="Rate-limit windows">
    {rows.map(row => <div key={row.providerId} className="usage-limit-provider">
      <h3><ProviderMark providers={providers} id={row.providerId} size={16} />{providerName(providers, row.providerId)}{row.planType && <span className="usage-plan">{row.planType}</span>}</h3>
      {[row.primary, row.secondary].filter(Boolean).map((window, index) => <div key={index} className="usage-limit-row" role="img" aria-label={`${windowName(window!.windowMinutes)}: ${Math.round(window!.usedPercent)}% used, ${resetLabel(window!.resetsAt)}`}>
        <span className="usage-limit-name">{windowName(window!.windowMinutes)}</span>
        <span className="usage-limit-track"><span className={`usage-limit-fill${window!.usedPercent >= 90 ? ' is-high' : ''}`} style={{width: `max(${Math.min(100, Math.max(0, window!.usedPercent))}%, 4px)`}} /></span>
        <span className="usage-limit-value">{Math.round(window!.usedPercent)}%</span>
        <span className="usage-limit-reset">{resetLabel(window!.resetsAt)}</span>
      </div>)}
      <p className="usage-limit-source">{row.source === 'live' ? 'Reported live this session' : 'From the latest session log'} · updated {new Date(row.updatedAt).toLocaleString('en-US', {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'})}</p>
    </div>)}
  </section>;
}

export function UsageOverview({summary, metric, providers, onOpenChat}: {summary: UsageSummary; metric: 'cost' | 'tokens'; providers: readonly ProviderInfo[] | undefined; onOpenChat?: (chatId: string) => void}) {
  const [breakdown, setBreakdown] = useState<'model' | 'day'>('model');
  const figures = summary.figures;
  const colors = providerColors(summary.providers.map(row => row.providerId), providers);
  const colorOf = (providerId: string) => colors.get(providerId) ?? seriesColor(0);
  const series: ChartSeries[] = summary.providers.map(row => ({providerId: row.providerId, label: providerName(providers, row.providerId), color: colorOf(row.providerId)}));
  const value = (f: UsageFigures) => metric === 'tokens' ? f.tokens : f.costUsd ?? 0;
  const format = (n: number) => metric === 'tokens' ? formatTokensCompact(n) : formatUsd(n);
  const models = metric === 'tokens' ? summary.models : [...summary.models].sort((a, b) => (b.figures.costUsd ?? -1) - (a.figures.costUsd ?? -1) || b.figures.tokens - a.figures.tokens);
  const peak = models.reduce((max, row) => Math.max(max, value(row.figures)), 0);
  const unpricedShare = figures.tokens > 0 ? figures.unpricedTokens / figures.tokens : 0;
  return <div className="usage-overview">
    <section className="usage-top">
      <div className="usage-headline">
        <p className="usage-figure" data-testid="usage-headline">{metric === 'cost' ? money(figures.costUsd) : formatTokensCompact(figures.tokens)}</p>
        <p className="usage-sub">{chatsLabel(summary.chats)} · {turnsLabel(figures.turns)}{metric === 'cost' && ' · API estimate'}
          {metric === 'cost' && unpricedShare > 0 && <span className="usage-info" title={`The estimate leaves out ${percent(unpricedShare)} of tokens, on models without a known price. Add a price in Settings › Models.`}><Info size={12} aria-label="Unpriced usage" /></span>}</p>
        <ul className="usage-providers" aria-label="Providers">
          {summary.providers.map(row => <li key={row.providerId} data-testid="usage-provider">
            <div className="usage-provider-head">
              <span className="usage-provider-name"><i style={{background: colorOf(row.providerId)}} aria-hidden="true" /><ProviderMark providers={providers} id={row.providerId} size={16} /><span className="usage-provider-label">{providerName(providers, row.providerId)}</span><span className="usage-provider-chats">{chatsLabel(row.chats)}</span></span>
              <b>{metric === 'cost' ? money(row.figures.costUsd) : formatTokensCompact(row.figures.tokens)}</b>
            </div>
            <p>{metric === 'cost' ? row.figures.costUsd === null ? `No known price · ${formatTokensCompact(row.figures.tokens)} tokens` : `${percent(row.costShare)} of cost · ${formatTokensCompact(row.figures.tokens)} tokens` : `${percent(row.tokenShare)} of tokens · ${row.figures.costUsd === null ? 'no known price' : money(row.figures.costUsd)}`}</p>
          </li>)}
        </ul>
      </div>
      <div className="usage-chart-column">
        <h2>{metric === 'tokens' ? 'Daily processed tokens' : 'Daily cost'}</h2>
        <UsageChart days={summary.daily} series={series} metric={metric} format={format} formatDay={formatDay} />
      </div>
    </section>

    <section className="usage-section">
      <h2>Totals</h2>
      <dl className="usage-metrics">
        <Metric label="Processed tokens" value={formatTokensCompact(figures.tokens)} title={`${figures.tokens.toLocaleString('en-US')} tokens: input plus output`} />
        <Metric label="Cached input" value={formatTokensCompact(figures.cached)} />
        <Metric label="Uncached input" value={formatTokensCompact(uncachedInput(figures))} />
        <Metric label="Output" value={formatTokensCompact(figures.output)} />
        <Metric label="Reasoning" value={formatTokensCompact(figures.reasoning)} title="Part of output" />
        <Metric label="Cost" value={money(figures.costUsd)} />
      </dl>
    </section>

    {figures.tokens > 0 && <section className="usage-section usage-shares">
      <UsageShareBar label="Tokens by type" segments={tokenSegments(figures)} format={formatTokensCompact} />
      <UsageShareBar label={metric === 'cost' ? 'Cost by provider' : 'Tokens by provider'} segments={summary.providers.map(row => ({label: providerName(providers, row.providerId), value: value(row.figures), color: colorOf(row.providerId)}))} format={format} />
    </section>}

    <section className="usage-section">
      <div className="usage-section-head">
        <h2>Breakdown</h2>
        <div className="usage-segmented" role="radiogroup" aria-label="Usage breakdown">
          {(['model', 'day'] as const).map(option => <button key={option} type="button" role="radio" aria-checked={breakdown === option} onClick={() => setBreakdown(option)}>{option === 'model' ? 'Model' : 'Day'}</button>)}
        </div>
      </div>
      {breakdown === 'model' ? <table className="usage-table" data-testid="usage-models">
        <thead><tr><th className="usage-rank">#</th><th className="usage-wide">Model</th><th>Turns</th><th>Cost</th><th className="usage-optional">Share</th><th>Tokens</th></tr></thead>
        <tbody>{models.length === 0 ? <tr><td colSpan={6} className="usage-none">No activity in this window.</td></tr> : models.map((row, index) => {
          const v = value(row.figures), share = metric === 'tokens' ? row.tokenShare : row.figures.costUsd === null ? null : row.costShare;
          return <tr key={`${row.providerId}:${row.model}`} data-testid="usage-model-row">
            <td className="usage-rank">{index + 1}</td>
            <td className="usage-wide"><ModelCell providers={providers} row={row} />{v > 0 && peak > 0 && <div className="usage-bar" aria-hidden="true"><span style={{width: `max(0.5rem, ${(v / peak) * 100}%)`, background: colorOf(row.providerId)}} /></div>}</td>
            <td>{Math.round(row.figures.turns).toLocaleString('en-US')}</td>
            <td>{row.figures.costUsd === null ? <span className="usage-dim">Unpriced</span> : formatUsd(row.figures.costUsd)}</td>
            <td className="usage-optional">{share === null ? '' : percent(share)}</td>
            <td>{formatTokensCompact(row.figures.tokens)}</td>
          </tr>;
        })}</tbody>
      </table> : <table className="usage-table usage-days">
        <thead><tr><th className="usage-wide">Day</th>{series.map(s => <th key={s.providerId}>{s.label}</th>)}<th>Total</th><th>Tokens</th></tr></thead>
        <tbody>{summary.daily.filter(day => day.figures.tokens > 0).reverse().map(day => <tr key={day.day}><td className="usage-wide">{formatDay(day.day)}</td>{series.map(s => <td key={s.providerId} className="usage-dim">{formatUsd(day.byProvider[s.providerId]?.costUsd ?? 0)}</td>)}<td>{money(day.figures.costUsd)}</td><td className="usage-dim">{formatTokensCompact(day.figures.tokens)}</td></tr>)}
          {summary.daily.every(day => day.figures.tokens === 0) && <tr><td colSpan={series.length + 3} className="usage-none">No activity in this window.</td></tr>}</tbody>
      </table>}
    </section>

    <section className="usage-section">
      <h2>Top chats</h2>
      {summary.topChats.length === 0 ? <p className="usage-empty">No chat has reported usage in this window.</p> : <table className="usage-table" data-testid="usage-chats">
        <thead><tr><th className="usage-wide">Chat</th><th>Turns</th><th>Cost</th><th>Tokens</th></tr></thead>
        <tbody>{summary.topChats.map(chat => <tr key={chat.chatId} data-testid="usage-chat-row">
          <td className="usage-wide"><span className="usage-chat-title">{onOpenChat ? <button type="button" className="usage-chat-link" onClick={() => onOpenChat(chat.chatId)}>{chat.title}</button> : chat.title}</span>
            <span className="usage-chat-models" aria-label="Models">{chat.models.map(model => <ModelCell key={model} providers={providers} row={{providerId: chat.providerId ?? 'unknown', model, served: false}} />)}</span></td>
          <td>{Math.round(chat.figures.turns).toLocaleString('en-US')}</td>
          <td>{money(chat.figures.costUsd)}</td>
          <td>{formatTokensCompact(chat.figures.tokens)}</td>
        </tr>)}</tbody>
      </table>}
      {summary.truncated && <p className="usage-note">This window holds more turns than one read covers, so these totals are lower bounds.</p>}
    </section>
  </div>;
}

export function UsageScreen(): React.ReactElement {
  const [prefs, setPrefs] = useState(readPrefs);
  const [summary, setSummary] = useState<UsageSummary | null>(null), [error, setError] = useState(''), [refreshing, setRefreshing] = useState(false), [tick, setTick] = useState(0);
  const providers = useStoreSelector(state => state.providers.value);
  const update = (patch: Partial<typeof prefs>) => setPrefs(current => { const next = {...current, ...patch}; try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* preferences are optional */ } return next; });
  useEffect(() => {
    let live = true;
    setRefreshing(true);
    invoke('models.usage.summary', {days: prefs.days, utcOffsetMinutes: -new Date().getTimezoneOffset()}).then(next => { if (live) { setSummary(next); setError(''); } }, cause => { if (live) setError(cause instanceof Error ? cause.message : String(cause)); }).finally(() => { if (live) setRefreshing(false); });
    return () => { live = false; };
  }, [prefs.days, tick]);
  // A finished turn lands in the ledger; usage events while a turn runs refresh the screen, at most every few seconds.
  useEffect(() => { let timer: ReturnType<typeof setTimeout> | undefined; const off = subscribe(event => { if (event.type !== 'modelUsageChanged' || timer) return; timer = setTimeout(() => { timer = undefined; setTick(n => n + 1); }, 4000); }); return () => { off(); if (timer) clearTimeout(timer); }; }, []);
  const metric = prefs.metric;
  const windowLabel = useMemo(() => summary ? `${formatDay(summary.sinceDay)} to ${formatDay(summary.untilDay)}` : '', [summary]);
  return <section className="settings-screen usage-screen" aria-label="Usage" onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); closeSettings(); } }}>
    <header className="settings-topbar usage-topbar">
      <button className="settings-back" onClick={closeSettings}><ArrowLeft size={15} />Back to app</button>
      <h1 className="usage-title">Usage</h1>
      {metric !== 'limits' && <span className="usage-window">{windowLabel}</span>}
      <div className="usage-controls">
        {metric !== 'limits' && <div className="usage-segmented" role="radiogroup" aria-label="Usage period">
          {USAGE_PERIODS.map(period => <button key={period.days} type="button" role="radio" aria-checked={prefs.days === period.days} onClick={() => update({days: period.days})}>{period.label}</button>)}
        </div>}
        <div className="usage-segmented" role="radiogroup" aria-label="Usage metric">
          {USAGE_METRICS.map(option => <button key={option.value} type="button" role="radio" aria-checked={metric === option.value} onClick={() => update({metric: option.value})}>{option.label}</button>)}
        </div>
        <button type="button" className="icon-button usage-refresh" aria-label="Refresh usage" aria-busy={refreshing || undefined} disabled={refreshing} onClick={() => setTick(n => n + 1)}><RefreshCw size={14} className={refreshing ? 'is-spinning' : undefined} /></button>
      </div>
    </header>
    <div className="settings-scroll"><div className="usage-content">
      {metric === 'limits' ? <LimitsSection providers={providers} />
        : error && !summary ? <p className="usage-empty" role="alert">Usage unavailable: {error}</p>
          : !summary ? <p className="usage-empty" aria-busy="true">Reading usage…</p>
            : <UsageOverview summary={summary} metric={metric} providers={providers} onOpenChat={chatId => void selectChat(chatId)} />}
    </div></div>
  </section>;
}
