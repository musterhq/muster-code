/** Data directory layout and the non-secret server.json. Secrets never go in server.json. */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export const DEFAULT_PORT = 7470;
export const DEFAULT_HOST = '127.0.0.1';
export interface ServerConfig {
  version: 1;
  database?: 'sqlite' | 'postgres';
  host: string; port: number;
  /** Hostnames the server answers to besides loopback (DNS-rebinding and Host-header protection). Required to bind beyond loopback. */
  allowedHosts: string[];
  tlsCert: string | null; tlsKey: string | null;
  /** The URL people use (for invite links) when it differs from host:port, e.g. behind Caddy or nginx. */
  publicUrl: string | null;
  /** Trust X-Forwarded-Proto/For from a reverse proxy on loopback. */
  trustProxy: boolean;
  /** With `trustProxy`: how many proxies sit in front, counting from the server. The client is the address that many entries from the right of X-Forwarded-For (1 = the one our own proxy added). */
  trustedProxyHops: number;
  /** What people call this server's organisation (set at init, editable by the owner). Apps show it instead of the address. */
  orgName: string | null;
  createdAt: string;
}
export const cleanOrgName = (value: unknown): string | null => { if (typeof value !== 'string') return null; const t = value.replace(/\s+/g, ' ').trim().slice(0, 80); return t || null; };
export const cleanHops = (value: unknown): number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value : 1;
export const defaultConfig = (): ServerConfig => ({ version: 1, host: DEFAULT_HOST, port: DEFAULT_PORT, allowedHosts: [], tlsCert: null, tlsKey: null, publicUrl: null, trustProxy: false, trustedProxyHops: 1, orgName: null, createdAt: new Date().toISOString() });

export interface Paths { dir: string; config: string; db: string; key: string; auditAnchor: string; receiptAnchor: string; runtime: string; pid: string; log: string }
export function resolveDataDir(flag?: string, env: NodeJS.ProcessEnv = process.env): string {
  const raw = flag || env.MUSTER_SERVER_DATA_DIR || join(homedir(), '.muster-server');
  return isAbsolute(raw) ? raw : resolve(raw);
}
export function paths(dir: string): Paths {
  return { dir, config: join(dir, 'server.json'), db: join(dir, 'server.sqlite'), key: join(dir, 'keys', 'secret.key'), auditAnchor: join(dir, 'keys', 'audit-chain.keyed-from'), receiptAnchor: join(dir, 'keys', 'receipt-chain.keyed-from'), runtime: join(dir, 'runtime'),
    pid: join(dir, 'server.pid'), log: join(dir, 'logs', 'server.log') };
}
export function readConfig(p: Paths): ServerConfig | null {
  if (!existsSync(p.config)) return null;
  const raw = JSON.parse(readFileSync(p.config, 'utf8')) as Partial<ServerConfig>;
  return { ...defaultConfig(), ...raw, trustedProxyHops: cleanHops(raw.trustedProxyHops), orgName: cleanOrgName(raw.orgName), allowedHosts: Array.isArray(raw.allowedHosts) ? raw.allowedHosts.map(String) : [] };
}
export function writeConfig(p: Paths, config: ServerConfig): void {
  mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  const tmp = `${p.config}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, p.config);
  try { chmodSync(p.config, 0o600); } catch { /* no modes */ }
}

export const isLoopback = (host: string) => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host) || /^127\./.test(host);

/**
 * The address a request really came from, for the abuse guards, sessions and audit. X-Forwarded-For is a list that every proxy appends the
 * address it saw to, so the left of it is whatever the caller chose to send; only the entries our own proxies added can be believed. It is
 * used only when `trustProxy` is set explicitly AND the TCP peer is loopback (the proxy on this machine). The client is then the entry
 * `trustedProxyHops` from the right (1 = the address our nearest proxy saw). A header that is missing, too short or not an IP address is
 * ignored and the peer itself is used, so a spoofed value can only ever be replaced by something no more trusted than the peer.
 */
export function clientAddress(peer: string | undefined, forwardedFor: string | string[] | undefined, config: Pick<ServerConfig, 'trustProxy' | 'trustedProxyHops'>): string {
  const remote = (peer ?? '').replace(/^::ffff:/, '');
  if (!config.trustProxy || !isLoopback(remote)) return remote;
  const entries = String(Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor ?? '').split(',').map(x => x.trim()).filter(Boolean);
  const hops = cleanHops(config.trustedProxyHops), candidate = entries[entries.length - hops]?.replace(/^\[(.*)\]$/, '$1').replace(/^::ffff:/, '');
  return candidate && isIP(candidate) ? candidate : remote;
}

/** Rules for binding. Returns warnings; throws on unsafe configurations. */
export function validateBind(config: Pick<ServerConfig, 'host' | 'port' | 'allowedHosts' | 'tlsCert' | 'tlsKey' | 'trustProxy'>): string[] {
  const warnings: string[] = [];
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error(`Invalid port ${config.port}.`);
  if (Boolean(config.tlsCert) !== Boolean(config.tlsKey)) throw new Error('Pass both --tls-cert and --tls-key, or neither.');
  for (const file of [config.tlsCert, config.tlsKey]) if (file && !existsSync(file)) throw new Error(`TLS file not found: ${file}`);
  for (const host of config.allowedHosts) if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host) && !/^\[[0-9a-f:]+\]$/i.test(host)) throw new Error(`Invalid --allowed-host "${host}". Use a hostname such as muster.example.com.`);
  if (!isLoopback(config.host)) {
    if (!config.allowedHosts.length) throw new Error(`Binding to ${config.host} exposes the server beyond this machine. Add --allowed-host <hostname> for every name people use to reach it.`);
    if (!config.tlsCert) warnings.push(`Serving on ${config.host} without TLS: passwords and session cookies cross the network in clear text. Pass --tls-cert/--tls-key, or keep the default 127.0.0.1 bind behind a TLS reverse proxy (Caddy or nginx; see docs/server.md).`);
  }
  return warnings;
}

/** Host header check: loopback names always; otherwise only the allow-list. Blocks DNS rebinding against a loopback bind. */
export function hostAllowed(hostHeader: string | undefined, config: Pick<ServerConfig, 'allowedHosts'>): boolean {
  if (!hostHeader) return false;
  const name = hostHeader.toLowerCase().replace(/:\d+$/, '');
  if (isLoopback(name)) return true;
  return config.allowedHosts.some(h => h.toLowerCase().replace(/:\d+$/, '') === name);
}

/** Persist only the engine, never the connection string. Missing configuration must not create a second store. */
export function databaseLocation(p: Paths, config: ServerConfig, env = process.env): string {
  const url = env.MUSTER_SERVER_DATABASE_URL;
  if (url !== undefined && !/^postgres(ql)?:\/\//i.test(url)) throw new Error('MUSTER_SERVER_DATABASE_URL must be a PostgreSQL URL.');
  if (config.database === 'postgres' && !url) throw new Error('Set MUSTER_SERVER_DATABASE_URL for this PostgreSQL server.');
  if (url && (config.database === 'sqlite' || (!config.database && existsSync(p.db)))) throw new Error('This data directory uses SQLite. Restore into a separate PostgreSQL installation.');
  return url ?? p.db;
}
