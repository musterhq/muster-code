// Minimal headless Chrome over the DevTools protocol (no puppeteer), shared by the HTML preview harnesses. Not shipped.
// Chrome picks its own free debugging port (--remote-debugging-port=0) and writes it to DevToolsActivePort in its fresh
// profile; the harness reads it there and checks the browser it reached is that Chrome, so two runs never share a browser.
// Every wait has a deadline and every error names the step that failed, so a stuck Chrome fails the caller instead of hanging it.
import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

export const chromePath = () => process.env.CHROME ?? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Options: `startupMs`, how long Chrome may take to open its DevTools port (a cold CI runner can take well over 10 s);
 *  `commandMs`, the deadline for any one DevTools command. */
export async function launchChrome({startupMs = 30_000, commandMs = 20_000} = {}) {
  const chrome = chromePath();
  if (!chrome) return undefined;
  const profile = mkdtempSync(path.join(tmpdir(), 'html-harness-profile-'));
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-gpu', '--js-flags=--max-old-space-size=512', '--renderer-process-limit=2', '--disable-site-isolation-trials', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-features=Translate,OptimizationHints,MediaRouter', 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
  // Keep the end of Chrome's stderr for error messages. Neither the process nor its pipe keeps the caller's process alive.
  let stderr = '', spawnError;
  proc.on('error', error => { spawnError = error; });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  proc.stderr.unref?.(); proc.unref();
  let ws, closed;
  const removeProfile = () => { try { rmSync(profile, {recursive: true, force: true}); } catch {} };
  const exited = new Promise(resolve => { if (proc.exitCode !== null || proc.signalCode !== null) resolve(); else proc.once('exit', resolve); });
  /** Kills Chrome and removes its profile. The returned promise settles once Chrome has exited and the profile is gone
   *  (Chrome's helpers can write to it for a moment after the kill); callers that do not wait still get both done at once. */
  const close = () => {
    if (closed) return closed;
    process.off('exit', close);
    try { ws?.close(); } catch {}
    try { proc.kill('SIGKILL'); } catch {}
    removeProfile();
    closed = Promise.race([exited, sleep(2000)]).then(() => sleep(300)).then(removeProfile);
    return closed;
  };
  process.on('exit', close);
  const fail = (step, detail = '') => {
    const quit = proc.exitCode !== null || proc.signalCode !== null ? `Chrome exited (${proc.exitCode ?? proc.signalCode}). ` : '';
    const tail = stderr.trim().split('\n').slice(-5).join('\n');
    close();
    return new Error(`launchChrome: ${step}. ${quit}${detail}${tail ? `\nChrome stderr:\n${tail}` : ''}`);
  };
  const fetchJson = async (port, route) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {signal: AbortSignal.timeout(2000)});
    return response.json();
  };

  // Step 1: Chrome writes "<port>\n/devtools/browser/<id>" to its own profile once its DevTools server listens.
  const started = Date.now();
  let port, browserPath;
  while (!port) {
    if (spawnError) throw fail(`Chrome could not be started (${chrome})`, spawnError.message);
    if (proc.exitCode !== null || proc.signalCode !== null) throw fail('Chrome quit before opening its DevTools port');
    if (Date.now() - started > startupMs) throw fail(`Chrome did not open its DevTools port within ${startupMs / 1000} s`);
    try { const [first, second] = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n'); if (Number(first) > 0 && second?.startsWith('/devtools/browser/')) { port = Number(first); browserPath = second.trim(); } } catch {}
    if (!port) await sleep(100);
  }
  // Step 2: the browser on that port is this Chrome (its browser id is the one in our profile), and its first tab is up.
  let target, lastError = '';
  while (!target) {
    if (Date.now() - started > startupMs) throw fail(`Chrome's DevTools on port ${port} did not list its page within ${startupMs / 1000} s`, lastError);
    try {
      const version = await fetchJson(port, '/json/version');
      if (!String(version.webSocketDebuggerUrl).endsWith(browserPath)) throw fail(`port ${port} answered for another browser (${version.webSocketDebuggerUrl}, expected ${browserPath})`);
      target = (await fetchJson(port, '/json/list')).find(t => t.type === 'page' && t.webSocketDebuggerUrl?.includes(`:${port}/`));
    } catch (error) { if (closed) throw error; lastError = `Last error: ${error.message}. `; }
    if (!target) await sleep(100);
  }
  // Step 3: attach to the page.
  ws = new WebSocket(target.webSocketDebuggerUrl);
  const opened = await new Promise(resolve => {
    const timer = setTimeout(() => resolve('timed out'), commandMs);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve('open'); }, {once: true});
    ws.addEventListener('error', () => { clearTimeout(timer); resolve('error'); }, {once: true});
  });
  if (opened !== 'open') throw fail(`the DevTools WebSocket to the page did not open (${opened})`);
  let nextId = 0; const waiting = new Map(), listeners = [], log = [];
  ws.addEventListener('message', event => { const m = JSON.parse(event.data); if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); } else listeners.forEach(l => l(m)); });
  // A closed socket (Chrome crashed or was closed) fails every command still waiting instead of leaving it pending.
  ws.addEventListener('close', () => { for (const [id, settle] of waiting) settle({error: {message: 'the DevTools connection closed'}}); waiting.clear(); });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (closed || ws.readyState !== WebSocket.OPEN) { reject(new Error(`${method}: the DevTools connection is closed`)); return; }
    const id = ++nextId;
    const timer = setTimeout(() => { waiting.delete(id); reject(Object.assign(new Error(`${method}: no answer from Chrome within ${commandMs / 1000} s`), {code: 'CDP_TIMEOUT'})); }, commandMs);
    waiting.set(id, m => { clearTimeout(timer); if (m.error) reject(new Error(`${method}: ${m.error.message}`)); else resolve(m.result); });
    ws.send(JSON.stringify({id, method, params}));
  });
  const evaluate = async expression => { const r = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  listeners.push(m => { if (m.method === 'Runtime.consoleAPICalled') log.push(`${m.params.type}: ${m.params.args.map(a => a.value ?? a.description).join(' ')}`); if (m.method === 'Runtime.exceptionThrown') log.push(`exception: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`); if (m.method === 'Log.entryAdded') log.push(`${m.params.entry.level}: ${m.params.entry.text}`); });
  try {
    await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
    await send('Emulation.setFocusEmulationEnabled', {enabled: true});
  } catch (error) { throw fail('the page did not accept the setup commands', error.message); }
  const navigate = async (url, ready, width = 1100, height = 760) => {
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 2, mobile: false});
    await send('Page.navigate', {url});
    for (let i = 0; i < 150; i++) { if (await evaluate(ready).catch(error => { if (closed || ws.readyState !== WebSocket.OPEN || error.code === 'CDP_TIMEOUT') throw error; return false; })) return; await sleep(100); }
    throw new Error(`page did not become ready: ${url}\n${log.slice(-10).join('\n')}`);
  };
  const screenshot = async (clip) => Buffer.from((await send('Page.captureScreenshot', {format: 'png', ...(clip ? {clip: {...clip, scale: 1}} : {captureBeyondViewport: false})})).data, 'base64');
  return {send, evaluate, navigate, screenshot, log, port, close};
}
