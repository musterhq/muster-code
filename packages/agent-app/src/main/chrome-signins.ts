/**
 * #911 step 2: sign-ins copied from the person's Chrome profiles into the in-app browser.
 *
 * Each Chrome profile gets its own cookie store inside Muster (`chrome-<folder>`), so two accounts on the same site (two
 * Google accounts, two Jira sites) never share a cookie jar. The person never picks a store: `siteProfile` answers which
 * store holds a sign-in for a page, and the tab opens in it. Cookie values are written straight into that store by
 * `importProfile` and are never kept, logged or sent to the renderer. Only host names are kept, in a small index file, so
 * Muster can tell which store a site belongs to without reading the stores.
 */
import {chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {chromeCookieKey, cookieFile, readChromeCookies, type CookieRead, type ImportableCookie} from './chrome-cookies.ts';

export interface ChromeProfile {id: string; dir: string; name: string; email?: string}
export interface ChromeImportResult {profileId: string; cookies: number; sites: number; skipped: number; undecryptable: number}
export interface ChromeProfileStatus extends ChromeProfile {imported?: {at: number; sites: number; cookies: number}}
export interface ChromeSignInsStatus {available: boolean; reason?: string; profiles: ChromeProfileStatus[]}

/** Why a read of Chrome's sign-in key failed, in words the person can act on. */
export class ChromeAccessError extends Error {
  constructor(message: string, readonly kind: 'denied' | 'missing' | 'unavailable') { super(message); this.name = 'ChromeAccessError'; }
}

export interface ChromeSignInsDeps {
  /** Chrome's user data folder, or undefined where Chrome sign-ins cannot be read (anything but macOS for now). */
  root(): string | undefined;
  /** Ask the OS for the key Chrome encrypts cookies with. The OS shows its own permission prompt. Rejects with ChromeAccessError. */
  keychainPassword(): Promise<string>;
  /** The cookie store behind a partition name. */
  cookieStore(partition: string): {set(details: ImportableCookie): Promise<void>};
  /** The index file: host names only. */
  indexFile: string;
  now?(): number;
  /** Test seam for the cookie reader. */
  read?(file: string, key: Buffer, now: number): CookieRead;
}

/** The store name for one Chrome profile folder. It is a Muster browser profile id (letters, digits, `-` and `_`). */
export function chromeProfileId(dir: string): string {
  return `chrome-${dir.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'profile'}`;
}

/** The Chrome profiles listed in `Local State`, in the order Chrome shows them. A folder Chrome lists but that has no cookie file is skipped. */
export function listChromeProfiles(root: string): ChromeProfile[] {
  let state: unknown;
  try { state = JSON.parse(readFileSync(join(root, 'Local State'), 'utf8')); } catch { return []; }
  const cache = (state as {profile?: {info_cache?: Record<string, {name?: unknown; user_name?: unknown; gaia_name?: unknown}>}})?.profile?.info_cache;
  if (!cache || typeof cache !== 'object') return [];
  const profiles: ChromeProfile[] = [];
  for (const [dir, info] of Object.entries(cache)) {
    if (!/^[A-Za-z0-9 _-]{1,64}$/.test(dir) || !cookieFile(join(root, dir))) continue;
    const name = typeof info?.name === 'string' && info.name ? info.name.slice(0, 80) : dir;
    const email = typeof info?.user_name === 'string' && info.user_name.includes('@') ? info.user_name.slice(0, 120) : undefined;
    profiles.push({id: chromeProfileId(dir), dir, name, ...(email ? {email} : {})});
  }
  return profiles;
}

/**
 * Whether a cookie looks like part of a sign-in rather than analytics or a preference: it is hidden from page scripts or
 * its name says session, token, auth or login, and it is not a known tracker. A site is mapped to a store only by these.
 */
export function looksSignedIn(cookie: Pick<ImportableCookie, 'name' | 'httpOnly'>): boolean {
  if (/^(_ga|_gid|_gat|_gcl|_fbp|_fbc|__utm|_hj|_clck|_clsk|amplitude|mp_|ajs_|optimizely|_pk_|_uet|__hs|hubspot|cf_clearance|__cf|_cfuvid|OptanonConsent|OptanonAlertBoxClosed|CookieConsent)/i.test(cookie.name)) return false;
  return cookie.httpOnly || /(sess|auth|token|sid$|login|jwt|sso|ticket|credential)/i.test(cookie.name);
}

interface SiteRow {domain: boolean; count: number}
interface ProfileIndex {at: number; cookies: number; sites: Record<string, SiteRow>}
interface Index {version: 1; profiles: Record<string, ProfileIndex>; lastUsed: Record<string, string>}

/** The part of a host the index is keyed by: the host without a leading dot or a port, lower case. */
function siteOf(hostname: string): string { return hostname.toLowerCase().replace(/^\.+/, '').replace(/\.+$/, ''); }

export class ChromeSignIns {
  private index?: Index;
  constructor(private readonly deps: ChromeSignInsDeps) {}
  private now(): number { return this.deps.now?.() ?? Date.now(); }
  private load(): Index {
    if (this.index) return this.index;
    try {
      const value = JSON.parse(readFileSync(this.deps.indexFile, 'utf8')) as Partial<Index>;
      if (value.version === 1 && value.profiles && typeof value.profiles === 'object') {
        this.index = {version: 1, profiles: value.profiles, lastUsed: value.lastUsed && typeof value.lastUsed === 'object' ? value.lastUsed : {}};
        return this.index;
      }
    } catch { /* no index yet, or one that cannot be read: start empty */ }
    return this.index = {version: 1, profiles: {}, lastUsed: {}};
  }
  private save(): void {
    const index = this.load(), tmp = `${this.deps.indexFile}.tmp`;
    try {
      mkdirSync(dirname(this.deps.indexFile), {recursive: true});
      writeFileSync(tmp, JSON.stringify(index), {mode: 0o600}); chmodSync(tmp, 0o600); renameSync(tmp, this.deps.indexFile);
    } catch { /* The index is a cache of what the stores hold; the next import writes it again. */ }
  }

  status(): ChromeSignInsStatus {
    const root = this.deps.root();
    if (!root) return {available: false, reason: 'Copying sign-ins from Chrome is only available on macOS for now.', profiles: []};
    const profiles = listChromeProfiles(root);
    if (!profiles.length) return {available: false, reason: 'No Chrome profiles were found on this computer.', profiles: []};
    const index = this.load();
    return {available: true, profiles: profiles.map(profile => {
      const done = index.profiles[profile.id];
      return {...profile, ...(done ? {imported: {at: done.at, sites: Object.keys(done.sites).length, cookies: done.cookies}} : {})};
    })};
  }

  /**
   * Copy one Chrome profile's sign-ins into its own store. Running it again refreshes the store from Chrome (newer values
   * replace older ones; nothing is removed). Throws a ChromeAccessError when the person does not allow the key to be read.
   */
  async importProfile(profileId: string): Promise<ChromeImportResult> {
    const root = this.deps.root();
    if (!root) throw new ChromeAccessError('Copying sign-ins from Chrome is only available on macOS for now.', 'unavailable');
    const profile = listChromeProfiles(root).find(item => item.id === profileId);
    const file = profile && cookieFile(join(root, profile.dir));
    if (!profile || !file) throw new ChromeAccessError('That Chrome profile is no longer on this computer.', 'missing');
    const key = chromeCookieKey(await this.deps.keychainPassword());
    const read = (this.deps.read ?? readChromeCookies)(file, key, this.now());
    const store = this.deps.cookieStore(`persist:muster-browser-${profile.id}`);
    const sites: Record<string, SiteRow> = {};
    let cookies = 0, skipped = read.skipped;
    for (const cookie of read.cookies) {
      try { await store.set(cookie); } catch { skipped++; continue; }
      cookies++;
      if (!looksSignedIn(cookie)) continue;
      const site = siteOf(cookie.domain ?? new URL(cookie.url).hostname), row = sites[site] ?? (sites[site] = {domain: cookie.domain !== undefined, count: 0});
      row.count++; row.domain ||= cookie.domain !== undefined;
    }
    this.load().profiles[profile.id] = {at: this.now(), cookies, sites};
    this.save();
    return {profileId: profile.id, cookies, sites: Object.keys(sites).length, skipped, undecryptable: read.undecryptable};
  }

  /** Forget what was copied from one profile (the store's own cookies are cleared by the browser's clear-data command). */
  forget(profileId: string): void {
    const index = this.load();
    delete index.profiles[profileId];
    for (const [site, id] of Object.entries(index.lastUsed)) if (id === profileId) delete index.lastUsed[site];
    this.save();
  }

  /** Every imported store that holds a sign-in for this page, best first. */
  candidates(pageUrl: string): string[] {
    let host: string;
    try { const url = new URL(pageUrl); if (url.protocol !== 'https:' && url.protocol !== 'http:') return []; host = siteOf(url.hostname); } catch { return []; }
    const index = this.load(), found: Array<{id: string; strength: number}> = [];
    for (const [id, profile] of Object.entries(index.profiles)) {
      let strength = 0;
      for (const [site, row] of Object.entries(profile.sites)) if (host === site || (row.domain && host.endsWith(`.${site}`))) strength += row.count * (host === site ? 2 : 1);
      if (strength) found.push({id, strength});
    }
    const last = index.lastUsed[host];
    return found.sort((a, b) => Number(b.id === last) - Number(a.id === last) || b.strength - a.strength || a.id.localeCompare(b.id)).map(item => item.id);
  }
  /** The store a page should open in, or undefined when no copied sign-in fits it. */
  siteProfile(pageUrl: string): string | undefined { return this.candidates(pageUrl)[0]; }
  /** Remember that this site was last used in this store, so it wins the next time two stores fit. */
  used(pageUrl: string, profileId: string): void {
    let host: string; try { host = siteOf(new URL(pageUrl).hostname); } catch { return; }
    const index = this.load();
    if (!index.profiles[profileId] || index.lastUsed[host] === profileId) return;
    index.lastUsed[host] = profileId; this.save();
  }
}
