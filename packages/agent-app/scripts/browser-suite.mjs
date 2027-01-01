import {build} from 'esbuild';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export async function browserSuite(name, {reduce=false, capture, theme='light', extra={}, viewport, deadlineMs=30_000, input=false}={}) {
await mkdir(path.join(root, 'dist'), {recursive: true});
const outdir = await mkdtemp(path.join(root, 'dist/browser-test-'));
const chromePath = process.env.CHROME_PATH ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'chromium');
let chrome, ws;
const server = createServer(async (req, res) => {
  const name = path.basename(new URL(req.url,'http://localhost').pathname) || 'index.html';
  if (req.url?.startsWith('/avatars/') && /^[a-z]+[.]png$/.test(name)) {
    try { res.setHeader('Content-Type','image/png'); res.end(await readFile(path.join(root,'src/shared/avatars',name))); }
    catch { res.statusCode=404; res.end(); }
    return;
  }
  if (name === 'index.html') {res.end('<html><head><link rel="stylesheet" href="/test.css"><style>html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script type="module" src="/test.js"></script></body></html>'); return;}
  try {res.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript'); res.end(await readFile(path.join(outdir, name)));}
  catch {res.statusCode = 404; res.end();}
});
try {
  // dom-check.ts reports with process.stdout.write, which a browser page does not have.
  await build({entryPoints: [path.join(root, `tests/${name}.browser.tsx`)], outfile: path.join(outdir, 'test.js'), bundle: true, platform: 'browser', format: 'esm', jsx: 'automatic', loader: {'.woff2': 'file', '.woff': 'file', '.ttf': 'file'}, define: {'process.env.NODE_ENV': '"production"'}, banner: {js: 'globalThis.process ??= {stdout: {write: text => console.log(String(text).trimEnd())}};'}, logLevel: 'warning'});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  chrome = spawn(chromePath, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${path.join(outdir, 'profile')}`, 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
  console.log(name,theme,reduce?'reduced':'normal','starting');
  const endpoint = await new Promise((resolve, reject) => {
    let stderr = '';
    // #1291: a cold CI runner can take well over 15 s to start Chrome; give it 30 s and show the end of its stderr.
    const timeout = setTimeout(() => reject(new Error(`Chrome startup timed out after 30 s${stderr.trim() ? `\nChrome stderr:\n${stderr.trim().split('\n').slice(-5).join('\n')}` : ''}`)), 30_000);
    chrome.once('error', error=>{clearTimeout(timeout);reject(error);});
    chrome.once('exit',(code,signal)=>{clearTimeout(timeout);reject(new Error(`${name}: browser exited before startup (${signal??code})`));});
    chrome.stderr.on('data', chunk => {stderr += chunk; const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/); if (match) {clearTimeout(timeout); resolve(match[1]);}});
  });
  const pages = await (await fetch(`http://127.0.0.1:${new URL(endpoint).port}/json/list`,{signal:AbortSignal.timeout(15000)})).json();
  ws = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
  const pending = new Map();
  const disconnected=()=>{
    for(const {fail} of pending.values())fail(new Error(name+': browser disconnected'));
  };
  ws.addEventListener('close',disconnected);
  ws.addEventListener('error',disconnected);
  let id=0;
  function bounded(method,start,ms=45000){
    return new Promise((resolve,reject)=>{
      const key=++id;
      const finish=(fn,value)=>{clearTimeout(timer);pending.delete(key);fn(value);};
      const fail=error=>finish(reject,error);
      const timer=setTimeout(()=>fail(Error(name+': timeout waiting for '+method)),ms);
      const done=value=>finish(resolve,value);
      pending.set(key,{done,fail});
      try{start(key,done);}catch(error){fail(error);}
    });
  }
  await bounded('connection',(_,done)=>ws.addEventListener('open',done,{once:true}),15000);
  ws.addEventListener('message',event=>{
    const message=JSON.parse(event.data);
    pending.get(message.id)?.done(message);
  });
  const call=(method,params={})=>bounded(method,id=>ws.send(JSON.stringify({id,method,params})));
  // #1315: `input` lets the page send real (trusted) mouse and key events through the DevTools protocol, so pointer
  // capture, hit testing and click targeting are Chrome's own. The page calls __musterInput(JSON.stringify({seq, events}))
  // and waits for globalThis.__musterInputDone(seq); each event is an Input.dispatchMouseEvent or Input.dispatchKeyEvent.
  if (input) {
    ws.addEventListener('message', async event => {
      const message = JSON.parse(event.data);
      if (message.method !== 'Runtime.bindingCalled' || message.params?.name !== '__musterInput') return;
      const {seq, events} = JSON.parse(message.params.payload);
      let error = '';
      try { for (const item of events) { if (item.method !== 'Input.dispatchMouseEvent' && item.method !== 'Input.dispatchKeyEvent') throw new Error(`input bridge refuses ${item.method}`); const reply = await call(item.method, item.params); if (reply.error) throw new Error(JSON.stringify(reply.error)); } }
      catch (cause) { error = String(cause?.message ?? cause); }
      await call('Runtime.evaluate', {expression: `globalThis.__musterInputDone(${Number(seq)}, ${JSON.stringify(error)})`});
    });
    await call('Runtime.enable');
    await call('Runtime.addBinding', {name: '__musterInput'});
  }
  // A headless page is never focused, so :focus-visible would never match; emulate a focused window.
  await call('Emulation.setFocusEmulationEnabled', {enabled: true});
  if (reduce) await call('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  // A suite may pin the window (the app's smallest is 760x480); a capture defaults to a roomy 1320x800.
  if (capture || viewport) await call('Emulation.setDeviceMetricsOverride', {width:viewport?.width ?? 1320,height:viewport?.height ?? 800,deviceScaleFactor:1,mobile:false});
  const query = new URLSearchParams({theme, mode:capture?'capture':'test', motion:reduce?'reduce':'normal', ...extra});
  await call('Page.navigate', {url: `http://127.0.0.1:${server.address().port}/?${query}`});
  // A suite that times a slow page before its fix may ask for longer than the default 30 seconds.
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const check = await call('Runtime.evaluate', {expression: '!!globalThis.testResult', returnByValue: true});
    if (check.result?.result?.value) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const result = await call('Runtime.evaluate', {expression: 'globalThis.testResult', awaitPromise: true, returnByValue: true, timeout: 30_000});
  if (result.error || result.result?.exceptionDetails || !result.result?.result?.value) throw new Error(JSON.stringify(result));
  const value = result.result.result.value;
  if (value && typeof value === 'object' && value.ok === false) throw new Error(`${name} failed: ${JSON.stringify(value)}`);
  if (capture) {
    const shot = await call('Page.captureScreenshot', {format:'png'});
    await writeFile(capture, Buffer.from(shot.result.data, 'base64'));
  }
  console.log(`${name}: ${capture?'captured':'PASS'}`, JSON.stringify(value));
} finally {
  ws?.close();
  if(chrome?.pid && chrome.exitCode===null && chrome.signalCode===null){
    await new Promise(resolve=>{
      const force=setTimeout(()=>chrome.kill('SIGKILL'),3000);
      chrome.once('exit',()=>{clearTimeout(force);resolve();});
      chrome.kill();
    });
  }
  server.closeAllConnections();
  server.close();
  await rm(outdir, {recursive: true, force: true, maxRetries: 4, retryDelay: 100});
}
}
