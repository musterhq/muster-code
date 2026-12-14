/**
 * #911 step 2: read the sign-ins a person already has in one of their Chrome profiles, so the in-app browser can start
 * signed in. This file only decodes Chrome's cookie store: it never opens a window, never logs a value and never sends
 * one anywhere. What it returns goes straight to `session.cookies.set` for one profile's own store (see chrome-signins.ts).
 *
 * macOS Chrome keeps each cookie's value encrypted with a key that lives in the login Keychain ("Chrome Safe Storage").
 * The key is derived once from that password; the caller asks the person's permission before reading it.
 */
import {copyFileSync, existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDecipheriv, createHash, pbkdf2Sync} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

/** One cookie, ready for Electron's `session.cookies.set`. `domain` is absent for a host-only cookie. */
export interface ImportableCookie {
  url: string; name: string; value: string; path: string;
  domain?: string; secure: boolean; httpOnly: boolean; expirationDate?: number;
  sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict';
}
export interface CookieRead {
  cookies: ImportableCookie[];
  /** Rows that could not be turned into a cookie: expired, malformed, or encrypted with a key this one does not open. */
  skipped: number;
  /** How many of the skipped rows were values that did not decrypt (device-bound or app-bound encryption). */
  undecryptable: number;
}

/** Chrome's key: PBKDF2-HMAC-SHA1 of the Keychain password, the fixed salt "saltysalt", 1003 rounds, 16 bytes. */
export function chromeCookieKey(keychainPassword: string): Buffer {
  return pbkdf2Sync(keychainPassword, 'saltysalt', 1003, 16, 'sha1');
}

/**
 * The cookie's value, or undefined when it cannot be read. `v10` values are AES-128-CBC with a fixed IV of 16 spaces. From
 * database version 24 the plaintext starts with the SHA-256 of the cookie's host, which is checked and removed so a value
 * copied onto another host's row is refused.
 */
export function decryptCookieValue(encrypted: Uint8Array, key: Buffer, hostKey: string, dbVersion: number): string | undefined {
  const blob = Buffer.from(encrypted);
  if (blob.length < 3 + 16 || blob.subarray(0, 3).toString('latin1') !== 'v10') return undefined;
  let plain: Buffer;
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
    plain = Buffer.concat([decipher.update(blob.subarray(3)), decipher.final()]);
  } catch { return undefined; }
  if (dbVersion >= 24) {
    if (plain.length < 32 || !plain.subarray(0, 32).equals(createHash('sha256').update(hostKey).digest())) return undefined;
    plain = plain.subarray(32);
  }
  return plain.toString('utf8');
}

const SAME_SITE: Record<number, ImportableCookie['sameSite']> = {[-1]: 'unspecified', 0: 'no_restriction', 1: 'lax', 2: 'strict'};
const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;

interface Row {
  host_key: string; name: string; value: string; encrypted_value: Uint8Array | null; path: string;
  /** Expiry in Unix seconds, computed by the database: Chrome's own microsecond count is past what a JS number holds exactly. */
  expires_s: number;
  is_secure: number; is_httponly: number; samesite: number; has_expires: number;
}

/**
 * Turn one row into a cookie that will only ever be sent to the host it was set for: the url carries the row's own host and
 * a `domain` is given only when Chrome stored a domain cookie (a leading dot). Returns undefined for anything else.
 */
export function importableCookie(row: Row, value: string, nowSeconds: number): ImportableCookie | undefined {
  const hostKey = String(row.host_key ?? ''), domainCookie = hostKey.startsWith('.'), host = (domainCookie ? hostKey.slice(1) : hostKey).toLowerCase();
  if (!HOST.test(host) || typeof row.name !== 'string' || !row.name || /[\s;=\u0000-\u001f]/.test(row.name)) return undefined;
  if (/[;\u0000-\u001f]/.test(value)) return undefined;
  const path = typeof row.path === 'string' && row.path.startsWith('/') && !/[;\u0000-\u001f]/.test(row.path) ? row.path : '/';
  const secure = row.is_secure === 1, persistent = row.has_expires === 1;
  const expires = persistent ? Number(row.expires_s) : undefined;
  if (expires !== undefined && (!Number.isFinite(expires) || expires <= nowSeconds)) return undefined;
  const sameSite = SAME_SITE[row.samesite] ?? 'unspecified';
  // A cookie that asks for SameSite=None without Secure is refused by Chromium; skip it rather than weaken it.
  if (sameSite === 'no_restriction' && !secure) return undefined;
  if ((row.name.startsWith('__Secure-') || row.name.startsWith('__Host-')) && !secure) return undefined;
  if (row.name.startsWith('__Host-') && (domainCookie || path !== '/')) return undefined;
  return {
    url: `${secure ? 'https' : 'http'}://${host}${path}`, name: row.name, value, path,
    ...(domainCookie ? {domain: hostKey.toLowerCase()} : {}),
    secure, httpOnly: row.is_httponly === 1, ...(expires !== undefined ? {expirationDate: expires} : {}), sameSite,
  };
}

/** Where a profile's cookie file lives: `Network/Cookies` in current Chrome, `Cookies` in older versions. */
export function cookieFile(profileDir: string): string | undefined {
  for (const candidate of [join(profileDir, 'Network', 'Cookies'), join(profileDir, 'Cookies')]) if (existsSync(candidate)) return candidate;
  return undefined;
}

/**
 * Read every unexpired cookie of one Chrome profile. Chrome keeps its cookie file open, so a private copy (with its
 * write-ahead log) is read and removed again. Nothing is changed in Chrome's own files.
 */
export function readChromeCookies(file: string, key: Buffer, now: number = Date.now()): CookieRead {
  const dir = mkdtempSync(join(tmpdir(), 'muster-chrome-cookies-'));
  try {
    const copy = join(dir, 'Cookies');
    copyFileSync(file, copy);
    for (const suffix of ['-wal', '-journal']) if (existsSync(file + suffix)) copyFileSync(file + suffix, copy + suffix);
    const db = new DatabaseSync(copy);
    try {
      const versionRow = db.prepare("SELECT value FROM meta WHERE key = 'version'").get() as {value?: string} | undefined;
      const dbVersion = Number(versionRow?.value ?? 0) || 0;
      const rows = db.prepare('SELECT host_key, name, value, encrypted_value, path, (expires_utc / 1000000) - 11644473600 AS expires_s, is_secure, is_httponly, samesite, has_expires FROM cookies').all() as unknown as Row[];
      const out: CookieRead = {cookies: [], skipped: 0, undecryptable: 0};
      for (const row of rows) {
        let value: string | undefined;
        if (row.encrypted_value && row.encrypted_value.length) {
          value = decryptCookieValue(row.encrypted_value, key, String(row.host_key), dbVersion);
          if (value === undefined) { out.skipped++; out.undecryptable++; continue; }
        } else value = typeof row.value === 'string' ? row.value : undefined;
        const cookie = value === undefined ? undefined : importableCookie(row, value, now / 1000);
        if (cookie) out.cookies.push(cookie); else out.skipped++;
      }
      return out;
    } finally { db.close(); }
  } finally { rmSync(dir, {recursive: true, force: true}); }
}
