import {randomUUID} from 'node:crypto';
import {accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync} from 'node:fs';
import {delimiter, dirname, extname, isAbsolute, join} from 'node:path';
import type {Readable} from 'node:stream';
import type {Validation} from './types.ts';

/** Async capability check with a TTL. current() never blocks: it returns the last
 * result and starts a refresh when stale. A new key (env var changed) resets it.
 * A failed check (cold CLI start, brief network loss) is retried after 30s, not the full TTL. */
export class Validator<T> {
  private state: Validation<T> = {status: 'pending'};
  private key = '';
  private inflight?: Promise<Validation<T>>;
  constructor(private check: () => Promise<T>, private ttlMs = 10 * 60_000, private now: () => number = Date.now, private errorTtlMs = 30_000) {}
  /** True while a check is in flight. */
  get busy(): boolean { return this.inflight !== undefined; }
  /** `keepReady`: a new key keeps a ready answer visible while it is checked again, and the new result replaces it. For a key
   *  that changes when nothing relevant did (#1318: Claude Code rewrites the file its sign-in is stamped from many times per run). */
  current(key: string, options: {keepReady?: boolean} = {}): Validation<T> {
    if (key !== this.key) { this.key = key; if (!(options.keepReady && this.state.status === 'ok')) this.state = {status: 'pending'}; this.inflight = undefined; if (this.state.status === 'ok') void this.refresh(); }
    if (!this.inflight && (this.state.status === 'pending' || this.now() - (this.state.checkedAt ?? 0) > (this.state.status === 'error' ? Math.min(this.ttlMs, this.errorTtlMs) : this.ttlMs))) void this.refresh();
    return this.state;
  }
  refresh(): Promise<Validation<T>> {
    if (this.inflight) return this.inflight;
    const key = this.key;
    const run = this.check().then(value => ({status: 'ok' as const, value, checkedAt: this.now()}), (error: unknown) => ({status: 'error' as const, reason: error instanceof Error ? error.message : String(error), checkedAt: this.now()}))
      .then(state => { if (this.key === key && this.inflight === run) { this.state = state; this.inflight = undefined; } return state; });
    this.inflight = run;
    return run;
  }
  /** Resolves once no check is in flight (tests, and a caller that wants settled rows). */
  async settled(): Promise<Validation<T>> { while (this.inflight) await this.inflight; return this.state; }
}

/** Server-sent events from a fetch body. Each line is capped so a hostile endpoint cannot grow memory. */
export async function* sseEvents(body: ReadableStream<Uint8Array>, maxLine = 4 * 1024 * 1024): AsyncGenerator<{event?: string; data: string}> {
  const reader = body.getReader(), decoder = new TextDecoder();
  let buffer = '', event: string | undefined, data: string[] = [];
  try {
    for (;;) {
      const {done, value} = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, {stream: true});
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, ''); buffer = buffer.slice(newline + 1);
        if (!line) { if (data.length) yield {event, data: data.join('\n')}; event = undefined; data = []; continue; }
        if (line.startsWith(':')) continue;
        const colon = line.indexOf(':'), field = colon < 0 ? line : line.slice(0, colon), text = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'event') event = text; else if (field === 'data') data.push(text);
      }
      if (buffer.length > maxLine) throw new Error('The provider sent an oversized stream event.');
      if (done) { if (data.length) yield {event, data: data.join('\n')}; return; }
    }
  } finally { await reader.cancel().catch(() => {}); }
}

/** Milliseconds a non-2xx response asks the client to wait, or undefined when it names no usable wait.
 *  Reads `retry-after-ms` (sent by some OpenAI-compatible routers) and then `retry-after` as delta-seconds or an
 *  HTTP-date (RFC 9110 §10.2.3). A date already past means "now" (0). Negative, NaN, empty and free-text values
 *  are ignored; a too-large number becomes MAX_SAFE_INTEGER so callers' caps apply instead of a silent fallback. */
export function retryAfterMs(headers: Pick<Headers, 'get'>, now: number = Date.now()): number | undefined {
  const millis = headers.get('retry-after-ms')?.trim();
  if (millis && /^\d+(?:\.\d+)?$/.test(millis)) return Math.min(Math.ceil(Number(millis)), Number.MAX_SAFE_INTEGER);
  const value = headers.get('retry-after')?.trim();
  if (!value) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(value)) return Math.min(Math.ceil(Number(value) * 1000), Number.MAX_SAFE_INTEGER);
  // HTTP-date only: a weekday or month name and a time. Date.parse alone accepts "-5" or "1.5.2030" as dates.
  if (!/^[A-Za-z]{3,9},? .*\d{1,2}:\d{2}(?::\d{2})?/.test(value)) return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, Math.ceil(at - now)) : undefined;
}

/** A short, secret-free error line from a non-2xx response. */
export async function responseError(response: Response, label: string): Promise<string> {
  let text = '';
  try {
    const reader = response.body?.getReader(), decoder = new TextDecoder();
    if (reader) { try { while (text.length < 8192) { const {done, value} = await reader.read(); if (done) break; text += decoder.decode(value, {stream: true}); } } finally { await reader.cancel().catch(() => {}); } }
  } catch { text = ''; }
  let message = '';
  try { const parsed = JSON.parse(text) as {error?: {message?: unknown} | string; message?: unknown}; const raw = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? parsed.message; if (typeof raw === 'string') message = raw; } catch { message = ''; }
  message = message.replace(/[\x00-\x1f]+/g, ' ').replace(/\b(sk|key|token)[-_][A-Za-z0-9_-]{8,}/gi, '[redacted]').slice(0, 300);
  if (response.status === 429) return `Rate limited by ${label} (429)${message ? `: ${message}` : '.'}`;
  return `${label} returned HTTP ${response.status}${message ? `: ${message}` : '.'}`;
}

/** Bounded excerpts keep both the setup and the outcome, including a command's final test summary. */
export function headAndTail(text: string, max: number): string {
  if (text.length <= max) return text;
  const note = '\n[... middle omitted to save space ...]\n';
  let head = Math.floor((max - note.length) / 2), tail = text.length - (max - note.length - head);
  if (/[\uD800-\uDBFF]/.test(text[head - 1] ?? '')) head--;
  if (/[\uDC00-\uDFFF]/.test(text[tail] ?? '')) tail++;
  return text.slice(0, head) + note + text.slice(tail);
}

/** Stateless HTTP providers need the prior turns resent. Bounded per conversation; when a
 * directory is given each thread is also saved there (0600) so a restart can continue it. */
export type ChatMessage = {role: 'user' | 'assistant'; content: string};
export class ConversationMemory {
  private threads = new Map<string, ChatMessage[]>();
  constructor(private maxThreads = 64, private maxChars = 400_000, private dir: () => string | undefined = () => undefined) {}
  private file(threadId: string): string | undefined { const dir = this.dir(); return dir && /^[a-f0-9-]{36}$/.test(threadId) ? join(dir, `${threadId}.json`) : undefined; }
  /** The saved turns for `threadId`, or a fresh thread when it is unknown. */
  open(threadId?: string): {threadId: string; history: ChatMessage[]; resumed: boolean} {
    let known = threadId ? this.threads.get(threadId) : undefined;
    const file = threadId && !known ? this.file(threadId) : undefined;
    if (file) try {
      if (statSync(file).size <= 2 * this.maxChars + 65536) { const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown; if (Array.isArray(parsed)) known = parsed.filter((m): m is ChatMessage => !!m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string'); }
    } catch { known = undefined; }
    // A history saved by an older build can open with a reply or hold an empty reply; the APIs reject both on every turn.
    while (known && known.length > 0 && known[0]!.role !== 'user') known = known.slice(1);
    known = known?.map(m => m.role === 'assistant' && !m.content.trim() ? {...m, content: '(no reply)'} : m);
    return known ? {threadId: threadId!, history: [...known], resumed: true} : {threadId: randomUUID(), history: [], resumed: false};
  }
  /** Saves the thread, trimmed to the newest 80 messages / `maxChars`. Returns how many user turns the saved
   *  history still holds, so the caller can tell which earlier turns (and the context they carried) fell out. */
  commit(threadId: string, messages: ChatMessage[]): {retainedUserTurns: number; trimmed: boolean} {
    let kept = messages.slice(-80), size = kept.reduce((n, m) => n + m.content.length, 0);
    while (kept.length > 2 && size > this.maxChars) { size -= kept[0]!.content.length + kept[1]!.content.length; kept = kept.slice(2); }
    // A steer makes two user messages in a row, so a cut can land on a reply; a resent history must open with the user.
    while (kept.length > 1 && kept[0]!.role !== 'user') kept = kept.slice(1);
    this.threads.delete(threadId); this.threads.set(threadId, kept);
    while (this.threads.size > this.maxThreads) this.threads.delete(this.threads.keys().next().value!);
    const file = this.file(threadId);
    if (file) try { mkdirSync(dirname(file), {recursive: true, mode: 0o700}); const temp = `${file}.tmp`; writeFileSync(temp, JSON.stringify(kept), {mode: 0o600}); renameSync(temp, file); } catch { /* memory copy still serves this session */ }
    return {retainedUserTurns: kept.filter(message => message.role === 'user').length, trimmed: kept.length < messages.length};
  }
}

const IMAGE_TYPES: Record<string, string> = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp'};
/** Local attachment images as base64, capped at 8 images of 8 MiB each. */
export function loadImages(paths: string[] = []): {mediaType: string; data: string}[] {
  return paths.slice(0, 8).flatMap(path => {
    const mediaType = IMAGE_TYPES[extname(path).toLowerCase()];
    if (!mediaType || !isAbsolute(path)) return [];
    try { if ((statSync(path).size) > 8 * 1024 * 1024) return []; return [{mediaType, data: readFileSync(path).toString('base64')}]; } catch { return []; }
  });
}

/** Newline-delimited JSON from a child stream. Lines over `maxLine` are dropped, not buffered. */
export function jsonLines(stream: Readable, onValue: (value: Record<string, unknown>) => void, maxLine = 16 * 1024 * 1024): void {
  let buffer = '', skipping = false;
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buffer += chunk;
    let newline: number;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
      if (skipping) { skipping = false; continue; }
      if (!line.trim()) continue;
      try { const value = JSON.parse(line) as unknown; if (value && typeof value === 'object' && !Array.isArray(value)) onValue(value as Record<string, unknown>); } catch { /* non-JSON log line */ }
    }
    if (buffer.length > maxLine) { buffer = ''; skipping = true; }
  });
  stream.on('end', () => { const line = buffer; buffer = ''; if (!skipping && line.trim()) try { const value = JSON.parse(line) as unknown; if (value && typeof value === 'object' && !Array.isArray(value)) onValue(value as Record<string, unknown>); } catch { /* partial line */ } });
}

/** `<prefix>/bin` of a configured npm global prefix (`npm config set prefix`, exported as npm_config_prefix). */
function npmPrefixBin(env: NodeJS.ProcessEnv): string[] {
  const prefix = env.npm_config_prefix ?? env.NPM_CONFIG_PREFIX;
  return prefix && isAbsolute(prefix) ? [join(prefix, 'bin')] : [];
}

/** First executable named `name` in explicit candidates, then PATH (plus common user bin dirs Electron's PATH lacks). */
export function findBinary(name: string, env: NodeJS.ProcessEnv, home: string, candidates: string[] = []): string | undefined {
  const dirs = [...(env.PATH ?? '').split(delimiter).filter(Boolean), join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', join(home, '.npm-global/bin'), join(home, '.bun/bin'), join(home, '.local/share/mise/shims'), ...(process.platform === 'win32' ? [] : npmPrefixBin(env)), '/snap/bin', '/home/linuxbrew/.linuxbrew/bin', join(home, '.volta/bin'), join(home, '.local/share/pnpm')];
  const names = process.platform === 'win32' ? [`${name}.exe`, `${name}.cmd`, name] : [name];
  for (const file of [...candidates, ...dirs.flatMap(dir => names.map(entry => join(dir, entry)))]) {
    if (!isAbsolute(file)) continue;
    try {
      accessSync(file, constants.X_OK);
      if (!statSync(file).isFile() || brokenWrapper(file)) continue;
      // An npm shim (`codex.cmd`) cannot be spawned without a shell: run the package's JS entry instead.
      if (/\.cmd$/i.test(file)) { const entry = npmShimEntry(file); if (entry) return entry; continue; }
      return file;
    } catch { /* next */ }
  }
  return undefined;
}

/** The JS file an npm `.cmd` shim runs (`"%dp0%\node_modules\@openai\codex\bin\codex.js" %*`), if it exists. */
export function npmShimEntry(shim: string): string | undefined {
  try {
    const text = readFileSync(shim, 'utf8');
    const match = /"%(?:~?dp0|dp0)%\\?([^"]+?\.(?:c|m)?js)"/i.exec(text) ?? /%~?dp0%\\?(\S+?\.(?:c|m)?js)/i.exec(text);
    if (!match) return undefined;
    const entry = join(dirname(shim), match[1]!.replace(/\\/g, '/'));
    return existsSync(entry) ? entry : undefined;
  } catch { return undefined; }
}

/** The Codex route launcher in `<dir>/resources`: the shell wrapper on macOS/Linux, the Node script itself on Windows
 *  (which cannot exec a shell script; the core runs `.cjs` launchers through Node). */
export const CODEX_LAUNCHER = process.platform === 'win32' ? 'codex-profile.cjs' : 'codex-launch.sh';

/** How to start a located CLI: native binaries directly, a JS entry (a resolved npm shim) through Node. Inside
 *  Electron, Node is this executable with ELECTRON_RUN_AS_NODE, so no separate Node install is needed. */
export function cliSpawn(file: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): {command: string; args: string[]; env: NodeJS.ProcessEnv} {
  if (!/\.(?:c|m)?js$/i.test(file)) return {command: file, args: [...args], env};
  return {command: process.execPath, args: [file, ...args], env: process.versions.electron ? {...env, ELECTRON_RUN_AS_NODE: '1'} : env};
}

/** A small launcher script (`exec /path/to/real "$@"`) whose target is gone, e.g. a wrapper pointing into an app
 *  bundle that an update reorganised. Such a file is executable but fails every run, so it is skipped. */
export function brokenWrapper(file: string): boolean {
  try {
    if (statSync(file).size > 4096) return false;
    const head = readFileSync(file, 'utf8');
    if (!head.startsWith('#!')) return false;
    const target = /^\s*exec\s+(?:"([^"]+)"|'([^']+)'|(\/[^\s"';]+))/m.exec(head);
    const path = target?.[1] ?? target?.[2] ?? target?.[3];
    return !!path && isAbsolute(path) && !existsSync(path);
  } catch { return false; }
}

/** Desktop apps that ship their own CLI inside the bundle (the ChatGPT and Codex apps carry `codex` in
 *  Contents/Resources). A signed-in desktop app's CLI is reused as-is, so its sign-in is never asked for again. */
const APP_BUNDLES: Record<string, string[]> = { codex: ['ChatGPT.app', 'Codex.app'] };
export function appBundleBinaries(name: string, home: string, roots: string[] = ['/Applications', join(home, 'Applications')]): string[] {
  // ChatGPT.app moved its CLI to Resources/codex-cli/bin in September 2026; older builds kept it in Resources.
  return (APP_BUNDLES[name] ?? []).flatMap(app => roots.flatMap(root => [join(root, app, 'Contents', 'Resources', `${name}-cli`, 'bin', name), join(root, app, 'Contents', 'Resources', name), join(root, app, 'Contents', 'Resources', 'bin', name)]));
}
/** A CLI on PATH, in a standard install location, a version-manager shim, or inside a desktop app bundle. */
export function locateCli(name: string, env: NodeJS.ProcessEnv, home: string, preferred: string[] = []): string | undefined {
  return findBinary(name, env, home, preferred) ?? findBinary(name, {PATH: ''}, home, appBundleBinaries(name, home, env.MUSTER_APP_ROOTS ? env.MUSTER_APP_ROOTS.split(delimiter) : undefined));
}

export const text = (value: unknown): string => typeof value === 'string' ? value : '';

/** Codex-style `shell_environment_policy.set.<NAME>` overrides as run environment (git identity, lent secrets). Only plain upper-case names. */
export function envFromOverrides(overrides: Record<string, unknown> | undefined): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(overrides ?? {})) {
    const match = /^shell_environment_policy\.set\.([A-Z_][A-Z0-9_]{0,63})$/.exec(key);
    if (match && typeof value === 'string' && value.length <= 8192 && !value.includes('\0')) env[match[1]!] = value;
  }
  return env;
}

/** Codex-style `mcp_servers.<name>.command|args|env.<KEY>` overrides as MCP server specs (other keys are Codex-only). */
export function mcpServersFromOverrides(overrides: Record<string, unknown> | undefined): Record<string, {command: string; args?: string[]; env?: Record<string, string>}> {
  const servers: Record<string, {command: string; args?: string[]; env?: Record<string, string>}> = {};
  for (const [key, value] of Object.entries(overrides ?? {})) {
    const match = /^(?:secret\.)?mcp_servers\.([A-Za-z0-9_-]{1,64})\.(command|args|env\.([A-Za-z_][A-Za-z0-9_]{0,63}))$/.exec(key);
    if (!match) continue;
    const server = servers[match[1]!] ??= {command: ''};
    if (match[2] === 'command' && typeof value === 'string') server.command = value;
    else if (match[2] === 'args' && Array.isArray(value) && value.every(item => typeof item === 'string')) server.args = value as string[];
    else if (match[3] && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) (server.env ??= {})[match[3]] = String(value);
  }
  for (const [name, server] of Object.entries(servers)) if (!server.command) delete servers[name];
  return servers;
}

