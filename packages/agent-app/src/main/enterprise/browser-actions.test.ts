import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {EnterpriseBrowser} from './browser.ts';

const ok = () => {};
class Page extends EventEmitter {
  id = 7;
  url = 'about:blank';
  navigationHistory = {canGoBack: () => false, canGoForward: () => false};
  getURL() { return this.url; }
  getTitle() { return 'Work'; }
  isDestroyed() { return false; }
  isLoading() { return false; }
  setAudioMuted = ok;
  setWindowOpenHandler = ok;
  close = ok;
  async loadURL(url: string) { this.url = url; this.emit('did-navigate', {}, url); }
  searches: string[] = [];
  findInPage(query: string) { return this.searches.push(query); }
  stopFindInPage() { this.searches.push('closed'); }
  reads = 0;
  selected = async () => 'Selected invoice';
  executeJavaScriptInIsolatedWorld(world: number, scripts: {code: string}[]) {
    assert.ok(world > 0);
    assert.match(scripts[0].code, /getSelection|createTreeWalker/);
    assert.doesNotMatch(scripts[0].code, /evil|innerHTML|innerText|clipboard/);
    this.reads++;
    return this.selected();
  }
}

// Spec: MUS-SPEC-15-1162P (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162p)
test('Find and ask about selected text only in the signed-in workspace browser', async t => {
  const events: unknown[] = [], page = new Page();
  const win = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), {send: (_name: string, data: unknown) => events.push(data), getZoomFactor: () => 1, isDestroyed: () => false}),
    isDestroyed: () => false, isVisible: () => true, isFocused: () => true, isMinimized: () => false,
    getContentSize: () => [1200, 800], contentView: {addChildView: ok, removeChildView: ok},
  });
  const clear = async () => {};
  const session = Object.assign(new EventEmitter(), {webRequest: {onBeforeRequest: ok},
    closeAllConnections: clear, clearStorageData: clear, clearAuthCache: clear, clearCache: clear,
    setPermissionRequestHandler: ok, setPermissionCheckHandler: ok, setDevicePermissionHandler: ok, setDisplayMediaRequestHandler: ok});
  const grant = {site_id: 'example', user: 'employee', hosts: ['work.example'], agent: true};
  const browser = new EnterpriseBrowser(win as never, async () => grant, {
    confirm: async () => false, getSession: () => session as never,
    createView: () => ({webContents: page, setBounds: ok, setVisible: ok, setBackgroundColor: ok}) as never,
  });
  t.after(() => browser.clear());
  const run = (action: string, args: Record<string,string> = {}) =>
    browser.run({workspace:'studio', lease:'first', action, ...args});
  const initial = await run('mount', {x:'120',y:'80',width:'500',height:'400',url:'https://work.example/orders'});
  const target = {id:initial!.active, url:page.url, revision:String(initial!.tabs[0].revision)};
  const ask = async (extra: Record<string,string> = {}) =>
    (await run('askSelection',{...target,...extra}) as {selection?: string})?.selection;
  await run('find',{...target,query:'invoice'});
  page.emit('found-in-page',{}, {requestId:1,finalUpdate:true,activeMatchOrdinal:1,matches:3});
  await Promise.resolve();
  assert.match(JSON.stringify(events), /1 of 3 matches/);
  await run('stopFind',target);
  assert.deepEqual(page.searches,['invoice','closed']);
  assert.equal(page.reads,0);
  const observe = async (extra: Record<string,string> = {}) =>
    (await run('observe',{...target,...extra}) as {observation?: string})?.observation;
  assert.equal(await observe({id:'foreign'}),undefined);
  assert.equal(await observe({script:'evil'}),'Selected invoice');
  assert.equal(await ask({script:'evil'}),'Selected invoice');
  assert.doesNotMatch(JSON.stringify(events),/Selected invoice/);
  await assert.rejects(run('askSelection',{...target,workspace:'foreign'}));
  await assert.rejects(run('askSelection',{...target,lease:'old'}));
  assert.equal(await ask({id:'another'}),undefined);
  grant.agent=false;
  assert.equal(await observe(),undefined);
  assert.equal(await ask(),undefined);
  grant.agent=true;
  await run('hide');
  assert.equal(await ask(),undefined);
  assert.equal(await observe(),undefined);
  assert.equal(page.reads,2);
  const shown = await run('position',{x:'120',y:'80',width:'500',height:'400'});
  assert.equal(await observe(),undefined);
  target.revision = String(shown!.tabs[0].revision);
  page.selected = async () => 'x'.repeat(1501);
  assert.equal(await ask(),undefined);
  page.selected = async () => { grant.agent=false; return 'Revoked'; };
  assert.equal(await ask(),undefined);
  grant.agent=true;
  page.selected = async () => { await page.loadURL('https://work.example/changed'); return 'Stale'; };
  assert.equal(await observe(),undefined);
  assert.equal(page.reads,5);
  grant.user='somebody else';
  await assert.rejects(ask({url:page.url}));
});

// Spec: MUS-SPEC-15-1162W (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162w)
test('Public searches require an approved search host and keep unlisted destinations blocked', async t => {
  const events: unknown[] = [], page = new Page();
  const win = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), {send: (_name: string, data: unknown) => events.push(data), getZoomFactor: () => 1, isDestroyed: () => false}),
    isDestroyed: () => false, isVisible: () => true, isFocused: () => true, isMinimized: () => false,
    getContentSize: () => [1200, 800], contentView: {addChildView: ok, removeChildView: ok},
  });
  const clear = async () => {};
  const session = Object.assign(new EventEmitter(), {webRequest: {onBeforeRequest: ok},
    closeAllConnections: clear, clearStorageData: clear, clearAuthCache: clear, clearCache: clear,
    setPermissionRequestHandler: ok, setPermissionCheckHandler: ok, setDevicePermissionHandler: ok, setDisplayMediaRequestHandler: ok});
  const grant = {site_id: 'example', user: 'employee', hosts: ['work.example','html.duckduckgo.com'], agent: true};
  const browser = new EnterpriseBrowser(win as never, async () => grant, {
    confirm: async () => false, getSession: () => session as never,
    createView: () => ({webContents: page, setBounds: ok, setVisible: ok, setBackgroundColor: ok}) as never,
  });
  t.after(() => browser.clear());
  const run = (action: string, args: Record<string,string> = {}) =>
    browser.run({workspace:'studio', lease:'first', action, ...args});
  const initial = await run('mount', {x:'120',y:'80',width:'500',height:'400',url:'https://work.example/orders'});
  await run('navigate',{url:'concrete testing guide'});
  const destination = new URL(page.url);
  assert.equal(destination.origin,'https://html.duckduckgo.com');
  assert.equal(destination.searchParams.get('q'),'concrete testing guide');
  for (const url of ['unlisted.example','http://unlisted.example/path','https://a:b@work.example','javascript:alert(1)','file:///a','person@example.org','https://invalid host']) {
    await run('navigate',{url});
    assert.equal(page.url,destination.href);
  }
  await run('navigate',{url:'work.example'});
  assert.equal(new URL(page.url).host,'work.example');
  grant.hosts=['work.example'];
  await assert.rejects(run('navigate',{url:'another web search'}));
});
