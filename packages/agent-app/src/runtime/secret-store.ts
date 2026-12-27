/**
 * API keys entered in Muster. Values are encrypted with Electron safeStorage (Keychain on macOS, the Secret Service keyring on Linux)
 * and written to dataDir/secrets.json as ciphertext only. Without OS encryption nothing is stored:
 * a plaintext fallback would silently downgrade the guarantee. Values never leave the runtime.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { electronSecretBox, type SecretBox } from './memory-context.ts';
import type { ProviderSecretStatus } from '../shared/domains/providers-protocol.ts';

interface Entry { cipher: string; updatedAt: string }
interface File { version: 1; secrets: Record<string, Entry> }
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const live: SecretStore[] = [];
let generation = 0;
/** The runtime's open store, so connection routing can resolve keys without another handle. */
export const activeSecretStore = (): SecretStore | undefined => live.at(-1);
/** Every open store, for the redactor that masks stored values wherever a chat is saved (#154). */
export const openSecretStores = (): readonly SecretStore[] => live;
/** Bumped whenever a store opens, closes or changes a value, so cached value lists know to refresh. */
export const secretStoreGeneration = (): number => generation;

export function validSecret(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Enter an API key.');
  const key = value.trim();
  if (!key) throw new Error('Enter an API key.');
  if (key.length > 4096 || /[\s\x00-\x1f\x7f]/.test(key)) throw new Error('That does not look like an API key. Paste the key without spaces or line breaks.');
  return key;
}

export class SecretStore {
  private readonly path: string;
  private file?: File;
  private readonly plain = new Map<string, string>();
  constructor(dataDir: string, private readonly box: () => SecretBox | undefined = electronSecretBox) {
    this.path = join(dataDir, 'secrets.json');
    live.push(this); generation++;
  }
  private read(): File {
    if (this.file) return this.file;
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<File>;
      const secrets: Record<string, Entry> = {};
      for (const [id, entry] of Object.entries(raw?.secrets ?? {})) if (ID.test(id) && typeof entry?.cipher === 'string' && typeof entry.updatedAt === 'string') secrets[id] = {cipher: entry.cipher, updatedAt: entry.updatedAt};
      this.file = {version: 1, secrets};
    } catch { this.file = {version: 1, secrets: {}}; }
    return this.file;
  }
  private write(file: File): void {
    mkdirSync(join(this.path, '..'), {recursive: true});
    const temp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(file, null, 2), {mode: 0o600});
    renameSync(temp, this.path);
    try { chmodSync(this.path, 0o600); } catch { /* filesystems without modes */ }
    this.file = file;
  }
  secureStorage(): boolean { return Boolean(this.box()); }
  status(id: string): ProviderSecretStatus {
    const entry = ID.test(id) ? this.read().secrets[id] : undefined;
    // A key saved earlier under Linux's hard-coded-key backend cannot be decrypted now (that backend is refused), so it reads
    // as "not set" and the UI asks for it again rather than showing a key that would not work.
    const secure = this.secureStorage(), usable = Boolean(entry) && secure;
    return {stored: usable, updatedAt: usable ? entry!.updatedAt : null, secureStorage: secure};
  }
  set(id: string, value: unknown): ProviderSecretStatus {
    if (!ID.test(id)) throw new Error('Invalid connection.');
    return this.save(id, validSecret(value));
  }
  /** A grant rotates as one encrypted record. Do not relax the separate API-key validator. */
  setOAuthGrant(id: string, value: string): void {
    if (!id.startsWith('mcp-oauth-') || !ID.test(id) || value.length > 128 * 1024) throw new Error('Invalid OAuth grant.');
    this.save(id, value);
  }
  private save(id: string, key: string) {
    const box = this.box();
    if (!box) throw new Error('Secure storage is unavailable on this computer, so the key was not saved. On Linux, install and unlock a keyring (gnome-keyring, KWallet or KeePassXC), or use an environment variable instead.');
    const current = this.read();
    this.write({version: 1, secrets: {...current.secrets, [id]: {cipher: box.encryptString(key).toString('base64'), updatedAt: new Date().toISOString()}}});
    this.plain.set(id, key); generation++;
    return this.status(id);
  }
  clear(id: string): ProviderSecretStatus {
    const current = this.read();
    this.plain.delete(id); generation++;
    if (current.secrets[id]) { const {[id]: _gone, ...rest} = current.secrets; this.write({version: 1, secrets: rest}); }
    return this.status(id);
  }
  /** Decrypted once per session and cached, so a run does not prompt the Keychain again. */
  get(id: string): string | undefined {
    const cached = this.plain.get(id);
    if (cached !== undefined) return cached;
    const entry = ID.test(id) ? this.read().secrets[id] : undefined, box = entry && this.box();
    if (!entry || !box) return undefined;
    try { const value = box.decryptString(Buffer.from(entry.cipher, 'base64')); this.plain.set(id, value); return value; } catch { return undefined; }
  }
  /** Every stored name with its value (decrypted once, then cached); names whose value cannot be read are left out. */
  entries(): [string, string][] {
    return Object.keys(this.read().secrets).flatMap((id): [string, string][] => {
      const value = this.get(id);
      if (value === undefined) return [];
      if (!id.startsWith('mcp-oauth-')) return [[id, value]];
      try {
        const { access, refresh, secret } = JSON.parse(value);
        return [access, refresh, secret].filter(v => typeof v === 'string').map(v => [id, v]);
      } catch { return [[id, value]]; }
    });
  }
  close(): void { const at = live.indexOf(this); if (at >= 0) live.splice(at, 1); this.plain.clear(); generation++; }
}
