/**
 * The Usage screen's daily chart: one smooth line (with a faint area) per provider over the window, a hover line and a
 * tooltip with every provider's figure and the total, and a screen-reader table with the same numbers.
 *
 * Ported from the reference app's UsageProviderChart (MIT, see THIRD_PARTY_NOTICES.md): the monotone curve, the nice
 * scale and the layered series are its engineering. Muster's version reads the summary's daily rows and colours each
 * series with a muted token colour so it sits quietly on the black theme.
 */
import React, {useLayoutEffect, useRef, useState} from 'react';
import type {UsageDay} from '../../shared/usage-summary';

const VIEW_WIDTH = 960, VIEW_HEIGHT = 260, TICK_COUNT = 4, PLOT_TOP = 8;
export type UsageChartMetric = 'tokens' | 'cost';
interface Point { x: number; y: number }
interface Segment { from: Point; c1: Point; c2: Point; to: Point }

/** Fritsch–Carlson tangents: the curve never overshoots a day's value. */
function monotoneTangents(points: readonly Point[]): number[] {
  const count = points.length;
  if (count < 2) return [0];
  const slopes: number[] = [];
  for (let i = 0; i < count - 1; i++) { const dx = points[i + 1]!.x - points[i]!.x, dy = points[i + 1]!.y - points[i]!.y; slopes.push(dx === 0 ? 0 : dy / dx); }
  const tangents = Array.from({length: count}, () => 0);
  tangents[0] = slopes[0] ?? 0; tangents[count - 1] = slopes[count - 2] ?? 0;
  for (let i = 1; i < count - 1; i++) { const prev = slopes[i - 1] ?? 0, next = slopes[i] ?? 0; tangents[i] = prev * next <= 0 ? 0 : (prev + next) / 2; }
  for (let i = 0; i < count - 1; i++) {
    const slope = slopes[i] ?? 0;
    if (slope === 0) { tangents[i] = 0; tangents[i + 1] = 0; continue; }
    const a = tangents[i]! / slope, b = tangents[i + 1]! / slope, magnitude = a * a + b * b;
    if (magnitude > 9) { const scale = 3 / Math.sqrt(magnitude); tangents[i] = scale * a * slope; tangents[i + 1] = scale * b * slope; }
  }
  return tangents;
}
function smoothCurve(points: readonly Point[]): Segment[] {
  if (points.length < 2) return [];
  const tangents = monotoneTangents(points), out: Segment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i]!, to = points[i + 1]!, dx = to.x - from.x;
    out.push({from, c1: {x: from.x + dx / 3, y: from.y + (tangents[i]! * dx) / 3}, c2: {x: to.x - dx / 3, y: to.y - (tangents[i + 1]! * dx) / 3}, to});
  }
  return out;
}
const curvePath = (segments: readonly Segment[]) => segments.length === 0 ? '' : segments.reduce((path, s) => `${path} C${s.c1.x.toFixed(2)},${s.c1.y.toFixed(2)} ${s.c2.x.toFixed(2)},${s.c2.y.toFixed(2)} ${s.to.x.toFixed(2)},${s.to.y.toFixed(2)}`, `M${segments[0]!.from.x.toFixed(2)},${segments[0]!.from.y.toFixed(2)}`);
const areaPath = (line: string) => line === '' ? '' : `${line} L${VIEW_WIDTH},${VIEW_HEIGHT} L0,${VIEW_HEIGHT} Z`;
/** 1-2-5 steps: tick labels read as round numbers. */
export function niceScale(peak: number, count: number, minStep: number): {max: number; ticks: number[]} {
  if (peak <= 0) return {max: 0, ticks: [0]};
  const raw = peak / count, magnitude = 10 ** Math.floor(Math.log10(raw)), normalized = raw / magnitude;
  const step = Math.max((normalized > 5 ? 10 : normalized > 2 ? 5 : normalized > 1 ? 2 : 1) * magnitude, minStep);
  const max = Math.ceil(peak / step) * step, ticks: number[] = [];
  for (let value = 0; value <= max + step * 1e-6; value += step) ticks.push(value);
  return {max, ticks};
}
const valueToY = (value: number, max: number) => max === 0 ? VIEW_HEIGHT : VIEW_HEIGHT - (value / max) * (VIEW_HEIGHT - PLOT_TOP);

export interface ChartSeries { providerId: string; label: string; color: string }

export function UsageChart({days, series, metric, format, formatDay}: {days: readonly UsageDay[]; series: readonly ChartSeries[]; metric: UsageChartMetric; format: (value: number) => string; formatDay: (day: string) => string}): React.ReactElement {
  const value = (day: UsageDay | undefined, providerId: string) => { const slot = day?.byProvider[providerId]; return slot ? metric === 'tokens' ? slot.tokens : slot.costUsd : 0; };
  // Layered series each start at zero, so the scale follows the highest single series, not the stacked sum.
  const peak = days.reduce((max, day) => series.reduce((inner, s) => Math.max(inner, value(day, s.providerId)), max), 0);
  const scale = niceScale(peak, TICK_COUNT, metric === 'tokens' ? 1 : 0.01);
  const stepX = days.length < 2 ? 0 : VIEW_WIDTH / (days.length - 1);
  const paths = series.map(s => {
    const line = curvePath(smoothCurve(days.map((day, index) => ({x: index * stepX, y: valueToY(value(day, s.providerId), scale.max)}))));
    return {...s, line, area: areaPath(line), total: days.reduce((sum, day) => sum + value(day, s.providerId), 0)};
  }).sort((a, b) => b.total - a.total);
  const [hover, setHover] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement | null>(null), tip = useRef<HTMLDivElement | null>(null), pointer = useRef<Point | null>(null);
  const place = () => {
    const box = plot.current, card = tip.current, at = pointer.current;
    if (!box || !card || !at) return;
    const gap = 12, width = card.offsetWidth, height = card.offsetHeight;
    const left = Math.min(Math.max(0, at.x + gap + width <= box.clientWidth ? at.x + gap : at.x - gap - width), Math.max(0, box.clientWidth - width));
    const top = Math.min(Math.max(0, at.y + gap + height <= box.clientHeight ? at.y + gap : at.y - gap - height), Math.max(0, box.clientHeight - height));
    box.style.setProperty('--usage-tip-left', `${left}px`); box.style.setProperty('--usage-tip-top', `${top}px`);
  };
  useLayoutEffect(() => { if (hover !== null) place(); }, [hover]);
  const move = (event: React.MouseEvent<HTMLDivElement>) => {
    const box = plot.current; if (!box || days.length === 0) return;
    const bounds = box.getBoundingClientRect(); if (bounds.width === 0) return;
    const x = Math.min(bounds.width, Math.max(0, event.clientX - bounds.left)), y = Math.min(bounds.height, Math.max(0, event.clientY - bounds.top));
    pointer.current = {x, y}; place();
    setHover(Math.min(days.length - 1, Math.round((x / bounds.width) * (days.length - 1))));
  };
  const hovered = hover === null ? undefined : days[hover];
  const total = (day: UsageDay | undefined) => series.reduce((sum, s) => sum + value(day, s.providerId), 0);
  const middle = days[Math.floor(days.length / 2)];
  return <div className="usage-chart" data-testid="usage-chart">
    <div className="usage-chart-body">
      <div className="usage-chart-axis" aria-hidden="true">
        {scale.ticks.map(tick => <span key={tick} style={{top: `${(valueToY(tick, scale.max) / VIEW_HEIGHT) * 100}%`}}>{tick === 0 ? '0' : format(tick)}</span>)}
      </div>
      <div ref={plot} className="usage-chart-plot" onMouseMove={move} onMouseLeave={() => { pointer.current = null; setHover(null); }}>
        <svg viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          {scale.ticks.map(tick => { const y = valueToY(tick, scale.max); return <line key={tick} className="usage-chart-grid" x1={0} x2={VIEW_WIDTH} y1={y} y2={y} vectorEffect="non-scaling-stroke" />; })}
          {paths.map(s => <path key={`a-${s.providerId}`} d={s.area} fill={s.color} fillOpacity={0.1} />)}
          {paths.map(s => <path key={`l-${s.providerId}`} d={s.line} fill="none" stroke={s.color} strokeWidth={1.75} vectorEffect="non-scaling-stroke" />)}
          {hover !== null && <line className="usage-chart-hover" x1={hover * stepX} x2={hover * stepX} y1={PLOT_TOP} y2={VIEW_HEIGHT} vectorEffect="non-scaling-stroke" />}
        </svg>
        {hovered && <div ref={tip} className="usage-chart-tip">
          <div className="usage-chart-tip-day">{formatDay(hovered.day)}</div>
          {series.map(s => <div key={s.providerId} className="usage-chart-tip-row"><span><i style={{background: s.color}} />{s.label}</span><b>{format(value(hovered, s.providerId))}</b></div>)}
          <div className="usage-chart-tip-row is-total"><span>Total</span><b>{format(total(hovered))}</b></div>
        </div>}
      </div>
    </div>
    <div className="usage-chart-days" aria-hidden="true"><span>{days[0] ? formatDay(days[0].day) : ''}</span><span>{middle ? formatDay(middle.day) : ''}</span><span>{days.at(-1) ? formatDay(days.at(-1)!.day) : ''}</span></div>
    <div className="visually-hidden">
      <table>
        <caption>{metric === 'tokens' ? 'Daily processed tokens by provider' : 'Daily cost by provider'}</caption>
        <thead><tr><th scope="col">Day</th>{series.map(s => <th key={s.providerId} scope="col">{s.label}</th>)}{series.length > 1 && <th scope="col">Total</th>}</tr></thead>
        <tbody>{days.map(day => <tr key={day.day}><th scope="row">{formatDay(day.day)}</th>{series.map(s => <td key={s.providerId}>{format(value(day, s.providerId))}</td>)}{series.length > 1 && <td>{format(total(day))}</td>}</tr>)}</tbody>
      </table>
    </div>
  </div>;
}
