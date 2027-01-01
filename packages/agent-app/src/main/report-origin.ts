/**
 * Visuals program: untrusted HTML (an agent's ```html-report, a Canvas HTML page) served from its own
 * `muster-report://<token>/` origin, never from the app's. The renderer shows it in `<iframe sandbox="allow-scripts">`
 * (opaque origin: no access to Muster's DOM, storage, cookies or preload bridge, no Node, no top navigation, no popups,
 * no forms), and every response carries a strict CSP: no network at all (`connect-src 'none'`, no remote scripts, images
 * or fonts, no frames, workers or plugins). Documents live in main's memory only, under random per-document tokens, in
 * bounded number and size. This is the one path for "render untrusted visual content": reports and Canvas pages share it.
 */
import {createHash, randomBytes} from 'node:crypto';
import {prepareReportHtml, REPORT_HEIGHT_SOURCE} from '../shared/report-html.ts';
import {HTML_PREVIEW_MAX_WIDTH, HTML_PREVIEW_MIN_WIDTH, HTML_RENDER_COLUMN_WIDTH, HTML_RENDER_MEASURE_WIDTHS, htmlRenderThemeFragment, type HtmlRenderRecord, type HtmlRenderTheme} from '../shared/html-render.ts';

export {prepareReportHtml, REPORT_HEIGHT_SCRIPT} from '../shared/report-html.ts';

export const REPORT_SCHEME = 'muster-report';
export const MAX_REPORT_BYTES = 4_000_000;
const MAX_DOCUMENTS = 48, MAX_TOTAL_BYTES = 48 * 1024 * 1024;
const TOKEN = /^[a-f0-9]{32}$/;

/**
 * No network (`connect-src 'none'`), no frames, workers, plugins, forms or base rewrites. Inline script and style only, and
 * only when `scripts`. A page the person allowed network for (render_html, per page) may also load https: scripts, styles,
 * images, fonts and media and fetch over https:, nothing else: never http:, file:, a custom scheme or the app's own origins,
 * and still no frames, workers, forms or popups.
 */
export function reportCsp(scripts: boolean, network: ReportNetwork = false, measure = false): string {
  // #844: an MCP app the person allowed gets only the https hosts its resource declared, never all of https:.
  if (network && typeof network === 'object') {
    const hosts = (list: string[]) => list.filter(host => /^https:\/\/(\*\.)?[a-z0-9.-]+(:\d{1,5})?$/i.test(host)).join(' ');
    const resource = hosts(network.resource), connect = hosts(network.connect);
    const remote = resource ? ` ${resource}` : '';
    return [`default-src 'none'`, `script-src ${scripts ? `'unsafe-inline'${remote}` : `'none'`}`, `style-src 'unsafe-inline'${remote}`, `img-src data: blob:${remote}`, `font-src data:${remote}`, `media-src data: blob:${remote}`,
      `connect-src ${scripts && connect ? connect : `'none'`}`, `frame-src 'none'`, `child-src 'none'`, `worker-src 'none'`, `object-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `manifest-src 'none'`].join('; ');
  }
  const remote = network ? ' https:' : '';
  // Measure-only (a page shown, never run): the one script allowed is Muster's height reporter, by hash. Hash sources also block inline
  // event handlers and javascript: URLs, so nothing of the page's own runs.
  const script = scripts ? `'unsafe-inline'${remote}` : measure ? `'${REPORT_HEIGHT_HASH}'` : `'none'`;
  return [`default-src 'none'`, `script-src ${script}`, `style-src 'unsafe-inline'${remote}`, `img-src data: blob:${remote}`, `font-src data:${remote}`, `media-src data: blob:${remote}`,
    `connect-src ${network && scripts ? 'https:' : `'none'`}`, `frame-src 'none'`, `child-src 'none'`, `worker-src 'none'`, `object-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `manifest-src 'none'`].join('; ');
}

/** CSP hash source of the height reporter (the only script a measure-only page may run). */
export const REPORT_HEIGHT_HASH = `sha256-${createHash('sha256').update(REPORT_HEIGHT_SOURCE).digest('base64')}`;

export interface ReportResponse {status: number; headers: Record<string, string>; body: string}
/** No network; all of https (a render_html page the person allowed); or only the hosts an MCP app declared (#844). */
export type ReportNetwork = boolean | {connect: string[]; resource: string[]};
interface Document {token: string; key?: string; html: string; scripts: boolean; themed: boolean; network: ReportNetwork; measure: boolean; version: number; bytes: number}
export interface ReportInput {html: string; scripts?: boolean; key?: string; /** Muster's theme variables and the theme/link bootstrap (agent pages). */ themed?: boolean; /** Only for a page the person allowed network for; main decides, never the renderer alone. */ network?: ReportNetwork; /** With scripts off: run only the height reporter so the frame fits the page (reportCsp). */ measure?: boolean}

const reportNetwork = (value: unknown): ReportNetwork => value === true ? true
  : value && typeof value === 'object' && Array.isArray((value as {connect?: unknown}).connect) && Array.isArray((value as {resource?: unknown}).resource)
    ? {connect: (value as {connect: unknown[]}).connect.filter((host): host is string => typeof host === 'string'), resource: (value as {resource: unknown[]}).resource.filter((host): host is string => typeof host === 'string')} : false;

export class ReportRegistry {
  private documents = new Map<string, Document>();
  private bytes = 0;

  /** Registering again under the same `key` (a Canvas being edited) replaces the content under the same token and bumps the version in the URL. */
  register(input: ReportInput): {url: string; token: string; version: number} {
    if (typeof input?.html !== 'string') throw new Error('Nothing to show.');
    const bytes = Buffer.byteLength(input.html);
    if (bytes > MAX_REPORT_BYTES) throw new Error(`This page is ${(bytes / 1_000_000).toFixed(1)} MB; the limit is ${MAX_REPORT_BYTES / 1_000_000} MB.`);
    const key = typeof input.key === 'string' && input.key.length > 0 && input.key.length <= 160 ? input.key : undefined;
    let found = key ? [...this.documents.values()].find(item => item.key === key) : undefined;
    if (found) { this.bytes -= found.bytes; this.documents.delete(found.token); found.html = input.html; found.scripts = input.scripts !== false; found.themed = input.themed === true; found.network = reportNetwork(input.network); found.measure = input.scripts === false && input.measure === true; found.version++; found.bytes = bytes; }
    else found = {token: randomBytes(16).toString('hex'), ...(key ? {key} : {}), html: input.html, scripts: input.scripts !== false, themed: input.themed === true, network: reportNetwork(input.network), measure: input.scripts === false && input.measure === true, version: 1, bytes};
    this.documents.set(found.token, found); this.bytes += bytes;
    // Oldest first: a tab left open long ago is the first to expire (its view says so and offers a reload).
    while (this.documents.size > MAX_DOCUMENTS || this.bytes > MAX_TOTAL_BYTES) {
      const oldest = this.documents.keys().next().value as string;
      if (oldest === found.token) break;
      this.bytes -= this.documents.get(oldest)!.bytes; this.documents.delete(oldest);
    }
    return {url: `${REPORT_SCHEME}://${found.token}/index.html?v=${found.version}`, token: found.token, version: found.version};
  }

  /** Main-frame guard: only a registered report URL may load in a subframe. */
  allows(url: string): boolean {
    try { const parsed = new URL(url); return parsed.protocol === `${REPORT_SCHEME}:` && this.documents.has(parsed.hostname); } catch { return false; }
  }

  html(token: string): {html: string; scripts: boolean} | undefined {
    const found = this.documents.get(token);
    return found ? {html: found.html, scripts: found.scripts} : undefined;
  }

  respond(url: string): ReportResponse {
    const fail = (status: number, text: string): ReportResponse => ({status, headers: {'content-type': 'text/plain; charset=utf-8', 'content-security-policy': "default-src 'none'", 'x-content-type-options': 'nosniff', 'cache-control': 'no-store'}, body: text});
    let parsed: URL;
    try { parsed = new URL(url); } catch { return fail(400, 'Bad request'); }
    const found = parsed.protocol === `${REPORT_SCHEME}:` && TOKEN.test(parsed.hostname) ? this.documents.get(parsed.hostname) : undefined;
    if (!found) return fail(404, 'This view has expired. Reopen it from the conversation.');
    // One document, no subresources: everything a report needs is inline.
    if (parsed.pathname !== '/' && parsed.pathname !== '/index.html') return fail(404, 'Not found');
    return {status: 200, body: prepareReportHtml(found.html, found.scripts, {themed: found.themed, measure: found.measure}), headers: {
      'content-type': 'text/html; charset=utf-8', 'content-security-policy': reportCsp(found.scripts, found.network, found.measure), 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
      'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), clipboard-read=(), display-capture=(), usb=(), serial=(), hid=()',
    }};
  }
}

// ---- PDF export (main process; never inside the sandbox) ----------------------------------------------------------------

/** The slice of Electron the printer needs, so the logic is testable without a window. */
export interface PrintWindow {
  loadURL(url: string): Promise<void>;
  printToPDF(options: {printBackground: boolean; preferCSSPageSize: boolean}): Promise<Buffer>;
  destroy(): void;
}
export interface PrintDeps {
  createWindow(): PrintWindow;
  settleMs?: number;
  timeoutMs?: number;
  wait?(ms: number): Promise<void>;
}

/**
 * Renders a registered document in a hidden, sandboxed window on a throwaway session (no preload, no Node, network cancelled
 * by the caller's session filter, CSP as served) and returns the PDF. Always destroys the window.
 */
export async function printReport(registry: ReportRegistry, token: string, deps: PrintDeps): Promise<Buffer> {
  const document = registry.html(token);
  if (!document) throw new Error('This report has expired. Reopen it from the conversation and try again.');
  const url = `${REPORT_SCHEME}://${token}/index.html`;
  const wait = deps.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const window = deps.createWindow();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The report took too long to load for printing.')), deps.timeoutMs ?? 20_000); });
    await Promise.race([window.loadURL(url), timeout]);
    // Scripts that draw the page (a chart library, a table builder) get a moment to finish before the page is laid out for print.
    await Promise.race([wait(deps.settleMs ?? 600), timeout]);
    return await Promise.race([window.printToPDF({printBackground: true, preferCSSPageSize: true}), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    try { window.destroy(); } catch { /* already gone */ }
  }
}

// ---- PNG of an agent page (#771; main process, never inside the sandbox) ------------------------------------------------

/** The slice of Electron the capture needs (an offscreen BrowserWindow in main), so the logic is testable without a window. */
export interface CaptureWindow {
  loadURL(url: string): Promise<void>;
  /** The page's laid-out height in CSS px, read by main from the page once its fonts are ready and two frames have drawn
   *  (HTML_RENDER_SETTLE_EXPRESSION, HTML_RENDER_MEASURE_EXPRESSION); the page cannot answer for itself. */
  contentHeight(): Promise<number>;
  setSize(width: number, height: number): void;
  capture(): Promise<Buffer>;
  /** #1249: what the page logged (and the CSP blocked) since it loaded. */
  consoleMessages?(): HtmlPreviewConsoleMessage[];
  destroy(): void;
}
export interface CaptureDeps {
  /** A hidden window on a throwaway session: with `network`, https requests may load (the page's grant); otherwise none. */
  createWindow(options: {network: boolean}): CaptureWindow;
  theme: HtmlRenderTheme;
  width?: number;
  maxHeight?: number;
  settleMs?: number;
  timeoutMs?: number;
  wait?(ms: number): Promise<void>;
}
/** #1249 (after the reference's headless capture): fonts ready, then two animation frames. */
export const HTML_RENDER_SETTLE_EXPRESSION = 'document.fonts.ready.then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))';
/** scrollHeight is at least the viewport height; a shorter page is measured by its root box. */
export const HTML_RENDER_MEASURE_EXPRESSION = '(() => { const root = document.documentElement; return root.scrollHeight > root.clientHeight ? root.scrollHeight : root.getBoundingClientRect().height; })()';
export const CAPTURE_WIDTH = HTML_RENDER_COLUMN_WIDTH, CAPTURE_MAX_HEIGHT = 4000;

/**
 * Draws a stored agent page to a PNG: served from its own sandboxed origin exactly as the inline card shows it (themed,
 * scripts on, network only with the page's grant), laid out at the card's width, sized to its height (bounded) and captured.
 * Always destroys the window.
 */
export async function capturePage(registry: ReportRegistry, page: HtmlRenderRecord, deps: CaptureDeps): Promise<Buffer> {
  const {url} = registry.register({html: page.html, scripts: true, themed: true, network: page.networkAllowed});
  const wait = deps.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const width = deps.width ?? CAPTURE_WIDTH, maxHeight = deps.maxHeight ?? CAPTURE_MAX_HEIGHT;
  const window = deps.createWindow({network: page.networkAllowed});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('the page took too long to draw')), deps.timeoutMs ?? 20_000); });
    await Promise.race([window.loadURL(url + htmlRenderThemeFragment(deps.theme)), timeout]);
    // Scripts that draw the page (a chart, a table builder) get a moment to finish before it is measured.
    await Promise.race([wait(deps.settleMs ?? 600), timeout]);
    const measured = await Promise.race([window.contentHeight(), timeout]);
    const height = Math.max(1, Math.min(maxHeight, Math.ceil(Number.isFinite(measured) && measured > 0 ? measured : 480)));
    window.setSize(width, height);
    await Promise.race([wait(150), timeout]);
    return await Promise.race([window.capture(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    try { window.destroy(); } catch { /* already gone */ }
  }
}

// ---- heights per width and the check step (#1249; main process, never inside the sandbox) -------------------------------
// Adapted from T3 Code (https://github.com/pingdotgg/t3code), apps/server/src/htmlRender/HtmlRender.ts and headlessChrome.ts at
// commit 9bf4e55bd7f03c805e43b791a77ba9beb1723c7e: the measure step, the preview and their limits. Copyright (c) 2026 T3 Tools Inc.,
// MIT License; see THIRD-PARTY-NOTICES.md and licenses/t3code-MIT.txt.

/** The viewport height a page is laid out in before it is measured (it grows past it; scrollHeight is read). */
export const MEASURE_VIEWPORT_HEIGHT = 800;
const MEASURE_CONCURRENCY = 3, MEASURE_TIMEOUT_MS = 6_000;

export interface MeasureDeps {
  createWindow(options: {network: boolean}): CaptureWindow;
  theme: HtmlRenderTheme;
  widths?: readonly number[];
  timeoutMs?: number;
}

/**
 * The page's content height at each width (adapted from the reference's measure step): a fresh load per width, since pages may
 * lay out only at load, three at a time, the reply column last; served exactly as the card shows it (themed, scripts on,
 * network only with the page's grant). Throws when it takes longer than 6 s; the page is then shown without heights.
 * Every window is destroyed.
 */
export async function measurePage(registry: ReportRegistry, page: HtmlRenderRecord, deps: MeasureDeps): Promise<Array<[number, number]>> {
  const {url} = registry.register({html: page.html, scripts: true, themed: true, network: page.networkAllowed});
  const source = deps.widths ?? HTML_RENDER_MEASURE_WIDTHS;
  const widths = [...source.filter(width => width !== HTML_RENDER_COLUMN_WIDTH), ...source.filter(width => width === HTML_RENDER_COLUMN_WIDTH)];
  const heights: Array<[number, number]> = [];
  const windows = new Set<CaptureWindow>();
  let timer: ReturnType<typeof setTimeout> | undefined, stopped = false;
  const one = async (width: number) => {
    if (stopped) return;
    const window = deps.createWindow({network: page.networkAllowed});
    windows.add(window);
    try {
      window.setSize(width, MEASURE_VIEWPORT_HEIGHT);
      await window.loadURL(url + htmlRenderThemeFragment(deps.theme));
      const measured = await window.contentHeight();
      if (!stopped) heights.push([width, Math.max(0, Math.ceil(Number.isFinite(measured) ? measured : 0))]);
    } finally {
      windows.delete(window);
      try { window.destroy(); } catch { /* already gone */ }
    }
  };
  const queue = [...widths];
  const run = async () => { for (let width = queue.shift(); width !== undefined; width = queue.shift()) await one(width); };
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`measuring took longer than ${(deps.timeoutMs ?? MEASURE_TIMEOUT_MS) / 1000} seconds`)), deps.timeoutMs ?? MEASURE_TIMEOUT_MS); });
    await Promise.race([Promise.all(Array.from({length: Math.min(MEASURE_CONCURRENCY, widths.length)}, run)), timeout]);
    return heights.sort((left, right) => left[0] - right[0]);
  } finally {
    stopped = true;
    if (timer) clearTimeout(timer);
    for (const window of windows) { try { window.destroy(); } catch { /* already gone */ } }
  }
}

export interface HtmlPreviewConsoleMessage { level: 'log' | 'info' | 'warning' | 'error'; text: string }
export interface HtmlPreviewResult { png: Buffer; width: number; contentHeight: number; capturedHeight: number; consoleMessages: HtmlPreviewConsoleMessage[] }
export interface PreviewDeps extends MeasureDeps {
  width?: number;
  network?: boolean;
  maxHeight?: number;
  wait?(ms: number): Promise<void>;
}
export const MAX_CONSOLE_MESSAGES = 20, MAX_CONSOLE_TEXT = 500;
const PREVIEW_TIMEOUT_MS = 20_000;

/** At most 20 console messages of 500 characters, then one line saying how many more there were (as the reference does). */
export function clipConsoleMessages(messages: readonly HtmlPreviewConsoleMessage[]): HtmlPreviewConsoleMessage[] {
  const clip = (text: string) => text.length > MAX_CONSOLE_TEXT ? `${text.slice(0, MAX_CONSOLE_TEXT - 1)}…` : text;
  const kept = messages.slice(0, MAX_CONSOLE_MESSAGES).map(message => ({level: message.level, text: clip(message.text)}));
  return messages.length > MAX_CONSOLE_MESSAGES ? [...kept, {level: 'warning', text: `${messages.length - MAX_CONSOLE_MESSAGES} more console messages were omitted.`}] : kept;
}

/**
 * preview_html: draws a page off-screen at a width (240-1600, default 728) in a theme and answers with a PNG of it (up to
 * 4000 px tall), its content height and what it logged. Served from its own sandboxed origin like a shown page; nothing is
 * stored. The window is always destroyed.
 */
export async function previewPage(registry: ReportRegistry, html: string, deps: PreviewDeps): Promise<HtmlPreviewResult> {
  const width = Math.min(HTML_PREVIEW_MAX_WIDTH, Math.max(HTML_PREVIEW_MIN_WIDTH, Math.round(Number.isFinite(deps.width) ? deps.width! : HTML_RENDER_COLUMN_WIDTH)));
  const network = deps.network === true;
  const {url} = registry.register({html, scripts: true, themed: true, network});
  const wait = deps.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const window = deps.createWindow({network});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`the page did not finish loading within ${(deps.timeoutMs ?? PREVIEW_TIMEOUT_MS) / 1000} seconds`)), deps.timeoutMs ?? PREVIEW_TIMEOUT_MS); });
    window.setSize(width, MEASURE_VIEWPORT_HEIGHT);
    await Promise.race([window.loadURL(url + htmlRenderThemeFragment(deps.theme)), timeout]);
    const measured = await Promise.race([window.contentHeight(), timeout]);
    const contentHeight = Math.max(0, Math.ceil(Number.isFinite(measured) ? measured : 0));
    const capturedHeight = Math.max(1, Math.min(contentHeight, deps.maxHeight ?? CAPTURE_MAX_HEIGHT));
    window.setSize(width, capturedHeight);
    await Promise.race([wait(150), timeout]);
    const png = await Promise.race([window.capture(), timeout]);
    return {png, width, contentHeight, capturedHeight, consoleMessages: clipConsoleMessages(window.consoleMessages?.() ?? [])};
  } finally {
    if (timer) clearTimeout(timer);
    try { window.destroy(); } catch { /* already gone */ }
  }
}
