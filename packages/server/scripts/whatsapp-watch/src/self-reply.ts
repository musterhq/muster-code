import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";

export const REPLY_PREFIX = "Muster · ";
export const SELF_TRIGGER = /^@muster(?=\s|$)/i;
export const REPLY_WINDOW_MS = 15 * 60 * 1000;
const EVENT_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const SPOOL_NAME = /^[0-9a-f]{64}\.json$/;
const REPLY_LIMIT = 4000;
const FILE_LIMIT = 16384;
const SEND_TIMEOUT_MS = 30000;

type Log = (line: string) => void;

export function hashId(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

function spool(sessionDir: string) {
  return { replies: join(sessionDir, "replies"), pending: join(sessionDir, "self-pending"), claimed: join(sessionDir, "self-claimed") };
}

export function ensureSpool(sessionDir: string): void {
  for (const dir of Object.values(spool(sessionDir))) mkdirSync(dir, { recursive: true, mode: 0o700 });
}

export function markPending(sessionDir: string, id: string): boolean {
  ensureSpool(sessionDir);
  const { pending, claimed } = spool(sessionDir);
  const name = hashId(id);
  if (existsSync(join(claimed, name))) return false;
  try {
    closeSync(openSync(join(pending, name), "wx", 0o600));
    return true;
  } catch (error: any) {
    if (error?.code === "EEXIST") return false;
    throw error;
  }
}

export function dropPending(sessionDir: string, id: string): void {
  rmSync(join(spool(sessionDir).pending, hashId(id)), { force: true });
}

function readReply(file: string): { id: string; text: string } | undefined {
  try {
    const info = lstatSync(file);
    if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > FILE_LIMIT) return undefined;
    const raw = JSON.parse(readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const keys = Object.keys(raw).sort();
    if (keys.length !== 2 || keys[0] !== "id" || keys[1] !== "text") return undefined;
    if (typeof raw.id !== "string" || !EVENT_ID.test(raw.id)) return undefined;
    if (typeof raw.text !== "string" || !raw.text.trim() || raw.text.length > REPLY_LIMIT) return undefined;
    return { id: raw.id, text: raw.text };
  } catch {
    return undefined;
  }
}

export interface SelfReplierOptions {
  readonly sessionDir: string;
  readonly log: Log;
  readonly send: (text: string) => Promise<unknown>;
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

export function createSelfReplier(options: SelfReplierOptions) {
  const { sessionDir, log, send } = options;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? SEND_TIMEOUT_MS;
  const { replies, pending, claimed } = spool(sessionDir);
  ensureSpool(sessionDir);
  let running: Promise<number> | undefined;

  function prune(): void {
    for (const name of readdirSync(pending)) {
      const file = join(pending, name);
      try {
        if (now() - statSync(file).mtimeMs > REPLY_WINDOW_MS) rmSync(file, { force: true });
      } catch {}
    }
  }

  async function sendOnce(text: string): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve().then(() => send(text)),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), timeoutMs); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function run(): Promise<number> {
    let sent = 0;
    let names: string[];
    try {
      names = readdirSync(replies).sort();
    } catch {
      return 0;
    }
    for (const name of names) {
      if (!SPOOL_NAME.test(name)) continue;
      const hash = name.slice(0, 64);
      const file = join(replies, name);
      const reply = readReply(file);
      rmSync(file, { force: true });
      if (!reply) { log("reply rejected reason=format"); continue; }
      if (hashId(reply.id) !== hash) { log("reply rejected reason=binding"); continue; }
      const marker = join(pending, hash);
      let age: number;
      try {
        age = now() - statSync(marker).mtimeMs;
      } catch {
        log("reply rejected reason=unbound");
        continue;
      }
      if (age > REPLY_WINDOW_MS) {
        rmSync(marker, { force: true });
        log("reply rejected reason=expired");
        continue;
      }
      try {
        renameSync(marker, join(claimed, hash));
      } catch {
        log("reply rejected reason=unbound");
        continue;
      }
      try {
        await sendOnce(REPLY_PREFIX + reply.text);
        log("reply submitted");
      } catch {
        log("reply failed; not retried");
      }
      sent += 1;
    }
    prune();
    return sent;
  }

  return {
    drain(): Promise<number> {
      running ??= run().finally(() => { running = undefined; });
      return running;
    },
  };
}

export const REPLY_METHOD = "/api/method/muster_enterprise.self_reply.reply";
const RESPONSE_LIMIT = 32768;
const RESPONSE_SKEW_MS = 60 * 1000;
const RESPONSE_MAX_AGE_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 90 * 1000;
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const SIGNATURE = /^v1=([0-9a-f]{64})$/;

type Fetch = (url: string, init: any) => Promise<Response>;

export interface ReplyClientOptions {
  readonly endpoint: string;
  readonly account: string;
  readonly key: string;
  readonly sessionDir: string;
  readonly log: Log;
  readonly fetch?: Fetch;
  readonly now?: () => number;
  readonly attempts?: number;
  readonly backoffMs?: number;
  readonly timeoutMs?: number;
}

function hmacHex(key: string, data: string): string {
  return createHmac("sha256", key).update(data).digest("hex");
}

function sameHex(expected: string, given: string): boolean {
  const left = Buffer.from(expected, "hex");
  const right = Buffer.from(given, "hex");
  return left.length === 32 && right.length === 32 && timingSafeEqual(left, right);
}

export function enqueueReply(sessionDir: string, id: string, text: string): boolean {
  const { replies, pending } = spool(sessionDir);
  const hash = hashId(id);
  if (!existsSync(join(pending, hash))) return false;
  const temp = join(replies, `.${hash}.${process.pid}.tmp`);
  const fd = openSync(temp, "wx", 0o600);
  try {
    writeSync(fd, JSON.stringify({ id, text }));
  } finally {
    closeSync(fd);
  }
  try {
    linkSync(temp, join(replies, `${hash}.json`));
    return true;
  } catch (error: any) {
    if (error?.code === "EEXIST") return false;
    throw error;
  } finally {
    rmSync(temp, { force: true });
  }
}

type Outcome = { readonly kind: "answer"; readonly text: string } | { readonly kind: "empty" } | { readonly kind: "retry"; readonly reason: string } | { readonly kind: "reject"; readonly reason: string };

export function createReplyClient(options: ReplyClientOptions) {
  const { account, key, sessionDir, log } = options;
  const send = options.fetch ?? (globalThis.fetch as Fetch);
  const now = options.now ?? Date.now;
  const attempts = Math.max(1, options.attempts ?? 3);
  const backoffMs = options.backoffMs ?? 2000;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const url = `${options.endpoint}${REPLY_METHOD}`;
  const requested = new Set<string>();

  function verify(id: string, sentAt: number, payload: unknown): Outcome {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { kind: "reject", reason: "format" };
    const message = (payload as any).message;
    if (!message || typeof message !== "object" || Array.isArray(message)) return { kind: "reject", reason: "format" };
    const keys = Object.keys(message).sort().join(",");
    if (keys !== "answer,ok,signature,timestamp" || message.ok !== true) return { kind: "reject", reason: "format" };
    const { answer, timestamp, signature } = message;
    if (!(answer === null || typeof answer === "string") || typeof timestamp !== "string" || !/^[0-9]{1,16}$/.test(timestamp)) return { kind: "reject", reason: "format" };
    const match = typeof signature === "string" ? SIGNATURE.exec(signature) : null;
    if (!match || !sameHex(hmacHex(key, `${timestamp}.${account}.${id}.${answer ?? ""}`), match[1])) return { kind: "reject", reason: "signature" };
    const stamp = Number(timestamp);
    const current = now();
    if (stamp < sentAt - RESPONSE_SKEW_MS || stamp > current + RESPONSE_SKEW_MS || current - stamp > RESPONSE_MAX_AGE_MS) return { kind: "reject", reason: "stale" };
    if (answer === null || !answer.trim()) return { kind: "empty" };
    if (answer.length > REPLY_LIMIT) return { kind: "reject", reason: "size" };
    return { kind: "answer", text: answer };
  }

  async function attempt(id: string): Promise<Outcome> {
    const body = JSON.stringify({ event_id: id });
    const sentAt = now();
    const timestamp = String(sentAt);
    const signature = hmacHex(key, `${timestamp}.${account}.${body}`);
    let response: Response;
    try {
      response = await send(url, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "Content-Type": "application/json", "X-Muster-Account": account, "X-Muster-Timestamp": timestamp, "X-Muster-Signature": `v1=${signature}` },
        body,
      });
    } catch {
      return { kind: "retry", reason: "network" };
    }
    if (response.redirected || response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) return { kind: "reject", reason: "redirect" };
    if (!response.ok) return RETRY_STATUS.has(response.status) ? { kind: "retry", reason: `status=${response.status}` } : { kind: "reject", reason: `status=${response.status}` };
    let raw: string;
    try {
      raw = await response.text();
    } catch {
      return { kind: "retry", reason: "network" };
    }
    if (Buffer.byteLength(raw) > RESPONSE_LIMIT) return { kind: "reject", reason: "size" };
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return { kind: "reject", reason: "format" };
    }
    return verify(id, sentAt, payload);
  }

  return async function requestReply(id: string): Promise<boolean> {
    if (!EVENT_ID.test(id) || requested.has(id)) {
      log("self reply rejected reason=duplicate");
      return false;
    }
    requested.add(id);
    for (let tries = 1; tries <= attempts; tries += 1) {
      const outcome = await attempt(id);
      if (outcome.kind === "retry") {
        log(`self reply retry reason=${outcome.reason} attempt=${tries}`);
        if (tries < attempts) await new Promise((resolve) => setTimeout(resolve, backoffMs * tries));
        continue;
      }
      if (outcome.kind === "reject") {
        log(`self reply rejected reason=${outcome.reason}`);
        dropPending(sessionDir, id);
        return false;
      }
      if (outcome.kind === "empty") {
        log("self reply empty");
        dropPending(sessionDir, id);
        return false;
      }
      try {
        if (enqueueReply(sessionDir, id, outcome.text)) {
          log("self reply queued");
          return true;
        }
        log("self reply rejected reason=duplicate");
      } catch {
        log("self reply rejected reason=spool");
      }
      return false;
    }
    log("self reply failed; gave up");
    dropPending(sessionDir, id);
    return false;
  };
}
