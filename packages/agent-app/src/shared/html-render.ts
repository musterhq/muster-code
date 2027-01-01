/**
 * Agent pages shown inline in the transcript (`render_html`) and the theme they are drawn in. Pure: shared by main (the
 * tool, the served document), the renderer (the card, the frame) and the tests.
 *
 * Portions adapted from T3 Code (https://github.com/pingdotgg/t3code), packages/shared/src/htmlRender.ts at commit
 * 13aa882c22d584de5388dfce3b3ca413387ba059: the theme-variable contract (names that follow the app's tokens, live updates
 * through a parent message, a fragment for the first paint), the page layout and theme guidance given to the agent, the
 * file-name rules and the strict readers of frame messages. #1249: brought up to commit
 * 9bf4e55bd7f03c805e43b791a77ba9beb1723c7e of the same file and of apps/server/src/htmlRender/HtmlRender.ts and
 * apps/server/src/mcp/toolkits/html/tools.ts: the frame height limits, the widths a page is measured at and how the frame
 * picks a height for its width, the height follower that holds a page chasing its own height, the viewport-height check,
 * the full token set with contrast-lifted accent, and the layout, theme and page-rule wording given to the agent.
 * Copyright (c) 2026 T3 Tools Inc., MIT License; see THIRD-PARTY-NOTICES.md and licenses/t3code-MIT.txt.
 */

export const HTML_RENDER_TOOL = 'render_html';
/** #1249: the check step. Renders a page off-screen and answers with a PNG, its content height and console messages. */
export const HTML_PREVIEW_TOOL = 'preview_html';
export const PREVIEW_OPEN_TOOL = 'preview_open';
export const PREVIEW_CLOSE_TOOL = 'preview_close';
/** One page, inline CSS and JS. Bigger dashboards belong in a file opened with preview_open. */
export const HTML_RENDER_MAX_BYTES = 512_000;
export const HTML_RENDER_MAX_TITLE = 160;

// ---- frame heights (#1249) --------------------------------------------------------------------------------------------

/** The frame height an agent may ask for (render_html `height`). */
export const HTML_RENDER_MIN_HEIGHT = 80;
export const HTML_RENDER_MAX_HEIGHT = 2000;
/** The frame fits the live page up to this height. It only stops a page that grows with its frame (vh is rejected). */
export const HTML_RENDER_MAX_FIT_HEIGHT = 20_000;
/** Widths a page is measured at when it is shown: phones, narrow windows, the reply column and wide windows. */
export const HTML_RENDER_MEASURE_WIDTHS = [320, 375, 430, 520, 640, 728, 860, 1000, 1144] as const;
/** The reply column on a desktop window. */
export const HTML_RENDER_COLUMN_WIDTH = 728;
/** preview_html widths. */
export const HTML_PREVIEW_MIN_WIDTH = 240;
export const HTML_PREVIEW_MAX_WIDTH = 1600;
const MAX_MEASURED_HEIGHTS = 24;

export type HtmlRenderHeights = ReadonlyArray<readonly [width: number, height: number]>;
/** What the frame needs to size itself: the agent's height (80-2000) and the heights measured per width, if any. */
export interface HtmlRenderSize { height: number; heights?: HtmlRenderHeights }

export const clampHtmlRenderHeight = (height: number): number => Math.min(HTML_RENDER_MAX_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.round(height)));
export const clampHtmlRenderFitHeight = (contentHeight: number): number => Math.min(HTML_RENDER_MAX_FIT_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.ceil(contentHeight)));

/** Measured heights as stored: at most 24, integer widths 1-10000, finite heights; any bad entry drops the whole list. Sorted by width. */
export function readMeasuredHeights(value: unknown): Array<[number, number]> | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MEASURED_HEIGHTS) return undefined;
  const heights = value.flatMap(entry => Array.isArray(entry) && entry.length === 2 && Number.isInteger(entry[0]) && entry[0] >= 1 && entry[0] <= 10_000 && typeof entry[1] === 'number' && Number.isFinite(entry[1])
    ? [[entry[0] as number, clampHtmlRenderFitHeight(Math.round(entry[1]))] as [number, number]] : []);
  return heights.length === value.length ? heights.sort((left, right) => left[0] - right[0]) : undefined;
}

/** The taller of the two measured neighbours of `width`, because a breakpoint between them can pick either layout. */
function measuredHeight(heights: HtmlRenderHeights, width: number): number {
  const above = heights.findIndex(([measured]) => measured >= width);
  if (above === -1) return heights[heights.length - 1]![1];
  const low = heights[above]![0] === width ? above : Math.max(0, above - 1);
  return Math.max(heights[low]![1], heights[above]![1]);
}

/** A frame that cannot fit its page (a phone): the measured height for its width, capped by the agent's height when that is smaller. */
export function htmlRenderFrameHeight(size: HtmlRenderSize, width: number): number {
  const heights = size.heights;
  if (!heights || heights.length === 0) return clampHtmlRenderHeight(size.height);
  const cap = measuredHeight(heights, HTML_RENDER_COLUMN_WIDTH) > size.height ? size.height : HTML_RENDER_MAX_HEIGHT;
  return clampHtmlRenderHeight(Math.min(cap, measuredHeight(heights, width)));
}

/** The inline frame: the page's own height once it reports; before that, the nearest measured width (inside the measured range). */
export function htmlRenderFitHeight(size: HtmlRenderSize, width: number, contentHeight?: number): number {
  if (contentHeight !== undefined) return clampHtmlRenderFitHeight(contentHeight);
  const heights = size.heights;
  if (!heights?.length || width < heights[0]![0] || width > heights[heights.length - 1]![0]) return htmlRenderFrameHeight(size, width);
  const nearest = heights.reduce((best, sample) => Math.abs(sample[0] - width) < Math.abs(best[0] - width) ? sample : best);
  return clampHtmlRenderFitHeight(nearest[1]);
}

const GROWTH_PAUSE_MS = 300;
/**
 * Holds the frame of a page that chases its height, until its width changes: once it keeps changing direction, or until it
 * shrinks once it keeps growing. A chasing page is quiet while the frame pauses and grows right after; the second pause is
 * longer, so steady growth cannot match both.
 */
export function htmlRenderHeightFollower(now: () => number = () => performance.now()): (reported: number, width: number, apply: (height: number) => void) => void {
  let previous: number | undefined, previousWidth: number | undefined, direction = 0, flips: number[] = [], flipHeld = false, grows: number[] = [], chases = 0, resumedAt = -Infinity;
  let pause: ReturnType<typeof setTimeout> | undefined;
  return (reported, width, apply) => {
    const at = now();
    const paused = pause !== undefined;
    clearTimeout(pause); pause = undefined;
    // Changes count as the frame shows them, so a page past the fit cap is never held.
    const height = clampHtmlRenderFitHeight(reported);
    if (width !== previousWidth) {
      previousWidth = width; direction = 0; flips = []; flipHeld = false; grows = []; chases = 0; resumedAt = -Infinity; previous = height;
      return apply(height);
    }
    if (flipHeld) return apply(previous!);
    const shown = previous ?? height;
    const next = Math.sign(height - shown);
    if (next !== 0 && next === -direction) { flips = [...flips.filter(time => at - time < 1000), at]; flipHeld = flips.length >= 4; }
    if (next !== 0) direction = next;
    if (flipHeld) { previous = Math.max(height, shown); return apply(previous); }
    if (next < 0 || paused) { grows = []; chases = 0; }
    else if (next > 0) {
      if (chases === 2) return apply(shown);
      grows = [...grows.filter(time => at - time < 2000), at];
      chases = at - resumedAt <= GROWTH_PAUSE_MS ? chases + 1 : 0;
      if (chases > 0 || grows.length >= 8) {
        if (chases < 2) pause = setTimeout(() => { pause = undefined; grows = []; resumedAt = now(); previous = height; apply(height); }, GROWTH_PAUSE_MS * (chases + 1));
        return apply(shown);
      }
    }
    previous = height;
    apply(height);
  };
}

// ---- page rules (#1249) -----------------------------------------------------------------------------------------------

// Stylesheets, style attributes and scripts (which may write either) are checked; comments are skipped whole. Unclosed
// comments, tags or quotes run to the end, so every pattern stays linear.
const TAG_BODY = String.raw`(?:=[\t\n\f\r ]*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]*)|[^>])*`;
const HTML_CSS_SOURCE = new RegExp(String.raw`<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<script(?=[\s/>])(${TAG_BODY})(?:>|$)([\s\S]*?)(?:<\/script\s*>|$)|<style(?=[\s/>])${TAG_BODY}(?:>|$)([\s\S]*?)(?:<\/style\s*>|$)|<[a-z](${TAG_BODY})`, 'gi');
// Inside a tag, other attributes' quoted values (a title that mentions style=) are skipped.
const TAG_STYLE = /\sstyle\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\s>]+))|=\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]*)/gi;
// A script is not markup, so any style block or attribute it spells out is taken.
const SCRIPT_STYLE = /<!--[\s\S]*?(?:-->|$)|<style(?=[\s/>])[^>]*(?:>|$)([\s\S]*?)(?:<\/style\s*>|$)|\sstyle\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\s>]+))/gi;
// vb and vmax follow the frame height too; vmin stays, as the frame width caps it.
const VIEWPORT_HEIGHT_LENGTH = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?[sld]?v(?:h|b|max)(?![\w-])`;
// The lookbehind skips base64 runs (an inlined image that happens to hold "1vh") and identifiers such as `.h-100vmax`.
const VIEWPORT_HEIGHT_UNIT = new RegExp(String.raw`(?<![\w.+/\\-])${VIEWPORT_HEIGHT_LENGTH}`, 'i');
// In CSS, comments, strings and unquoted url() bodies are skipped whole, so a length may follow `/` (`*/100vh`, `14px/3vh`).
const CSS_VIEWPORT_HEIGHT_UNIT = new RegExp(String.raw`\\[\s\S][\w-]*|url\((?!\s*["'])[^)]*\)?|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n\f])*"?|'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n\f])*'?|((?<![\w.+\\-])${VIEWPORT_HEIGHT_LENGTH})`, 'gi');
// height:100% (or min-height is fine) on a rule whose selector is html or body: the frame fits the page, so the page must not fit the frame.
const ROOT_FULL_HEIGHT = /(?:^|[{};,])\s*((?:html|body|:root)(?:\s*,\s*(?:html|body|:root))*)\s*\{[^}]*?(?<![\w-])height\s*:\s*100%/gi;

const ENTITIES: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', colon: ':', semi: ';', lpar: '(', rpar: ')', period: '.', percnt: '%', num: '#'};
/** A style attribute is CSS once its character references are decoded. */
function decodeAttribute(value: string): string {
  return value.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));?/gi, (match, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : undefined;
    if (code !== undefined) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    return ENTITIES[name!.toLowerCase()] ?? match;
  });
}
const findInCss = (css: string) => { for (const [, found] of css.matchAll(CSS_VIEWPORT_HEIGHT_UNIT)) if (found !== undefined) return found; return undefined; };
const findInStyleAttributes = (tag: string) => {
  for (const [, ...values] of tag.matchAll(TAG_STYLE)) for (const css of values) { const found = css === undefined ? undefined : findInCss(decodeAttribute(css)); if (found !== undefined) return found; }
  return undefined;
};
const findInScript = (script: string) => {
  for (const [, ...captures] of script.matchAll(SCRIPT_STYLE)) for (const css of captures) { const found = css === undefined ? undefined : VIEWPORT_HEIGHT_UNIT.exec(css)?.[0]; if (found !== undefined) return found; }
  return undefined;
};

/** The first viewport-height length (`100vh`, `50dvh`, `1vmax`, `20svb`…) the page's styles or scripts use, if any. */
export function findViewportHeightUnit(html: string): string | undefined {
  for (const [, scriptTag, script, sheet, tag] of html.matchAll(HTML_CSS_SOURCE)) {
    const found = script !== undefined ? (findInStyleAttributes(scriptTag ?? '') ?? findInScript(script)) : tag !== undefined ? findInStyleAttributes(tag) : findInCss(sheet ?? '');
    if (found !== undefined) return found;
  }
  return undefined;
}

/** `html`, `body` or `:root` given height:100% in a stylesheet, if any (the selector, as written). */
export function findRootFullHeight(html: string): string | undefined {
  for (const [, , , sheet] of html.matchAll(HTML_CSS_SOURCE)) {
    if (!sheet) continue;
    const css = sheet.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ');
    const match = new RegExp(ROOT_FULL_HEIGHT.source, 'i').exec(css);
    if (match) return match[1]!.replace(/\s+/g, ' ');
  }
  return undefined;
}

/** Why the page cannot be shown as written (a size that follows the frame), or undefined. Checked by render_html and preview_html. */
export function htmlRenderPageProblem(html: string): string | undefined {
  const unit = findViewportHeightUnit(html);
  if (unit) return `The page uses a viewport height unit (${unit}). The frame grows to fit the page, so a size that follows the viewport makes it grow again and again. Let content set the height, or use fixed pixel heights.`;
  const root = findRootFullHeight(html);
  if (root) return `The page sets height:100% on ${root}. The frame grows to fit the page, so the page must not take its height from the frame. Remove it and let content set the height.`;
  return undefined;
}
/** How the tool result names the stored page, so the transcript card finds it again after a restart. */
export const HTML_RENDER_REF = /\bmuster-html:([a-f0-9]{32})\b/;
export const htmlRenderRef = (id: string) => `muster-html:${id}`;
/** #829: how an update in place (render_html with `replaces`) names the page it changed. Never read as a page of its own. */
export const HTML_RENDER_UPDATE_REF = /\bmuster-html-update:([a-f0-9]{32})\b/;
export const htmlRenderUpdateRef = (id: string) => `muster-html-update:${id}`;
/** The page id in a `replaces` argument: `muster-html:<id>` (or the bare id); undefined for anything else. */
export function htmlRenderRefId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return /^[a-f0-9]{32}$/.test(text) ? text : /^muster-html:([a-f0-9]{32})$/.exec(text)?.[1];
}

export interface HtmlRenderRecord {
  id: string;
  chatId: string;
  title: string;
  html: string;
  /** The agent asked for network access (remote scripts, images, fonts, fetch over https). */
  networkRequested: boolean;
  /** Granted: by the person on the card, or up front in a Full access chat. Never by the page itself. */
  networkAllowed: boolean;
  createdAt: string;
  /** #829: the first page of the chain this page updated in place (render_html `replaces`). */
  replaces?: string;
  /** #1249: the frame height the agent asked for (80-2000), usually preview_html's contentHeight. */
  height?: number;
  /** #1249: the page's content height at each of HTML_RENDER_MEASURE_WIDTHS, measured when it was shown. */
  heights?: Array<[number, number]>;
}
/** What the renderer gets: everything but the chat binding. */
export type HtmlRenderView = Omit<HtmlRenderRecord, 'chatId'>;

/** A page title made safe for a header and a file name. */
export function htmlRenderTitle(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return text.slice(0, HTML_RENDER_MAX_TITLE) || 'Page';
}

/** A render_html tool row on any route: Codex/OpenCode/HTTP (`tool: render_html` on muster_browser) or a raw Claude name. */
export function isHtmlRenderTool(data: Record<string, unknown> | undefined): boolean {
  if (!data) return false;
  const server = [data.server, data.serverName, data.namespace].find(value => typeof value === 'string') as string | undefined;
  const tool = [data.tool, data.toolName, data.name].find(value => typeof value === 'string') as string | undefined;
  if (!tool) return false;
  if (tool === 'mcp__muster_browser__render_html' || tool === 'muster_browser_render_html') return true;
  return tool === HTML_RENDER_TOOL && (!server || /^muster[_-]browser$/i.test(server));
}
/** #1249: a preview_html row (the check step) on any route. Not a browser step: nothing opens in the browser. */
export function isHtmlPreviewTool(data: Record<string, unknown> | undefined): boolean {
  if (!data) return false;
  const server = [data.server, data.serverName, data.namespace].find(value => typeof value === 'string') as string | undefined;
  const tool = [data.tool, data.toolName, data.name].find(value => typeof value === 'string') as string | undefined;
  if (!tool) return false;
  if (tool === 'mcp__muster_browser__preview_html' || tool === 'muster_browser_preview_html') return true;
  return tool === HTML_PREVIEW_TOOL && (!server || /^muster[_-]browser$/i.test(server));
}
/** A render_html row's result text (Codex result object, or an output string). */
function htmlRenderResultText(data: Record<string, unknown> | undefined): string {
  const result = data?.result;
  const text = typeof result === 'string' ? result : (() => { try { return JSON.stringify(result ?? ''); } catch { return ''; } })();
  return typeof data?.output === 'string' ? `${text}\n${data.output}` : text;
}
/** The stored page a render_html tool row points at: its id from the result text, never from model arguments alone. An
 *  update in place (#829) has none: its page is drawn by the card it updated, never a second time. */
export function htmlRenderIdOf(data: Record<string, unknown> | undefined): string | undefined {
  const text = htmlRenderResultText(data);
  if (HTML_RENDER_UPDATE_REF.test(text)) return undefined;
  return HTML_RENDER_REF.exec(text)?.[1];
}
/** #829: the page a render_html row updated in place, from its result text. */
export function htmlRenderUpdateOf(data: Record<string, unknown> | undefined): string | undefined {
  return HTML_RENDER_UPDATE_REF.exec(htmlRenderResultText(data))?.[1];
}

// ---- theme ----------------------------------------------------------------------------------------------------------

export type HtmlRenderAppearance = 'light' | 'dark';
export interface HtmlRenderTheme { appearance: HtmlRenderAppearance; variables: Record<string, string> }

/** The variables a page can read (#1249: the reference's full set). Names follow common design-token names so agent-written
 *  CSS needs no Muster knowledge. Most have a matching -foreground; accent, destructive and warning also have -surface. */
export const HTML_RENDER_VARIABLES = [
  '--background', '--foreground', '--muted', '--muted-foreground', '--card', '--card-foreground', '--popover', '--popover-foreground',
  '--secondary', '--secondary-foreground', '--border', '--input', '--ring', '--primary', '--primary-foreground',
  '--accent', '--accent-foreground', '--accent-surface', '--accent-surface-foreground',
  '--destructive', '--destructive-foreground', '--destructive-surface', '--warning', '--warning-foreground', '--warning-surface',
  '--success', '--success-foreground', '--info', '--info-foreground', '--code-background', '--code-foreground',
  '--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-6', '--radius', '--font-sans', '--font-mono',
] as const;

const VARIABLE_NAME = /^--[a-z0-9-]{1,40}$/;
/** Only known-safe custom properties and values that cannot close a rule or a tag. */
export function sanitizeHtmlRenderTheme(input: unknown): HtmlRenderTheme | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const {appearance, variables} = input as {appearance?: unknown; variables?: unknown};
  if (!variables || typeof variables !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(variables as Record<string, unknown>).slice(0, 64)) {
    if (VARIABLE_NAME.test(name) && typeof value === 'string') out[name] = value.replace(/[;{}<>\\]/g, '').slice(0, 300);
  }
  return {appearance: appearance === 'light' ? 'light' : 'dark', variables: out};
}

/** The theme tokens a page's variables are made from (resolved colours of the active Muster theme). */
export interface HtmlRenderColors {
  /** The thread background: the page sits on it. */
  bg: string; raised: string; menu: string; text: string; accent: string; onAccent: string; focus: string;
  primary: string; onPrimary: string; danger: string; ok: string; warn: string; info: string;
  /** Series hues after the accent, in the reference's order: teal, amber, purple, rose, lime. */
  chart: readonly [string, string, string, string, string];
  font: string; mono: string;
}
/** `a` at `percent`% over `b`. */
export type ColorMix = (a: string, b: string, percent: number) => string;

type Rgb = readonly [number, number, number];
function parseHex(color: string): Rgb | undefined {
  const match = /^#([0-9a-f]{6})$/i.exec(color.trim());
  return match ? [parseInt(match[1]!.slice(0, 2), 16), parseInt(match[1]!.slice(2, 4), 16), parseInt(match[1]!.slice(4, 6), 16)] : undefined;
}
const toHex = (rgb: Rgb) => `#${rgb.map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')}`;
/** sRGB mix of two #rrggbb colours; anything else returns `a`. */
export const mixHex: ColorMix = (a, b, percent) => {
  const x = parseHex(a), y = parseHex(b);
  if (!x || !y) return a;
  const p = percent / 100;
  return toHex([x[0] * p + y[0] * (1 - p), x[1] * p + y[1] * (1 - p), x[2] * p + y[2] * (1 - p)]);
};
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(value => { const scaled = value / 255; return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrastRatio = (a: Rgb, b: Rgb) => { const [x, y] = [luminance(a), luminance(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Moves `color` toward white or black until lines drawn with it reach WCAG's 3:1 on `background`. */
export function graphicColorOn(color: string, background: string): string {
  const ink = parseHex(color), paper = parseHex(background);
  if (!ink || !paper || contrastRatio(ink, paper) >= 3) return color;
  const target = contrastRatio([255, 255, 255], paper) >= contrastRatio([0, 0, 0], paper) ? 255 : 0;
  let mixed: Rgb = ink;
  for (let step = 1; step <= 20 && contrastRatio(mixed, paper) < 3; step += 1) {
    const toward = (value: number) => Math.round(value + ((target - value) * step) / 20);
    mixed = [toward(ink[0]), toward(ink[1]), toward(ink[2])];
  }
  return toHex(mixed);
}

/** The page's variables from Muster's tokens: the reference's mapping, Muster's colours. --accent is the brand colour (not a
 *  neutral hover surface), lifted to 3:1 on the background, and is also the first series colour. */
export function htmlRenderVariables(colors: HtmlRenderColors, mix: ColorMix = mixHex): Record<string, string> {
  const {bg, text} = colors;
  const accent = graphicColorOn(colors.accent, bg);
  return {
    '--background': bg, '--foreground': text, '--muted': mix(text, bg, 4), '--muted-foreground': mix(text, bg, 72),
    '--card': colors.raised, '--card-foreground': text, '--popover': colors.menu, '--popover-foreground': text,
    '--secondary': mix(text, bg, 8), '--secondary-foreground': text, '--border': mix(text, bg, 13), '--input': mix(text, bg, 18), '--ring': colors.focus,
    '--primary': colors.primary, '--primary-foreground': colors.onPrimary,
    '--accent': accent, '--accent-foreground': colors.onAccent, '--accent-surface': mix(colors.accent, bg, 14), '--accent-surface-foreground': text,
    '--destructive': colors.danger, '--destructive-foreground': colors.danger, '--destructive-surface': mix(colors.danger, bg, 12),
    '--warning': colors.warn, '--warning-foreground': colors.warn, '--warning-surface': mix(colors.warn, bg, 12),
    '--success': colors.ok, '--success-foreground': colors.ok, '--info': colors.info, '--info-foreground': colors.info,
    '--code-background': mix(text, bg, 3), '--code-foreground': text,
    '--chart-1': accent, ...Object.fromEntries(colors.chart.map((color, index) => [`--chart-${index + 2}`, color])),
    '--radius': '10px', '--font-sans': colors.font, '--font-mono': colors.mono,
  };
}

const UI_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', MONO_FONT = 'ui-monospace, "SF Mono", Menlo, monospace';
/** Muster's stock Light and Dark tokens (styles.css :root and [data-theme='light']). */
export const HTML_RENDER_STOCK_COLORS: Readonly<Record<HtmlRenderAppearance, HtmlRenderColors>> = {
  light: {bg: '#fbfbfb', raised: '#ffffff', menu: '#ffffff', text: '#1d1d1f', accent: '#3b6a93', onAccent: '#ffffff', focus: '#3b6a93', primary: '#1d1d1f', onPrimary: '#fafafa',
    danger: '#c4314b', ok: '#2c7a4f', warn: '#9a5b07', info: '#2f6497', chart: ['#13837f', '#a07800', '#8a4fd0', '#c2412d', '#2f8a18'], font: UI_FONT, mono: MONO_FONT},
  dark: {bg: '#111111', raised: '#161616', menu: '#1c1c1c', text: '#e8e8e8', accent: '#91abc2', onAccent: '#10161c', focus: mixHex('#91abc2', '#ffffff', 90), primary: '#e6e6e6', onPrimary: '#171717',
    danger: '#fc6b83', ok: '#80b898', warn: '#f1b467', info: '#9fc1df', chart: ['#5cc8c4', '#e6c35c', '#c79bf2', '#f07a6b', '#8fd16a'], font: UI_FONT, mono: MONO_FONT},
};
/** The stock Light and Dark variables: a page opened outside the app (a download), and pages drawn by main (measure, preview, PNG). */
export const HTML_RENDER_FALLBACK: Readonly<Record<HtmlRenderAppearance, Record<string, string>>> = {
  light: htmlRenderVariables(HTML_RENDER_STOCK_COLORS.light),
  dark: htmlRenderVariables(HTML_RENDER_STOCK_COLORS.dark),
};

export const THEME_FRAGMENT_KEY = 'muster-theme';
export const htmlRenderThemeFragment = (theme: HtmlRenderTheme) => `#${THEME_FRAGMENT_KEY}=${encodeURIComponent(JSON.stringify(theme))}`;
/** Parent to page: the theme changed. The page accepts it only from its parent window. */
export const htmlRenderThemeMessage = (theme: HtmlRenderTheme) => ({muster: 'report-theme', theme}) as const;

// ---- frame messages (page to parent) --------------------------------------------------------------------------------

/** The page's content height, clamped. Anything else is ignored. */
export function readReportHeight(data: unknown): number | undefined {
  return readReportSize(data)?.height;
}
/** #1249: the page's content height and the width it was laid out at (absent from pages served before the width was sent). */
export function readReportSize(data: unknown): {height: number; width?: number} | undefined {
  const value = data as {muster?: unknown; height?: unknown; width?: unknown} | null;
  if (!value || value.muster !== 'report-height' || typeof value.height !== 'number' || !Number.isFinite(value.height) || value.height < 0) return undefined;
  const height = Math.min(100_000, Math.ceil(value.height));
  return typeof value.width === 'number' && Number.isSafeInteger(value.width) && value.width > 0 ? {height, width: value.width} : {height};
}
/** A link the reader clicked: http(s) only (never file:, javascript:, data: or a custom scheme), bounded. */
export function readReportLink(data: unknown): {url: string; external: boolean} | undefined {
  const value = data as {muster?: unknown; url?: unknown; metaKey?: unknown; ctrlKey?: unknown} | null;
  if (!value || value.muster !== 'report-link' || typeof value.url !== 'string' || value.url.length > 4096) return undefined;
  let url: URL;
  try { url = new URL(value.url); } catch { return undefined; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.username || url.password) return undefined;
  return {url: url.href, external: value.metaKey === true || value.ctrlKey === true};
}

// ---- agent guidance -------------------------------------------------------------------------------------------------

/** #1249: the reference's wording, product name swapped. */
export const HTML_RENDER_THEME_GUIDE = [
  'Use theme CSS variables on :root, not fixed colors:',
  '--background, --foreground, --muted, --card, --popover, --secondary, --border, --ring, --primary, --accent, --destructive, --warning, --success, --info, --code-background',
  '(most have a matching -foreground; accent, destructive, and warning also have -surface),',
  '--chart-1 to --chart-6, --radius, --font-sans, --font-mono.',
  'The base sheet sets background, text, and font.',
].join(' ');
export const HTML_RENDER_LAYOUT_GUIDE = [
  `Frame width is reply width (${HTML_RENDER_COLUMN_WIDTH}px desktop, ~360px phones), on the thread background.`,
  'Leave html, body, and the outer element with no background color, no outer card, border, banner title, or side padding. This wins over any rule that sets a page background.',
  'Muster adds an overridable 8px html gutter for selection rings and shadows. Use fluid widths; wrap wide tables in overflow-x:auto divs.',
  'A box that needs its own background gets 16px padding and var(--radius) corners. Give charts fixed pixel heights.',
  'Let content set height; vh or height:100% on html/body is rejected or loops.',
].join(' ');
/** #1249: the reference's page rules, adapted: Muster takes inline HTML only and blocks the network unless the person allows it. */
export const HTML_RENDER_PAGE_RULES = [
  'Self-contained: inline <style> and <script>.',
  'Relative paths and local files do not load; embed fonts, images and other files as data: URIs.',
  'Let content set height: vh, vb, vmax and their s/d/l variants are rejected, and so is height:100% on html/body.',
].join(' ');
export const HTML_RENDER_NETWORK_GUIDE = 'No network by default: inline everything (CSS, JS, data: URLs). Only for a CDN library, remote images or https fetch, pass network: true (the user is asked once). http and file: never load.';
