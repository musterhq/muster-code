/** Hash-chained server audit log: auth events, access changes, connector changes and turn attribution. Same scheme as the turn Ledger. */
import { createHash, createHmac, hkdfSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Paths } from './config.ts';
import type { AuditInput, AuditRecord, ServerStore } from './store/types.ts';

export const GENESIS = '0'.repeat(64);
export const canonical = (value: unknown): string => JSON.stringify(value, (_k, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, (v as Record<string, unknown>)[k]])) : v);
/** Entries written with the server's chain key carry this prefix; older entries are a plain 64-character SHA-256. */
export const KEYED_PREFIX = 'hmac1:';
/** A key for one purpose, derived from the server secret, so the key that encrypts connector secrets is never the key that signs a chain. */
export const deriveChainKey = (secret: Buffer, purpose = 'muster-audit-chain-v1'): Buffer => Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), purpose, 32));
/** A one-way fingerprint of the server secret, stored in a backup's manifest so a restore under a different key can be refused with a clear message. It reveals nothing usable: it is a SHA-256 of a key derived for this one purpose. */
export const keyFingerprint = (secret: Buffer): string => createHash('sha256').update(deriveChainKey(secret, 'muster-backup-key-fingerprint-v1')).digest('hex').slice(0, 32);
/** One link of a chain: plain SHA-256 without a key (the old format), HMAC-SHA-256 with one. Anyone who can edit the database can recompute the first; only the server can compute the second. */
export const chainDigest = (key: Buffer | null | undefined, prev: string, text: string): string => key
  ? KEYED_PREFIX + createHmac('sha256', key).update(prev).update('\n').update(text).digest('hex')
  : createHash('sha256').update(prev).update('\n').update(text).digest('hex');
export const auditHash = (prev: string, body: Omit<AuditRecord, 'seq' | 'prevHash' | 'hash'>, key?: Buffer | null) => chainDigest(key, prev, canonical(body));
const SECRETISH = /(password|secret|token|cookie|authorization|apikey|api_key)/i;

/** Strips anything that looks like a credential before it is written (defence in depth; callers never pass secrets). */
export function scrub(detail: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(detail)) out[k] = SECRETISH.test(k) ? '[redacted]' : v && typeof v === 'object' && !Array.isArray(v) ? scrub(v as Record<string, unknown>) : v;
  return out;
}

/**
 * Where the server remembers, outside the database, the first entry that is keyed. A person who can edit the database but not the server's
 * own files could otherwise rewrite the whole table as a plain chain, which is exactly what the chain was before keys existed.
 */
export interface ChainAnchor { get(): number | null; set(seq: number): void }
/** The anchor as a small file next to the secret key (mode 0600). */
export function fileAnchor(file: string): ChainAnchor {
  return {
    get() { if (!existsSync(file)) return null; const n = Number(readFileSync(file, 'utf8').trim()); return Number.isInteger(n) && n >= 1 ? n : null; },
    set(seq) { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); writeFileSync(file, `${seq}\n`, { mode: 0o600 }); try { chmodSync(file, 0o600); } catch { /* no modes */ } },
  };
}

export class AuditLog {
  private chain: Promise<unknown> = Promise.resolve();
  /** `key` signs new entries (see deriveChainKey); without it the log is written and checked in the old plain format. */
  constructor(private readonly store: ServerStore, private readonly key: Buffer | null = null, private readonly anchor: ChainAnchor | null = null) {}
  /** Appends are serialized so concurrent requests cannot fork the chain. */
  append(input: AuditInput): Promise<AuditRecord> {
    const next = this.chain.then(async () => {
      if (this.key) await this.keyTheChain();
      const body = { at: input.at ?? new Date().toISOString(), actor: input.actor, action: input.action, target: input.target ?? null, detail: scrub(input.detail) };
      const prevHash = await this.store.auditHead();
      return this.store.appendAudit({ ...body, prevHash, hash: auditHash(prevHash, body, this.key) });
    });
    this.chain = next.catch(() => undefined);
    return next;
  }
  /**
   * Migration: the first time a keyed log writes, it remembers where the keyed part starts. An existing plain chain is continued, not rewritten:
   * one entry (`audit.chain.keyed`) records the upgrade, and everything from it on is keyed. A new server is keyed from its first entry.
   */
  private async keyTheChain(): Promise<void> {
    if (this.anchor?.get() != null) return;
    const head = (await this.store.listAudit(1))[0];
    if (!head) { this.anchor?.set(1); return; }
    if (head.hash.startsWith(KEYED_PREFIX)) { this.anchor?.set(head.seq); return; }
    this.anchor?.set(head.seq + 1);
    const body = { at: new Date().toISOString(), actor: 'system:audit', action: 'audit.chain.keyed', target: null, detail: { note: 'Entries from here on are signed with the server key; earlier entries are plain hashes.', earlierEntries: head.seq } };
    await this.store.appendAudit({ ...body, prevHash: head.hash, hash: auditHash(head.hash, body, this.key) });
  }
  /**
   * Walks the chain. A keyed entry needs the key; a plain entry is accepted only before the first keyed one and before the remembered start of the
   * keyed part. Returns `reason` when it is not ok.
   */
  async verify(): Promise<{ ok: boolean; entries: number; head: string; brokenAt: number | null; keyed: number; legacy: number; reason?: string }> {
    let prev = GENESIS, count = 0, keyed = 0, legacy = 0;
    const from = this.anchor?.get() ?? null;
    for (const row of await this.store.iterateAudit()) {
      count++;
      const body = { at: row.at, actor: row.actor, action: row.action, target: row.target, detail: row.detail };
      const isKeyed = row.hash.startsWith(KEYED_PREFIX);
      const broken = (reason: string) => ({ ok: false, entries: count, head: prev, brokenAt: row.seq, keyed, legacy, reason });
      if (row.prevHash !== prev) return broken('The entry does not follow the one before it.');
      if (isKeyed) {
        if (!this.key) return broken('The chain is signed with the server key and no key was given, so it cannot be checked.');
        if (auditHash(prev, body, this.key) !== row.hash) return broken('The entry does not match its signature.');
        keyed++;
      } else {
        if (keyed) return broken('A plain entry follows signed ones.');
        if (from !== null && row.seq >= from) return broken('This entry should be signed with the server key.');
        if (auditHash(prev, body) !== row.hash) return broken('The entry does not match its hash.');
        legacy++;
      }
      prev = row.hash;
    }
    return { ok: true, entries: count, head: prev, brokenAt: null, keyed, legacy };
  }
}

/** The server's audit log: signed with a key derived from the server secret, with the start of the keyed part remembered next to the key. */
export const openAuditLog = (store: ServerStore, p: Pick<Paths, 'auditAnchor'>, secret: Buffer): AuditLog => new AuditLog(store, deriveChainKey(secret), fileAnchor(p.auditAnchor));
