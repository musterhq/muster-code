/** #1249: inline pages match the reference implementation (the MIT source credited in THIRD-PARTY-NOTICES.md): the
 *  preview_html check step, heights measured per width and how the frame picks one, the height follower, the page rules
 *  enforced by render_html and preview_html, the full theme contract and the agent guidance. Fakes stand in for Electron. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {BrowserBridge} from '../src/main/agent-tools/browser-bridge.ts';
import {BROWSER_TOOL_SPECS, PREVIEW_TOOL_NAMES} from '../src/main/agent-tools/browser-tools.ts';
import {HtmlRenderStore} from '../src/main/agent-tools/html-render-store.ts';
import {clipConsoleMessages, measurePage, previewPage, ReportRegistry, type CaptureWindow} from '../src/main/report-origin.ts';
import {
  clampHtmlRenderFitHeight, findRootFullHeight, findViewportHeightUnit, graphicColorOn, HTML_RENDER_FALLBACK, HTML_RENDER_MAX_FIT_HEIGHT, HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MEASURE_WIDTHS, HTML_RENDER_MIN_HEIGHT, HTML_RENDER_STOCK_COLORS, HTML_RENDER_VARIABLES, htmlRenderFitHeight, htmlRenderFrameHeight, htmlRenderHeightFollower,
  htmlRenderPageProblem, isHtmlPreviewTool, readMeasuredHeights, readReportSize,
} from '../src/shared/html-render.ts';
import {prepareReportHtml} from '../src/shared/report-html.ts';
import {classifyTool} from '../src/renderer/components/toolPresentation.ts';
import {computerAction} from '../src/shared/computer-use.ts';

const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `muster-1249-${name}-`));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000020000000208060000007a7a', 'hex');

function bridge(options: {permissionMode?: string; measure?: (page: {html: string}) => Promise<Array<[number, number]>>; preview?: ConstructorParameters<typeof BrowserBridge>[0]['preview']} = {}) {
  const renders = new HtmlRenderStore(tmp('renders'));
  const unused = () => { throw new Error('not a browser call'); };
  const instance = new BrowserBridge({dir: tmp('bridge'), execPath: process.execPath, script: 'x', emit: () => {}, lease: async () => 'agent' as never, renders,
    browser: {agentOpen: unused, hasTab: () => false, agentPage: unused, back: unused, reload: unused, console: () => []} as never,
    ...(options.measure ? {measure: options.measure} : {}), ...(options.preview ? {preview: options.preview} : {}),
    snapshot: async () => ({chats: [{id: 'c1', mode: 'agent', permissionMode: options.permissionMode ?? 'workspace'}], folders: [], projects: [], version: 1} as never)});
  const text = (result: {content: Array<{type: string; text?: string}>}) => result.content.map(part => part.text ?? '').join('\n');
  return {instance, renders, text};
}

/** A window that lays the page out at `heightAt(width)` and logs what main asked of it. */
function fakeWindows(heightAt: (width: number) => number, options: {console?: Array<{level: 'log' | 'info' | 'warning' | 'error'; text: string}>; loadMs?: number} = {}) {
  const log: string[] = [];
  let open = 0, peak = 0;
  const createWindow = ({network}: {network: boolean}): CaptureWindow => {
    let width = 0;
    open++; peak = Math.max(peak, open);
    let destroyed = false;
    return {
      setSize: (w, h) => { width = w; log.push(`size ${w}x${h}`); },
      loadURL: async url => { log.push(`load ${width} ${network ? 'net' : 'local'} ${url.includes('#muster-theme=') ? 'themed' : 'plain'}`); if (options.loadMs) await new Promise(resolve => setTimeout(resolve, options.loadMs)); },
      contentHeight: async () => heightAt(width),
      capture: async () => PNG,
      consoleMessages: () => options.console ?? [],
      destroy: () => { if (!destroyed) { destroyed = true; open--; log.push(`destroy ${width}`); } },
    };
  };
  return {log, createWindow, peak: () => peak, open: () => open};
}

// ---- heights per width ---------------------------------------------------------------------------------------------------

// Spec: MUS-SPEC-21-1249B (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1249b)
test('a shown page is measured at every reference width and the frame opens at the height for its own width', async () => {
  const theme = {appearance: 'dark' as const, variables: HTML_RENDER_FALLBACK.dark};
  // A page that wraps more on narrow screens: 1000 px tall at 320 wide, 400 px at 1144.
  const heightAt = (width: number) => Math.round(400 + (1144 - width) * 0.73);
  const windows = fakeWindows(heightAt);
  const registry = new ReportRegistry();
  const page = {id: 'a'.repeat(32), chatId: 'c1', title: 'P', html: '<p>p</p>', networkRequested: false, networkAllowed: false, createdAt: ''};
  const heights = await measurePage(registry, page, {theme, createWindow: windows.createWindow});
  assert.deepEqual(heights.map(([width]) => width), [...HTML_RENDER_MEASURE_WIDTHS]);
  assert.deepEqual(heights.map(([width, height]) => height), HTML_RENDER_MEASURE_WIDTHS.map(heightAt));
  assert.ok(windows.peak() <= 3, 'three pages at a time');
  assert.equal(windows.open(), 0, 'every window is destroyed');
  const loads = windows.log.filter(line => line.startsWith('load'));
  assert.equal(loads.length, 9, 'a fresh load per width');
  assert.match(loads.at(-1)!, /^load 728 /, 'the reply column is measured last');
  assert.ok(loads.every(line => line.endsWith('local themed')), 'served as the card shows it: themed, no network without a grant');
  assert.ok(windows.log.indexOf('size 320x800') < windows.log.indexOf('load 320 local themed'), 'laid out at its width before it loads');

  // Too slow: measuring gives up after its budget and leaves no window open.
  const slow = fakeWindows(heightAt, {loadMs: 200});
  await assert.rejects(measurePage(registry, page, {theme, createWindow: slow.createWindow, timeoutMs: 50}), /longer than/);
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(slow.open(), 0);

  // The frame's choice, as the reference makes it.
  const size = {height: heightAt(728), heights};
  assert.equal(htmlRenderFitHeight(size, 728), heightAt(728), 'the reply column');
  assert.equal(htmlRenderFitHeight(size, 390), heightAt(375), 'a phone: the nearest measured width');
  assert.equal(htmlRenderFitHeight(size, 600), heightAt(640), 'a narrow window');
  assert.equal(htmlRenderFitHeight(size, 728, 517.2), 518, 'once the page reports, its own height');
  assert.equal(htmlRenderFitHeight(size, 728, 50_000), HTML_RENDER_MAX_FIT_HEIGHT, 'up to the fit cap, never an inner scrollbar below it');
  assert.equal(htmlRenderFitHeight(size, 1400), heightAt(1144), 'wider than measured: the widest measurement');
  assert.equal(htmlRenderFrameHeight({height: 300, heights}, 390), 300, 'a phone frame that cannot fit keeps the agent height when it is smaller');
  assert.equal(htmlRenderFrameHeight({height: 5000}, 390), HTML_RENDER_MAX_HEIGHT, 'the agent height is capped at 2000');
  assert.equal(htmlRenderFrameHeight({height: 10}, 390), HTML_RENDER_MIN_HEIGHT);
  assert.deepEqual(readMeasuredHeights([[728, 300.4], [320, 900]]), [[320, 900], [728, 300]], 'sorted and rounded');
  for (const bad of [[], [[0, 10]], [[320, 'x']], [[320.5, 10]], Array.from({length: 25}, (_, i) => [i + 1, 10]), 'x']) assert.equal(readMeasuredHeights(bad), undefined, JSON.stringify(bad).slice(0, 40));
  assert.deepEqual(readReportSize({muster: 'report-height', height: 300.2, width: 728}), {height: 301, width: 728});
  assert.deepEqual(readReportSize({muster: 'report-height', height: 300}), {height: 300}, 'a page served before the width was sent');

  // render_html stores the agent's height and the measured heights with the page.
  const measured: string[] = [];
  const {instance, renders, text} = bridge({measure: async shown => { measured.push(shown.html); return heights; }});
  const result = await instance.call('c1', 'render_html', {title: 'Q3', html: '<h1>Q3</h1>', height: 612});
  const id = /muster-html:([a-f0-9]{32})/.exec(text(result))![1]!;
  assert.deepEqual(measured, ['<h1>Q3</h1>']);
  assert.equal(renders.get(id)!.height, 612);
  assert.deepEqual(renders.get(id)!.heights, heights);
  assert.deepEqual(renders.view(id)!.heights, heights, 'the card gets them');
  // Measuring that fails never stops the page from showing; without a height the reply-column measurement is used.
  const failing = bridge({measure: async () => { throw new Error('no browser'); }});
  const shown = await failing.instance.call('c1', 'render_html', {title: 'Q3', html: '<h1>Q3</h1>'});
  assert.notEqual(shown.isError, true);
  const noHeight = bridge({measure: async () => heights});
  const withoutHeight = await noHeight.instance.call('c1', 'render_html', {title: 'Q3', html: '<h1>Q3</h1>'});
  assert.equal(noHeight.renders.get(/muster-html:([a-f0-9]{32})/.exec(noHeight.text(withoutHeight))![1]!)!.height, heightAt(728));
});

// Spec: MUS-SPEC-21-1249C (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1249c)
test('a page that chases its own height is held instead of growing without end', async () => {
  let now = 0;
  const shown: number[] = [];
  const follow = htmlRenderHeightFollower(() => now);
  const apply = (height: number) => shown.push(height);
  follow(400, 728, apply);
  follow(420, 728, apply);
  assert.deepEqual(shown, [400, 420], 'ordinary growth is followed');
  // Flipping up and down (a page whose layout depends on the frame) is held at the taller height.
  for (const height of [380, 440, 380, 440, 380]) { now += 50; follow(height, 728, apply); }
  assert.equal(shown.at(-1), 440, 'held after flipping');
  now += 50; follow(300, 728, apply);
  assert.equal(shown.at(-1), 440, 'stays held at the same width');
  follow(500, 640, apply);
  assert.equal(shown.at(-1), 500, 'a new width starts over');
  // Steady growth eight times in two seconds pauses the frame; growth right after each pause is held.
  const grow = htmlRenderHeightFollower(() => now);
  const grown: number[] = [];
  grow(100, 728, height => grown.push(height));
  for (let step = 1; step <= 8; step++) { now += 20; grow(100 + step * 50, 728, height => grown.push(height)); }
  assert.ok(grown.at(-1)! < 500, `growth is paused (${grown.at(-1)})`);
  assert.equal(clampHtmlRenderFitHeight(99_999), HTML_RENDER_MAX_FIT_HEIGHT);
});

// ---- page rules ----------------------------------------------------------------------------------------------------------

// Spec: MUS-SPEC-21-1249D (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1249d)
test('render_html and preview_html refuse a page whose height follows the frame, and store nothing', async () => {
  for (const [html, found] of [
    ['<style>.a{height:100vh}</style>', '100vh'], ['<style>.a{min-height:calc(50dvh - 2px)}</style>', '50dvh'], ['<div style="height: 1vmax">x</div>', '1vmax'],
    ['<style>.a{block-size:20svb}</style>', '20svb'], ['<div style="height:&#49;00vh">x</div>', '100vh'], ['<script>el.style.cssText="height:90vh"</script><div>x</div>', undefined],
    ['<script>document.body.innerHTML = \'<div style="height:80lvh">x</div>\'</script>', '80lvh'], ['<style>.a{height:calc(1px /* x */+100vh)}</style>', '+100vh'],
  ] as Array<[string, string | undefined]>) {
    assert.equal(findViewportHeightUnit(html), found, html);
  }
  for (const html of ['<style>.a{width:50vmin}</style>', '<style>/* height: 100vh */ .a{height:10px}</style>', '<style>.a{content:"100vh"}</style>', '<img src="data:image/png;base64,AAA1vhBBB">', '<style>.h-100vh{height:10px}</style>', '<p>Use 100vh carefully</p>', '<div title="height:100vh">x</div>']) {
    assert.equal(findViewportHeightUnit(html), undefined, html);
  }
  assert.equal(findRootFullHeight('<style>html, body { height: 100%; }</style>'), 'html, body');
  assert.equal(findRootFullHeight('<style>.x{color:red} body{margin:0;height:100%}</style>'), 'body');
  assert.equal(findRootFullHeight('<style>body{min-height:100%} .full{height:100%}</style>'), undefined, 'min-height and other elements are fine');
  assert.match(htmlRenderPageProblem('<style>.a{height:100vh}</style>')!, /viewport height unit \(100vh\)[\s\S]*fixed pixel heights/);
  assert.match(htmlRenderPageProblem('<style>html{height:100%}</style>')!, /height:100% on html/);
  assert.equal(htmlRenderPageProblem('<style>.a{height:240px}</style>'), undefined);

  let previewed = 0;
  const {instance, renders, text} = bridge({preview: async () => { previewed++; return {png: PNG, width: 728, contentHeight: 1, capturedHeight: 1, consoleMessages: []}; }});
  const refused = await instance.call('c1', 'render_html', {title: 'Full', html: '<style>main{height:100vh}</style><main>x</main>', height: 400});
  assert.equal(refused.isError, true);
  assert.match(text(refused), /viewport height unit \(100vh\)/);
  assert.equal(fs.existsSync((renders as unknown as {dir: string}).dir) ? fs.readdirSync((renders as unknown as {dir: string}).dir).length : 0, 0, 'nothing stored');
  const refusedPreview = await instance.call('c1', 'preview_html', {html: '<style>body{height:100%}</style>'});
  assert.equal(refusedPreview.isError, true);
  assert.equal(previewed, 0, 'nothing drawn');
  const tooBig = await instance.call('c1', 'preview_html', {html: 'x'.repeat(512_001)});
  assert.equal(tooBig.isError, true);
  assert.match(text(tooBig), /at most 512 KB/);

  // The answer tells the agent the page is shown and not to describe it again.
  const ok = await instance.call('c1', 'render_html', {title: 'Q3', html: '<h1>Q3</h1>', height: 120});
  assert.match(text(ok), /^Shown to the reader above your reply\. Don't mention or describe the page; reply with only what it doesn't already say\./);
  assert.match(text(ok), /muster-html:[a-f0-9]{32}/, 'the reference the card finds it by');
});

// ---- the check step ------------------------------------------------------------------------------------------------------

// Spec: MUS-SPEC-21-1249A (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1249a)
test('preview_html draws the page off-screen at a width and theme and answers with a PNG, its content height and console output', async () => {
  const registry = new ReportRegistry();
  const theme = {appearance: 'light' as const, variables: HTML_RENDER_FALLBACK.light};
  const noisy = Array.from({length: 23}, (_, i) => ({level: 'error' as const, text: `${i}: ${'x'.repeat(600)}`}));
  const windows = fakeWindows(() => 5321.4, {console: noisy});
  const result = await previewPage(registry, '<h1>P</h1>', {theme, createWindow: windows.createWindow, wait: async () => {}});
  assert.equal(result.width, 728, 'the reply column by default');
  assert.equal(result.contentHeight, 5322);
  assert.equal(result.capturedHeight, 4000, 'the picture stops at 4000 px');
  assert.ok(result.png.equals(PNG));
  assert.deepEqual(windows.log.filter(line => line.startsWith('size')), ['size 728x800', 'size 728x4000']);
  assert.equal(result.consoleMessages.length, 21, '20 messages and a line about the rest');
  assert.equal(result.consoleMessages.at(-1)!.text, '3 more console messages were omitted.');
  assert.ok(result.consoleMessages[0]!.text.length <= 500);
  assert.equal(windows.open(), 0);
  for (const [asked, used] of [[100, 240], [390, 390], [9000, 1600]] as const) {
    assert.equal((await previewPage(registry, '<p>x</p>', {theme, createWindow: fakeWindows(() => 10).createWindow, width: asked, wait: async () => {}})).width, used, `width ${asked}`);
  }
  assert.deepEqual(clipConsoleMessages([{level: 'log', text: 'hi'}]), [{level: 'log', text: 'hi'}]);

  // The tool: a PNG as an image part and the numbers as JSON; network only where render_html would get it up front.
  const asked: Array<{width?: number; appearance?: string; network: boolean}> = [];
  const preview = async (_html: string, options: {width?: number; appearance?: 'light' | 'dark'; network: boolean}) => { asked.push(options); return {png: PNG, width: options.width ?? 728, contentHeight: 640, capturedHeight: 640, consoleMessages: [{level: 'error', text: 'Refused to load the image'}]}; };
  const workspace = bridge({preview});
  const answer = await workspace.instance.call('c1', 'preview_html', {html: '<h1>P</h1>', width: 390, appearance: 'light', network: true});
  assert.notEqual(answer.isError, true);
  const json = JSON.parse((answer.content[0] as {text: string}).text);
  assert.equal(json.contentHeight, 640); assert.equal(json.width, 390);
  assert.deepEqual(json.consoleMessages, [{level: 'error', text: 'Refused to load the image'}]);
  assert.deepEqual(json.screenshot, {mimeType: 'image/png', width: 390, height: 640});
  assert.deepEqual(answer.content[1], {type: 'image', data: PNG.toString('base64'), mimeType: 'image/png'});
  assert.deepEqual(asked[0], {width: 390, appearance: 'light', network: false}, 'no network in a Workspace chat');
  await bridge({preview, permissionMode: 'full'}).instance.call('c1', 'preview_html', {html: '<h1>P</h1>', network: true});
  assert.deepEqual(asked[1], {network: true}, 'a Full access chat that asks gets it');
  const unavailable = await bridge().instance.call('c1', 'preview_html', {html: '<h1>P</h1>'});
  assert.equal(unavailable.isError, true);

  // The tool is offered beside render_html, reads as a check in the transcript and never drives the browser.
  const spec = BROWSER_TOOL_SPECS.find(tool => tool.name === 'preview_html')!;
  assert.ok(spec && PREVIEW_TOOL_NAMES.has('preview_html') && spec.mutates === false);
  assert.match(spec.description, /^Check HTML before render_html\. Returns PNG, contentHeight, and console output\./);
  assert.deepEqual((spec.inputSchema as {properties: {width: {minimum: number; maximum: number}}}).properties.width, {type: 'integer', minimum: 240, maximum: 1600, description: 'CSS pixels, 240 to 1600. Default 728. Use about 390 for phones.'});
  const row = {type: 'mcpToolCall', server: 'muster_browser', tool: 'preview_html', arguments: {html: '<p/>', width: 390, appearance: 'dark'}};
  assert.equal(isHtmlPreviewTool(row), true);
  assert.equal(isHtmlPreviewTool({type: 'mcpToolCall', server: 'other', tool: 'preview_html'}), false);
  assert.deepEqual([classifyTool(row).verb, classifyTool(row).subject], ['Checked', 'page at 390px (dark)']);
  assert.equal(computerAction(row), undefined, 'not a browser step');
});

// ---- theme contract and guidance ------------------------------------------------------------------------------------------

// Spec: MUS-SPEC-21-1249E (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1249e)
test('pages get the reference token set in Muster colours on the thread background, and agents get the reference guidance', () => {
  const tokens = ['--popover', '--popover-foreground', '--secondary', '--secondary-foreground', '--input', '--primary', '--primary-foreground', '--accent-surface', '--accent-surface-foreground',
    '--destructive-foreground', '--destructive-surface', '--warning-foreground', '--warning-surface', '--success-foreground', '--info', '--info-foreground', '--code-background', '--code-foreground'];
  for (const name of tokens) assert.ok((HTML_RENDER_VARIABLES as readonly string[]).includes(name), name);
  for (const appearance of ['light', 'dark'] as const) {
    const variables = HTML_RENDER_FALLBACK[appearance];
    assert.deepEqual(Object.keys(variables).sort(), [...HTML_RENDER_VARIABLES].sort(), `${appearance}: every token, nothing else`);
    assert.equal(variables['--background'], HTML_RENDER_STOCK_COLORS[appearance].bg, 'the page sits on the thread background');
    assert.equal(variables['--chart-1'], variables['--accent']);
    assert.equal(variables['--radius'], '10px');
  }
  // Muster's own stock colours, read from the stylesheet the app paints.
  const css = fs.readFileSync(new URL('../src/renderer/styles.css', import.meta.url), 'utf8');
  const block = (selector: RegExp) => css.slice(css.search(selector), css.indexOf('}', css.search(selector)));
  const dark = block(/:root\s*\{/), light = block(/\[data-theme=['"]?light['"]?\]\s*\{/);
  const read = (source: string, name: string) => new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(source)?.[1]?.toLowerCase();
  for (const [key, name] of [['bg', 'bg'], ['raised', 'bg-raised'], ['text', 'text'], ['accent', 'accent'], ['danger', 'danger'], ['ok', 'ok'], ['warn', 'warn'], ['info', 'info'], ['menu', 'bg-menu']] as const) {
    assert.equal(HTML_RENDER_STOCK_COLORS.dark[key], read(dark, name), `dark ${name}`);
    assert.equal(HTML_RENDER_STOCK_COLORS.light[key], read(light, name), `light ${name}`);
  }
  assert.equal(graphicColorOn('#fbfbfb', '#ffffff') !== '#fbfbfb', true, 'a series colour too faint on the background is lifted');
  assert.equal(graphicColorOn('#3b6a93', '#fbfbfb'), '#3b6a93', 'one that reads is left alone');

  // The served page: the reference base sheet (8px gutter, no scrollbar, focus drawn inside) and the new tokens.
  const served = prepareReportHtml('<p>x</p>', true, {themed: true});
  for (const rule of ['html{box-sizing:border-box;padding:8px;', 'scrollbar-width:none', 'html::-webkit-scrollbar{display:none}', 'outline-offset:-2px!important', '--code-background:', '--accent-surface:']) assert.ok(served.includes(rule), rule);
  assert.ok(served.includes("parent.postMessage({muster:'report-height',height:h,width:w},'*')"), 'the page reports its width with its height');

  const render = BROWSER_TOOL_SPECS.find(tool => tool.name === 'render_html')!;
  for (const words of ['Do not announce or restate the page. Frame fits height to 20000px.', 'Frame width is reply width (728px desktop, ~360px phones), on the thread background.',
    'Leave html, body, and the outer element with no background color, no outer card, border, banner title, or side padding.', 'Muster adds an overridable 8px html gutter for selection rings and shadows.',
    'A box that needs its own background gets 16px padding and var(--radius) corners. Give charts fixed pixel heights.', 'Let content set height; vh or height:100% on html/body is rejected or loops.',
    'Use theme CSS variables on :root, not fixed colors:', '(most have a matching -foreground; accent, destructive, and warning also have -surface),', 'Check it with preview_html first.']) {
    assert.ok(render.description.includes(words), words);
  }
  const schema = render.inputSchema as {properties: Record<string, {description?: string; minimum?: number; maximum?: number}>; required: string[]};
  assert.equal(schema.properties.height!.description, 'Frame height in CSS pixels, 80 to 2000. Use the contentHeight from preview_html.');
  assert.deepEqual(schema.required, ['html', 'title', 'height']);
  assert.doesNotMatch(render.description + BROWSER_TOOL_SPECS.find(tool => tool.name === 'preview_html')!.description, /\bT3\b/);

  // Muster's visualize skill: the check step and the chart rules.
  const skill = fs.readFileSync(new URL('../resources/skills/visualize/SKILL.md', import.meta.url), 'utf8');
  for (const words of ['call `preview_html`', '`height` (the `contentHeight` from `preview_html`)', '**Form first.**', '**Colour by the job it does.**', '**One axis.**', '**A legend for two or more series**', '**Hover tooltips**', '**Status colours always come with an icon or a word**']) {
    assert.ok(skill.includes(words), words);
  }
});
