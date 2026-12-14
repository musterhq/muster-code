import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCipheriv, createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {chromeCookieKey, decryptCookieValue, importableCookie, readChromeCookies, type ImportableCookie} from '../src/main/chrome-cookies.ts';
import {ChromeAccessError, ChromeSignIns, chromeProfileId, listChromeProfiles, looksSignedIn} from '../src/main/chrome-signins.ts';
import {chromeKeychainPassword, chromeRoot} from '../src/main/chrome-keychain.ts';

// #911 step 2: sign-ins copied from Chrome profiles into per-profile stores. Everything here is synthetic: a Chrome folder
// built in a temp directory, a fake Keychain and fake cookie stores. No real Chrome profile, Keychain or site is touched.
const PASSWORD = 'known-keychain-password';
const NOW = Date.parse('2026-12-14T12:00:00Z');
/** Chrome's expiry: microseconds since 1601. The result is past 2^53, so it is bound as a BigInt. */
const WEBKIT = (ms: number) => BigInt(Math.floor(ms / 1000) + 11_644_473_600) * 1_000_000n;

/** Encrypt the way Chrome on macOS does (the inverse of decryptCookieValue), for building a synthetic cookie file. */
function chromeEncrypt(value: string, hostKey: string, version: number, password = PASSWORD): Buffer {
  const cipher = createCipheriv('aes-128-cbc', chromeCookieKey(password), Buffer.alloc(16, 0x20));
  const plain = Buffer.concat([version >= 24 ? createHash('sha256').update(hostKey).digest() : Buffer.alloc(0), Buffer.from(value)]);
  return Buffer.concat([Buffer.from('v10'), cipher.update(plain), cipher.final()]);
}
interface Seed {host: string; name: string; value: string; path?: string; secure?: boolean; httpOnly?: boolean; expires?: number | null; sameSite?: number; password?: string; plain?: boolean}
function cookieFileWith(dir: string, seeds: Seed[], version = 24): string {
  mkdirSync(join(dir, 'Network'), {recursive: true});
  const file = join(dir, 'Network', 'Cookies'), db = new DatabaseSync(file);
  db.exec('CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR)');
  db.exec('CREATE TABLE cookies(creation_utc INTEGER NOT NULL, host_key TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, encrypted_value BLOB NOT NULL, path TEXT NOT NULL, expires_utc INTEGER NOT NULL, is_secure INTEGER NOT NULL, is_httponly INTEGER NOT NULL, has_expires INTEGER NOT NULL, samesite INTEGER NOT NULL)');
  db.prepare("INSERT INTO meta VALUES ('version', ?)").run(String(version));
  const insert = db.prepare('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const seed of seeds) {
    const expires = seed.expires === undefined ? NOW + 30 * 86_400_000 : seed.expires;
    insert.run(WEBKIT(NOW), seed.host, seed.name, seed.plain ? seed.value : '', seed.plain ? Buffer.alloc(0) : chromeEncrypt(seed.value, seed.host, version, seed.password), seed.path ?? '/',
      expires === null ? 0n : WEBKIT(expires), seed.secure === false ? 0 : 1, seed.httpOnly === false ? 0 : 1, expires === null ? 0 : 1, seed.sameSite ?? -1);
  }
  db.close();
  return file;
}
function chromeFolder(t: TestContext, profiles: Record<string, {name: string; email?: string; cookies?: Seed[]}>): string {
  const root = mkdtempSync(join(tmpdir(), 'muster-chrome-911-')); t.after(() => rmSync(root, {recursive: true, force: true}));
  const cache: Record<string, unknown> = {};
  for (const [dir, profile] of Object.entries(profiles)) {
    cache[dir] = {name: profile.name, ...(profile.email ? {user_name: profile.email} : {})};
    if (profile.cookies) cookieFileWith(join(root, dir), profile.cookies);
  }
  writeFileSync(join(root, 'Local State'), JSON.stringify({profile: {info_cache: cache}}));
  return root;
}
function harness(t: TestContext, root: string | undefined, options: {password?: () => Promise<string>} = {}) {
  const stores = new Map<string, ImportableCookie[]>(), asked = {keychain: 0};
  const dataDir = mkdtempSync(join(tmpdir(), 'muster-signins-911-')); t.after(() => rmSync(dataDir, {recursive: true, force: true}));
  const indexFile = join(dataDir, 'browser-signins.json');
  const make = () => new ChromeSignIns({
    root: () => root, indexFile, now: () => NOW,
    keychainPassword: options.password ?? (async () => { asked.keychain++; return PASSWORD; }),
    cookieStore: partition => ({async set(details) { (stores.get(partition) ?? stores.set(partition, []).get(partition)!).push(details); }}),
  });
  return {signins: make(), make, stores, asked, indexFile};
}

// Spec: MUS-SPEC-09-911A (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911a)
test('Chrome’s cookie encryption is read with the key derived from the Keychain password, and a value for another host or key is refused', () => {
  // Known answers made outside this code (python hashlib.pbkdf2_hmac and openssl enc), not by chromeEncrypt.
  const key = chromeCookieKey(PASSWORD);
  assert.equal(key.toString('hex'), '05522ae702a2b8dc7a2faaec29cb677d');
  const hex = Buffer.concat([Buffer.from('v10'), Buffer.from('cb72bbc3b843bfd696be752fde8cb6ecabcd092b0332bc5760f823fed664a7f25f3a111075744d40efd41be240801fa77e76ec75c36a4513c7df4c3fb963eb66', 'hex')]);
  assert.equal(decryptCookieValue(hex, key, '.example.com', 24), 'session-token-value-123', 'version 24 values start with the host’s hash, which is checked and removed');
  assert.equal(decryptCookieValue(hex, key, '.other.example', 24), undefined, 'a value copied onto another host’s row is refused');
  const legacy = Buffer.concat([Buffer.from('v10'), Buffer.from('bb670248ccfb64ffd30b13647fcfede62429ed741a311f2f839eea51d6b61aae', 'hex')]);
  assert.equal(decryptCookieValue(legacy, key, '.example.com', 23), 'legacy-value-v10', 'older files have no host hash');
  assert.equal(decryptCookieValue(hex, chromeCookieKey('another password'), '.example.com', 24), undefined, 'the wrong key reads nothing');
  assert.equal(decryptCookieValue(Buffer.from('v20' + 'x'.repeat(40)), key, '.example.com', 24), undefined, 'a newer scheme this reader does not know is refused, not guessed');
  assert.equal(decryptCookieValue(Buffer.from('v10'), key, '.example.com', 24), undefined, 'a truncated value is refused');
});

// Spec: MUS-SPEC-09-911B (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911b)
test('a Chrome cookie file is read from a private copy, becomes cookies for the host they were set for, and what cannot be used is counted', t => {
  const root = mkdtempSync(join(tmpdir(), 'muster-chrome-911-')); t.after(() => rmSync(root, {recursive: true, force: true}));
  const file = cookieFileWith(root, [
    {host: '.example.com', name: 'session', value: 'domain-cookie-value', sameSite: 1},
    {host: 'app.example.com', name: 'sid', value: 'host-only-value', secure: false, httpOnly: true},
    {host: 'plain.example.net', name: 'theme', value: 'dark', plain: true, secure: false, httpOnly: false, expires: null},
    {host: '.example.com', name: 'old', value: 'expired', expires: NOW - 86_400_000},
    {host: '.example.com', name: 'locked', value: 'other key', password: 'a different keychain'},
    {host: '.example.com', name: '__Host-bad', value: 'domain cookie with a host prefix'},
    {host: '.example.com', name: 'tracked', value: 'none without secure', secure: false, sameSite: 0},
  ]);
  const before = readFileSync(file), tmpBefore = readdirSync(tmpdir()).filter(name => name.startsWith('muster-chrome-cookies-'));
  const read = readChromeCookies(file, chromeCookieKey(PASSWORD), NOW);
  assert.ok(readFileSync(file).equals(before), 'Chrome’s own file is not changed');
  assert.deepEqual(readdirSync(tmpdir()).filter(name => name.startsWith('muster-chrome-cookies-')), tmpBefore, 'the private copy is removed again');
  const byName = new Map(read.cookies.map(cookie => [cookie.name, cookie]));
  assert.deepEqual([...byName.keys()].sort(), ['session', 'sid', 'theme']);
  assert.deepEqual(byName.get('session'), {url: 'https://example.com/', name: 'session', value: 'domain-cookie-value', path: '/', domain: '.example.com', secure: true, httpOnly: true, expirationDate: Math.floor(NOW / 1000) + 30 * 86_400, sameSite: 'lax'});
  assert.equal(byName.get('sid')?.url, 'http://app.example.com/'); assert.equal('domain' in byName.get('sid')!, false, 'a host-only cookie stays host-only');
  assert.equal(byName.get('sid')?.sameSite, 'unspecified');
  assert.equal(byName.get('theme')?.value, 'dark', 'an unencrypted value is read as it is'); assert.equal('expirationDate' in byName.get('theme')!, false, 'a session cookie has no expiry');
  assert.equal(read.skipped, 4); assert.equal(read.undecryptable, 1, 'the one encrypted with another key is counted apart');
});

// Spec: MUS-SPEC-09-911C (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911c)
test('a cookie is only ever set for the host it belongs to, and a row with a hostile host or name is dropped', () => {
  const row = (host: string, name = 'session') => ({host_key: host, name, value: '', encrypted_value: null, path: '/', expires_s: Math.floor(NOW / 1000) + 86_400, is_secure: 1, is_httponly: 1, samesite: 1, has_expires: 1});
  const cookie = (host: string, name?: string) => importableCookie(row(host, name), 'v', NOW / 1000);
  assert.equal(cookie('.Example.COM')?.url, 'https://example.com/'); assert.equal(cookie('.Example.COM')?.domain, '.example.com');
  assert.equal(cookie('example.com')?.domain, undefined);
  for (const bad of ['', '.', 'example.com/evil', 'example.com:8080', 'a b.com', 'evil.com\u0000.good.com', '.example.com;path=/', 'ex\nample.com', '-.com']) assert.equal(cookie(bad), undefined, `host ${JSON.stringify(bad)} is refused`);
  for (const bad of ['', 'a b', 'a;b', 'a=b', 'a\r\nSet-Cookie: x=y']) assert.equal(cookie('example.com', bad), undefined, `name ${JSON.stringify(bad)} is refused`);
  assert.equal(importableCookie(row('example.com'), 'a;b=c', NOW / 1000), undefined, 'a value that would add another cookie is refused');
  assert.equal(importableCookie({...row('example.com'), path: 'no-slash'}, 'v', NOW / 1000)?.path, '/');
});

// Spec: MUS-SPEC-09-911D (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911d)
test('each Chrome profile is copied into its own store, so two accounts on one site never share a cookie jar', async t => {
  const root = chromeFolder(t, {
    Default: {name: 'Personal', email: 'me@example.org', cookies: [{host: '.google.com', name: 'SID', value: 'PERSONAL-GOOGLE-SESSION'}, {host: '.github.com', name: 'user_session', value: 'PERSONAL-GITHUB'}]},
    'Profile 1': {name: 'Work', email: 'me@acme.example', cookies: [{host: '.google.com', name: 'SID', value: 'WORK-GOOGLE-SESSION'}, {host: 'acme.atlassian.net', name: 'cloud.session.token', value: 'WORK-JIRA'}]},
  });
  const {signins, stores, asked} = harness(t, root);
  const status = signins.status();
  assert.deepEqual(status.profiles.map(profile => [profile.id, profile.name, profile.email]), [['chrome-default', 'Personal', 'me@example.org'], ['chrome-profile-1', 'Work', 'me@acme.example']]);
  const personal = await signins.importProfile('chrome-default'), work = await signins.importProfile('chrome-profile-1');
  assert.deepEqual([personal.cookies, personal.sites, work.cookies, work.sites], [2, 2, 2, 2]);
  assert.equal(asked.keychain, 2, 'the Keychain is read once per import');
  const values = (partition: string) => (stores.get(partition) ?? []).map(cookie => cookie.value).sort();
  assert.deepEqual(values('persist:muster-browser-chrome-default'), ['PERSONAL-GITHUB', 'PERSONAL-GOOGLE-SESSION']);
  assert.deepEqual(values('persist:muster-browser-chrome-profile-1'), ['WORK-GOOGLE-SESSION', 'WORK-JIRA']);
  assert.deepEqual([...stores.keys()].sort(), ['persist:muster-browser-chrome-default', 'persist:muster-browser-chrome-profile-1'], 'nothing is written to any other store');
  assert.deepEqual(signins.status().profiles.map(profile => profile.imported?.sites), [2, 2], 'the status says what was copied');
});

// Spec: MUS-SPEC-09-911E (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911e)
test('a page opens in the store that holds a sign-in for it, the last one used wins when two fit, and only host names are kept', async t => {
  const root = chromeFolder(t, {
    Default: {name: 'Personal', cookies: [{host: '.google.com', name: 'SID', value: 'PERSONAL-GOOGLE-SECRET'}, {host: '.example.org', name: '_ga', value: 'TRACKER-SECRET', httpOnly: false}]},
    'Profile 1': {name: 'Work', cookies: [{host: '.google.com', name: 'SID', value: 'WORK-GOOGLE-SECRET'}, {host: 'acme.atlassian.net', name: 'cloud.session.token', value: 'JIRA-SECRET'}]},
  });
  const {signins, make, indexFile} = harness(t, root);
  assert.equal(signins.siteProfile('https://acme.atlassian.net/browse/A-1'), undefined, 'nothing is routed before a copy');
  await signins.importProfile('chrome-default'); await signins.importProfile('chrome-profile-1');
  assert.equal(signins.siteProfile('https://acme.atlassian.net/browse/A-1'), 'chrome-profile-1');
  assert.equal(signins.siteProfile('https://other.atlassian.net/'), undefined, 'a host-only cookie does not reach another host');
  assert.equal(signins.siteProfile('https://mail.google.com/mail'), 'chrome-default', 'a domain cookie reaches its subdomains; the first store wins a tie');
  assert.deepEqual(signins.candidates('https://mail.google.com/'), ['chrome-default', 'chrome-profile-1'], 'both are offered');
  assert.equal(signins.siteProfile('https://www.example.org/'), undefined, 'an analytics cookie is not a sign-in');
  assert.equal(signins.siteProfile('file:///etc/passwd'), undefined); assert.equal(signins.siteProfile('not a url'), undefined);
  signins.used('https://mail.google.com/', 'chrome-profile-1');
  assert.equal(signins.siteProfile('https://mail.google.com/'), 'chrome-profile-1', 'the store used last for that site now wins');
  assert.equal(signins.siteProfile('https://accounts.google.com/'), 'chrome-default', 'the choice is for that site only');
  assert.equal(make().siteProfile('https://mail.google.com/'), 'chrome-profile-1', 'and it survives a restart');
  const saved = readFileSync(indexFile, 'utf8');
  for (const secret of ['PERSONAL-GOOGLE-SECRET', 'WORK-GOOGLE-SECRET', 'JIRA-SECRET', 'TRACKER-SECRET']) assert.ok(!saved.includes(secret), 'no cookie value is written to the index');
  assert.deepEqual(Object.keys(JSON.parse(saved).profiles['chrome-profile-1'].sites).sort(), ['acme.atlassian.net', 'google.com'], 'the host names are what the index keeps');
  for (const name of ['_ga', '_gid', '_fbp', '__utma', 'OptanonConsent', 'cf_clearance']) assert.equal(looksSignedIn({name, httpOnly: true}), false, `${name} is a tracker or a challenge, not a sign-in`);
  for (const name of ['sessionid', 'auth_token', 'SID', 'cloud.session.token']) assert.equal(looksSignedIn({name, httpOnly: name === 'SID'}), true, `${name} is a sign-in`);
});

// Spec: MUS-SPEC-09-911F (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911f)
test('when macOS does not allow the key to be read nothing is copied and the person is told what to do', async t => {
  const root = chromeFolder(t, {Default: {name: 'Personal', cookies: [{host: '.github.com', name: 'user_session', value: 'GITHUB-SECRET'}]}});
  const refused = harness(t, root, {password: async () => { throw new ChromeAccessError('macOS did not allow Muster to read Chrome’s sign-in key. Try again and choose Allow when it asks.', 'denied'); }});
  await assert.rejects(() => refused.signins.importProfile('chrome-default'), (error: unknown) => error instanceof ChromeAccessError && error.kind === 'denied' && /choose Allow/.test(error.message));
  assert.equal(refused.stores.size, 0, 'no store was touched'); assert.deepEqual(refused.signins.status().profiles.map(profile => profile.imported), [undefined], 'and nothing is recorded');
  await assert.rejects(() => refused.signins.importProfile('chrome-nothing'), /no longer on this computer/);
  const elsewhere = harness(t, undefined);
  assert.equal(elsewhere.signins.status().available, false); assert.match(elsewhere.signins.status().reason ?? '', /macOS/);
  await assert.rejects(() => elsewhere.signins.importProfile('chrome-default'), (error: unknown) => error instanceof ChromeAccessError && error.kind === 'unavailable');
  // The real Keychain read: an exact argument list (no shell), the newline trimmed, and each failure said in its own words.
  const calls: Array<{file: string; args: string[]}> = [];
  const run = (outcome: {error?: {code?: number; killed?: boolean}; stdout?: string}) => (file: string, args: string[], _options: unknown, done: (error: never, stdout: string) => void) => { calls.push({file, args}); done((outcome.error ?? null) as never, outcome.stdout ?? ''); };
  assert.equal(await chromeKeychainPassword(run({stdout: 'secret-from-keychain\n'})), 'secret-from-keychain');
  assert.deepEqual(calls[0], {file: '/usr/bin/security', args: ['find-generic-password', '-w', '-s', 'Chrome Safe Storage', '-a', 'Chrome']});
  await assert.rejects(() => chromeKeychainPassword(run({error: {code: 44}})), (error: unknown) => error instanceof ChromeAccessError && error.kind === 'missing');
  await assert.rejects(() => chromeKeychainPassword(run({stdout: '\n'})), (error: unknown) => error instanceof ChromeAccessError && error.kind === 'missing');
  await assert.rejects(() => chromeKeychainPassword(run({error: {code: 51}})), (error: unknown) => error instanceof ChromeAccessError && error.kind === 'denied' && /choose Allow/.test(error.message));
  await assert.rejects(() => chromeKeychainPassword(run({error: {killed: true}})), (error: unknown) => error instanceof ChromeAccessError && /in time/.test(error.message));
  assert.equal(chromeRoot('linux', '/home/a'), undefined); assert.equal(chromeRoot('win32', 'C:\\Users\\a'), undefined);
  assert.equal(chromeRoot('darwin', '/Users/a'), '/Users/a/Library/Application Support/Google/Chrome');
});

// Spec: MUS-SPEC-09-911G (docs/spec/clauses/09-browser-and-previews.md#mus-spec-09-911g)
test('Chrome profiles are listed from Local State with their names, and a folder with no cookie file or an odd name is left out', t => {
  const root = chromeFolder(t, {
    Default: {name: 'Person 1', email: 'a@example.com', cookies: []},
    'Profile 2': {name: 'Ragnar', cookies: []},
    'Guest Profile': {name: 'Guest'},
    '../chrome-911-escape': {name: 'Escape'},
  });
  // A folder name that climbs out of Chrome's folder is left out even when a cookie file really is there.
  const outside = join(root, '..', 'chrome-911-escape'); t.after(() => rmSync(outside, {recursive: true, force: true})); cookieFileWith(outside, []);
  assert.deepEqual(listChromeProfiles(root).map(profile => [profile.id, profile.dir, profile.name, profile.email]), [['chrome-default', 'Default', 'Person 1', 'a@example.com'], ['chrome-profile-2', 'Profile 2', 'Ragnar', undefined]]);
  assert.deepEqual(listChromeProfiles(join(root, 'missing')), [], 'a missing Chrome folder lists nothing');
  assert.equal(chromeProfileId('Profile 12'), 'chrome-profile-12'); assert.equal(chromeProfileId('Ünïcode!'), 'chrome-n-code'); assert.match(chromeProfileId('x'.repeat(200)), /^chrome-x{48}$/);
  assert.match(chromeProfileId('Default'), /^[a-zA-Z0-9_-]{1,64}$/, 'a valid Muster browser profile id');
});
