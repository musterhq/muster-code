/**
 * #1249: the heights agent pages reported, per page and frame width, so a page that is mounted again (a reopened chat, a
 * virtualized transcript) opens at its last height instead of an estimate. Adapted from the reference's
 * apps/web/src/components/chat/htmlRenderHeights.ts (MIT; see THIRD-PARTY-NOTICES.md): at most 200 entries, written at most
 * every 500 ms and when the page hides; a page held at the fit cap may be growing without end, so its height is not kept.
 */
import {clampHtmlRenderFitHeight, HTML_RENDER_MAX_FIT_HEIGHT} from '../shared/html-render';

const STORAGE_KEY = 'muster:html-render-heights:v1';
const MAX_MEASUREMENTS = 200;
const pending = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | undefined;

const storage = (): Storage | undefined => { try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; } };

function readSaved(): Array<[string, number]> {
  try {
    const value = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? '[]') as unknown;
    return Array.isArray(value) ? value.filter((entry): entry is [string, number] => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' && Number.isInteger(entry[1])) : [];
  } catch { return []; }
}

function merged(saved: ReadonlyArray<[string, number]>): Array<[string, number]> {
  return [...saved.filter(([key]) => !pending.has(key)), ...pending].filter(([, height]) => height < HTML_RENDER_MAX_FIT_HEIGHT).slice(-MAX_MEASUREMENTS);
}

function flush(): void {
  if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
  if (pending.size === 0) return;
  try { storage()?.setItem(STORAGE_KEY, JSON.stringify(merged(readSaved()))); } catch { /* storage full or blocked: heights are only a hint */ }
  pending.clear();
}

export function renderHeightKey(renderId: string, width: number): string {
  return JSON.stringify([renderId, Math.round(width)]);
}

export function rememberRenderHeight(key: string, height: number): void {
  pending.delete(key);
  pending.set(key, clampHtmlRenderFitHeight(height));
  if (pending.size > MAX_MEASUREMENTS) pending.delete(pending.keys().next().value!);
  if (typeof window !== 'undefined') window.addEventListener('pagehide', flush, {once: true});
  if (timer === undefined) timer = setTimeout(flush, 500);
}

export function readRenderHeights(): Map<string, number> {
  return new Map(merged(readSaved()));
}
