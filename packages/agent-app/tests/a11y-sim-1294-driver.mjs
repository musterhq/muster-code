/**
 * Driver for the SIMULATED accessibility run (MUS-SPEC-13-1294). It builds tests/a11y-sim-1294.browser.tsx (the real renderer components and
 * styles.css, stubbed bridge), starts ITS OWN headless Chrome on an operating-system-chosen port with a throw-away profile, REFUSES to attach to
 * anything that does not report itself as HeadlessChrome, and then, per emulation profile (forced colours, increased contrast, reduced motion,
 * 200% and 400% zoom), loads each scene, walks it with the real Tab key, drags the live preview with real mouse events and measures the page.
 * It never touches the user's browser or profile. Emulation stands in for Windows High Contrast, macOS Increase Contrast and OS reduce-motion;
 * it is not those systems.
 */
import {build} from 'esbuild';
import {spawn} from 'node:child_process';
import {existsSync, readdirSync} from 'node:fs';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {homedir, tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIDTH = 1280, HEIGHT = 800;

/** The headless shell Playwright caches, or MUSTER_SIM_CHROME. Never the installed, signed-in desktop Chrome. */
export function headlessChromePath() {
  if (process.env.MUSTER_SIM_CHROME) return process.env.MUSTER_SIM_CHROME;
  const cache = path.join(homedir(), 'Library/Caches/ms-playwright');
  if (!existsSync(cache)) return null;
  for (const dir of readdirSync(cache).filter(d => d.startsWith('chromium_headless_shell-')).sort().reverse())
    for (const arch of ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell-mac-x64', 'chrome-headless-shell-linux']) {
      const candidate = path.join(cache, dir, arch, 'chrome-headless-shell');
      if (existsSync(candidate)) return candidate;
    }
  return null;
}

export const PROFILES = [
  {name: 'baseline', features: [], zoom: 1},
  {name: 'forced-colors', features: [{name: 'forced-colors', value: 'active'}], zoom: 1},
  {name: 'prefers-contrast-more', features: [{name: 'prefers-contrast', value: 'more'}], zoom: 1},
  {name: 'reduced-motion', features: [{name: 'prefers-reduced-motion', value: 'reduce'}], zoom: 1},
  {name: 'zoom-200', features: [], zoom: 2},
  {name: 'zoom-400', features: [], zoom: 4},
  {name: 'zoom-400-forced-colors-reduced-motion', features: [{name: 'forced-colors', value: 'active'}, {name: 'prefers-reduced-motion', value: 'reduce'}], zoom: 4},
];
export const SCENES = ['work', 'providers', 'memory', 'projects', 'ledger'];
/** 'control' is a deliberately broken page that the checks must flag; it is not part of the default run. */

export async function runA11ySim({profiles = PROFILES, scenes = SCENES, tabs = 40, shots = null, log = () => {}} = {}) {
  const chromePath = headlessChromePath();
  if (!chromePath) throw new Error('No headless Chrome found: install Playwright\'s chromium_headless_shell or set MUSTER_SIM_CHROME.');
  const dir = await mkdtemp(path.join(tmpdir(), 'muster-a11y-sim-'));
  let chrome, ws, server;
  try {
    await build({entryPoints: [path.join(root, 'tests/a11y-sim-1294.browser.tsx')], outfile: path.join(dir, 'test.js'), bundle: true, platform: 'browser', format: 'esm', jsx: 'automatic', target: 'es2022',
      loader: {'.woff2': 'file', '.woff': 'file', '.ttf': 'file'}, define: {'process.env.NODE_ENV': '"production"'}, banner: {js: 'globalThis.process ??= {stdout: {write: text => console.log(String(text))}, env: {}};'}, logLevel: 'error'});
    server = createServer(async (req, res) => {
      const name = path.basename(new URL(req.url, 'http://x').pathname) || 'index.html';
      if (name === 'index.html') { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>a11y sim</title><link rel="stylesheet" href="/test.css"><style>html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script type="module" src="/test.js"></script></body></html>'); return; }
      try { res.setHeader('content-type', name.endsWith('.css') ? 'text/css' : name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'); res.end(await readFile(path.join(dir, name))); } catch { res.statusCode = 404; res.end(); }
    });
    await new Promise(ok => server.listen(0, '127.0.0.1', ok));
    chrome = spawn(chromePath, ['--no-sandbox', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${path.join(dir, 'profile')}`, 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
    const endpoint = await new Promise((resolve, reject) => {
      let stderr = ''; const timer = setTimeout(() => reject(new Error('Chrome startup timed out')), 20_000);
      chrome.once('exit', code => { clearTimeout(timer); reject(new Error(`Chrome exited before startup (${code})`)); });
      chrome.stderr.on('data', c => { stderr += c; const m = stderr.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\S*)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
    });
    const port = new URL(endpoint).port;
    // Verify what is on that port before sending it a single command.
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    if (!/^HeadlessChrome\//.test(version.Browser) || !/HeadlessChrome/.test(version['User-Agent'])) throw new Error(`Refusing to attach: ${version.Browser} is not HeadlessChrome`);
    const env = {browser: version.Browser, port: Number(port), headless: true, profile: 'temporary', chromePath: path.basename(chromePath)};
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.addEventListener('open', ok, {once: true}); ws.addEventListener('error', no, {once: true}); });
    const pending = new Map(); let nextId = 0;
    ws.addEventListener('message', event => { const m = JSON.parse(event.data), settle = Number.isInteger(m.id) ? pending.get(m.id) : undefined; if (typeof settle === 'function') settle(m); });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId, timer = setTimeout(() => { pending.delete(id); reject(new Error(`timeout: ${method}`)); }, 30_000);
      pending.set(id, m => { clearTimeout(timer); pending.delete(id); m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result); });
      ws.send(JSON.stringify({id, method, params}));
    });
    const evalIn = async expression => { const r = await cdp('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}); if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`); return r.result.value; };
    const sleep = ms => new Promise(ok => setTimeout(ok, ms));
    const key = async (k, code, vk, modifiers = 0) => { await cdp('Input.dispatchKeyEvent', {type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers}); await cdp('Input.dispatchKeyEvent', {type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers}); };
    const mouse = (type, x, y) => cdp('Input.dispatchMouseEvent', {type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse'});
    await cdp('Page.enable'); await cdp('Runtime.enable');

    const results = [];
    for (const profile of profiles) {
      for (const scene of scenes) {
        await cdp('Emulation.setEmulatedMedia', {media: '', features: profile.features});
        await cdp('Emulation.setDeviceMetricsOverride', {width: Math.round(WIDTH / profile.zoom), height: Math.round(HEIGHT / profile.zoom), deviceScaleFactor: profile.zoom, mobile: false});
        await cdp('Emulation.setFocusEmulationEnabled', {enabled: true}); // a headless page is never focused; without this :focus-visible never matches
        await cdp('Storage.clearDataForOrigin', {origin: `http://127.0.0.1:${server.address().port}`, storageTypes: 'local_storage,session_storage'}).catch(() => {}); // a placed preview is remembered per origin: every run starts un-placed
        await cdp('Page.navigate', {url: `http://127.0.0.1:${server.address().port}/?scene=${scene}&theme=light`});
        const deadline = Date.now() + 30_000;
        while (!(await evalIn('globalThis.__ready === true').catch(() => false))) { if (Date.now() > deadline) throw new Error(`${profile.name}/${scene}: page never became ready`); await sleep(100); }
        await sleep(scene === 'work' ? 900 : 500);
        const entry = {profile: profile.name, scene, zoom: profile.zoom, media: await evalIn('__a11y.media()')};
        entry.reflow = await evalIn('__a11y.reflow()');
        entry.marks = await evalIn('__a11y.forcedMarks()');
        // Walk the page with the real Tab key; every stop must show where focus is.
        entry.focus = []; const seen = new Set();
        await evalIn('document.activeElement && document.activeElement.blur()');
        for (let i = 0; i < tabs; i++) {
          await key('Tab', 'Tab', 9); await sleep(40);
          const f = await evalIn('__a11y.focus()'); if (!f) continue;
          const id = f.uid; if (seen.has(id)) break; seen.add(id); entry.focus.push(f);
        }
        if (scene === 'work' || scene === 'control') {
          entry.statusMarks = await evalIn('__a11y.statusMarks()');
          entry.animations = await evalIn('__a11y.animations()');
          await sleep(700); entry.animationsLater = await evalIn('__a11y.animations()');
          entry.streamFade = await evalIn('__a11y.fading()');
          entry.pipBefore = await evalIn('__a11y.pip()');
          const grab = await evalIn('__a11y.pipGrab()');
          if (scene === 'work' && grab && entry.pipBefore && !entry.pipBefore.empty) {
            // A real drag ends under the pointer inside the window: aim for the middle-left, never past an edge.
            const vw = entry.pipBefore.viewport.w, vh = entry.pipBefore.viewport.h;
            const dx = Math.round(Math.max(24, Math.min(vw * 0.3, grab.x - 24)) * -1), dy = Math.round(Math.min(vh * 0.2, vh - 24 - grab.y));
            await mouse('mouseMoved', grab.x, grab.y); await mouse('mousePressed', grab.x, grab.y);
            for (let s = 1; s <= 10; s++) { await mouse('mouseMoved', grab.x + dx * s / 10, grab.y + dy * s / 10); await sleep(16); }
            entry.pipDuring = await evalIn('__a11y.pip()');
            await mouse('mouseReleased', grab.x + dx, grab.y + dy); await sleep(350);
            entry.pipAfter = await evalIn('__a11y.pip()'); entry.drag = {dx, dy, grab};
            // The placed preview has a resize handle that works from the keyboard.
            const resized = await evalIn(`(() => { const h = document.querySelector('.pip-resize'); if (!h) return null; const before = document.querySelector('.pip-stack').getBoundingClientRect().width; h.focus(); return before; })()`);
            if (resized !== null) { await key('ArrowRight', 'ArrowRight', 39); await sleep(80); entry.resize = {before: resized, after: (await evalIn('__a11y.pip()')).w, focus: await evalIn('__a11y.focus()')}; }
          }
        }
        if (shots) { const {data} = await cdp('Page.captureScreenshot', {format: 'png'}); await writeFile(path.join(shots, `${profile.name}-${scene}.png`), Buffer.from(data, 'base64')); }
        results.push(entry); log(`${profile.name}/${scene}`);
      }
    }
    return {env, results};
  } finally {
    try { ws?.close(); } catch { /* closing */ }
    if (chrome && chrome.exitCode === null) await new Promise(ok => { const force = setTimeout(() => chrome.kill('SIGKILL'), 3000); chrome.once('exit', () => { clearTimeout(force); ok(); }); chrome.kill(); });
    server?.closeAllConnections(); server?.close();
    await rm(dir, {recursive: true, force: true, maxRetries: 4, retryDelay: 100});
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = process.argv[2], scene = process.argv[3];
  const out = await runA11ySim({profiles: only && only !== 'all' ? PROFILES.filter(p => p.name === only) : PROFILES, scenes: scene ? [scene] : SCENES, shots: process.env.A11Y_SHOTS || null, log: m => console.error(m)});
  console.log(JSON.stringify(out));
}
