import { createHmac } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, statSync, unlinkSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createReplyClient, createSelfReplier, dropPending, ensureSpool, markPending, REPLY_PREFIX, SELF_TRIGGER } from "./self-reply.ts";

export const PUSH_METHOD = "/api/method/muster_enterprise.whatsapp_events.push";
const TEXT_LIMIT = 4000;
const BODY_LIMIT = 16384;
const EVENT_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const JID = /^[0-9A-Za-z.:_-]{1,64}@(s\.whatsapp\.net|g\.us|lid)$/;
const SCOPE = /^[a-z0-9_-]{1,64}$/;
const ACCOUNT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KEYS = new Set(["enabled", "endpoint", "account", "secretFile", "sessionDir", "scopes", "participants", "selfChat", "selfReply", "selfAutoReply", "replySecretFile"]);
export const SELF_SCOPE = "self";
const REPLY_POLL_MS = 2000;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface WatchConfig {
  readonly endpoint: string;
  readonly account: string;
  readonly sessionDir: string;
  readonly scopes: ReadonlyMap<string, string>;
  readonly participants: ReadonlySet<string>;
  readonly secret: string;
  readonly selfChat: string | undefined;
  readonly selfReply: boolean;
  readonly selfAutoReply: boolean;
  readonly replySecret: string | undefined;
}

export interface SelfIdentity {
  readonly pn: string;
  readonly lid: string | undefined;
}

export function normalizeJid(jid: unknown): string | undefined {
  if (typeof jid !== "string") return undefined;
  const at = jid.indexOf("@");
  if (at <= 0) return undefined;
  const user = jid.slice(0, at).split(":")[0];
  const normalized = `${user}${jid.slice(at)}`;
  return JID.test(normalized) ? normalized : undefined;
}

type Log = (line: string) => void;
type Fetch = (url: string, init: any) => Promise<Response>;

function refuse(reason: string): never {
  throw new Error(`config refused: ${reason}`);
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function privateMode(path: string): boolean {
  return (statSync(path).mode & 0o077) === 0;
}

export function loadConfig(path: string, options: { readonly home?: string } = {}): WatchConfig {
  if (!path || !isAbsolute(path)) refuse("WHATSAPP_WATCH_CONFIG must be an absolute path");
  let raw: any;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    refuse("config file unreadable or not JSON");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) refuse("config must be an object");
  for (const key of Object.keys(raw)) if (!KEYS.has(key)) refuse(`unknown key ${JSON.stringify(key).slice(0, 40)}`);
  if (raw.enabled !== true) refuse("enabled must be true (opt-in)");
  let url: URL;
  try {
    url = new URL(String(raw.endpoint));
  } catch {
    refuse("endpoint invalid");
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) refuse("endpoint must be a bare origin");
  if (!(url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname)))) refuse("endpoint must be https (http only on loopback)");
  if (typeof raw.account !== "string" || !ACCOUNT.test(raw.account)) refuse("account invalid");
  const scopes = new Map<string, string>();
  const chats = new Set<string>();
  if (!raw.scopes || typeof raw.scopes !== "object" || Array.isArray(raw.scopes)) refuse("scopes must be an object");
  for (const [scope, chat] of Object.entries(raw.scopes)) {
    if (!SCOPE.test(scope) || typeof chat !== "string" || !JID.test(chat) || chats.has(chat)) refuse("scope entry invalid");
    scopes.set(scope, chat);
    chats.add(chat);
  }
  if (scopes.size === 0) refuse("at least one scope required");
  if (raw.selfChat !== undefined && typeof raw.selfChat !== "boolean") refuse("selfChat must be a boolean");
  if (raw.selfReply !== undefined && typeof raw.selfReply !== "boolean") refuse("selfReply must be a boolean");
  const selfChat = raw.selfChat === true ? scopes.get(SELF_SCOPE) : undefined;
  if (raw.selfChat === true && (!selfChat || !/^[0-9]{5,20}@s\.whatsapp\.net$/.test(selfChat))) refuse("selfChat requires scopes.self set to your own number jid");
  if (raw.selfChat !== true && scopes.has(SELF_SCOPE)) refuse("scopes.self is reserved for selfChat");
  if (raw.selfReply === true && raw.selfChat !== true) refuse("selfReply requires selfChat");
  if (raw.selfAutoReply !== undefined && typeof raw.selfAutoReply !== "boolean") refuse("selfAutoReply must be a boolean");
  if (raw.selfAutoReply === true && raw.selfReply !== true) refuse("selfAutoReply requires selfReply");
  if (raw.replySecretFile !== undefined && raw.selfAutoReply !== true) refuse("replySecretFile requires selfAutoReply");
  if (!Array.isArray(raw.participants) || raw.participants.length === 0) refuse("participants must be a non-empty list");
  const participants = new Set<string>();
  for (const jid of raw.participants) {
    if (typeof jid !== "string" || !JID.test(jid) || jid.endsWith("@g.us")) refuse("participant invalid");
    participants.add(jid);
  }
  if (typeof raw.secretFile !== "string" || !isAbsolute(raw.secretFile)) refuse("secretFile must be an absolute path");
  let secret = "";
  try {
    if (!lstatSync(raw.secretFile).isFile() || !privateMode(raw.secretFile)) refuse("secret file must be a regular 0600 file");
    secret = readFileSync(raw.secretFile, "utf8").trim();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("config refused")) throw error;
    refuse("secret file unreadable");
  }
  if (secret.length < 8) refuse("secret too short");
  let replySecret: string | undefined;
  if (raw.selfAutoReply === true) {
    if (typeof raw.replySecretFile !== "string" || !isAbsolute(raw.replySecretFile)) refuse("replySecretFile must be an absolute path");
    if (resolve(raw.replySecretFile) === resolve(raw.secretFile)) refuse("replySecretFile must differ from secretFile");
    try {
      if (!lstatSync(raw.replySecretFile).isFile() || !privateMode(raw.replySecretFile)) refuse("reply secret file must be a regular 0600 file");
      replySecret = readFileSync(raw.replySecretFile, "utf8").trim();
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("config refused")) throw error;
      refuse("reply secret file unreadable");
    }
    if (replySecret.length < 16) refuse("reply secret too short");
    if (replySecret === secret) refuse("reply secret must differ from the push secret");
  }
  if (typeof raw.sessionDir !== "string" || !isAbsolute(raw.sessionDir)) refuse("sessionDir must be an absolute path");
  const sessionDir = resolve(raw.sessionDir);
  const shared = join(options.home ?? homedir(), ".muster", "whatsapp");
  if (inside(shared, sessionDir) || inside(sessionDir, shared)) refuse("sessionDir overlaps the existing gateway session store");
  if (existsSync(sessionDir) && (!lstatSync(sessionDir).isDirectory() || !privateMode(sessionDir))) refuse("sessionDir must be a private (0700) directory");
  const config = { endpoint: url.origin, account: raw.account, sessionDir, scopes, participants, selfChat, selfReply: raw.selfReply === true, selfAutoReply: raw.selfAutoReply === true } as unknown as WatchConfig;
  Object.defineProperty(config, "secret", { value: secret, enumerable: false });
  Object.defineProperty(config, "replySecret", { value: replySecret, enumerable: false });
  return Object.freeze(config);
}

export function acquireLock(sessionDir: string): () => void {
  mkdirSync(dirname(sessionDir), { recursive: true, mode: 0o700 });
  const lock = `${sessionDir}.lock`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(lock, "wx", 0o600);
      writeSync(fd, String(process.pid));
      closeSync(fd);
      let released = false;
      return () => {
        if (!released) {
          released = true;
          rmSync(lock, { force: true });
        }
      };
    } catch (error: any) {
      if (error?.code !== "EEXIST") throw error;
      const pid = Number.parseInt(readFileSync(lock, "utf8"), 10);
      let alive = false;
      try {
        if (pid > 0) {
          process.kill(pid, 0);
          alive = true;
        }
      } catch (probe: any) {
        alive = probe?.code === "EPERM";
      }
      if (alive) throw new Error("session in use by another process");
      unlinkSync(lock);
    }
  }
  throw new Error("session in use by another process");
}

function textOf(message: any): string | undefined {
  const inner = message?.ephemeralMessage?.message ?? message;
  const text = inner?.conversation ?? inner?.extendedTextMessage?.text;
  return typeof text === "string" && text.trim() ? text.slice(0, TEXT_LIMIT) : undefined;
}

function secondsOf(value: any): number | undefined {
  const seconds = typeof value === "number" ? value : typeof value?.toNumber === "function" ? value.toNumber() : NaN;
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

export interface ForwarderOptions {
  readonly config: WatchConfig;
  readonly log: Log;
  readonly fetch?: Fetch;
  readonly now?: () => number;
  readonly self?: () => SelfIdentity | undefined;
  readonly replyBackoffMs?: number;
}

export function createForwarder(options: ForwarderOptions) {
  const { config, log } = options;
  const send = options.fetch ?? (globalThis.fetch as Fetch);
  const now = options.now ?? Date.now;
  const requestReply = config.selfReply && config.selfAutoReply && config.replySecret
    ? createReplyClient({ endpoint: config.endpoint, account: config.account, key: config.replySecret, sessionDir: config.sessionDir, log, fetch: send, now, backoffMs: options.replyBackoffMs })
    : undefined;
  let replies: Promise<unknown> = Promise.resolve();
  const scopeOf = new Map([...config.scopes].filter(([scope]) => scope !== SELF_SCOPE).map(([scope, chat]) => [chat, scope]));
  const url = `${config.endpoint}${PUSH_METHOD}`;

  function selfPush(item: any): Promise<void> | void {
    const key = item.key;
    const own = options.self?.();
    if (!config.selfChat || !own || own.pn !== config.selfChat) return log("dropped reason=origin");
    if (key.participant || typeof key.remoteJid !== "string") return log("dropped reason=self-chat");
    const remote = normalizeJid(key.remoteJid);
    if (!remote || (remote !== own.pn && remote !== own.lid)) return log("dropped reason=self-chat");
    if (typeof key.id !== "string" || !EVENT_ID.test(key.id)) return log("dropped reason=id");
    const text = textOf(item.message);
    if (!text || text.startsWith(REPLY_PREFIX) || !SELF_TRIGGER.test(text.trimStart())) return log("dropped reason=trigger");
    const created = secondsOf(item.messageTimestamp);
    if (!created) return log("dropped reason=timestamp");
    return deliver({ account: config.account, scope: SELF_SCOPE, chat: own.pn, id: key.id, sender: own.pn, text, created_ms: created }, true);
  }

  async function push(item: any): Promise<void> {
    const key = item?.key;
    if (key && typeof key === "object" && key.fromMe === true) return selfPush(item);
    if (!key || typeof key !== "object" || key.fromMe !== false) return log("dropped reason=origin");
    const chat = key.remoteJid;
    const scope = typeof chat === "string" ? scopeOf.get(chat) : undefined;
    if (!scope) return log("dropped reason=chat");
    const sender = chat.endsWith("@g.us") ? key.participant : chat;
    if (typeof sender !== "string" || !config.participants.has(sender)) return log("dropped reason=sender");
    if (typeof key.id !== "string" || !EVENT_ID.test(key.id)) return log("dropped reason=id");
    const text = textOf(item.message);
    if (!text) return log("dropped reason=content");
    const created = secondsOf(item.messageTimestamp);
    if (!created) return log("dropped reason=timestamp");
    return deliver({ account: config.account, scope, chat, id: key.id, sender, text, created_ms: created }, false);
  }

  async function deliver(event: Record<string, unknown> & { readonly id: string }, self: boolean): Promise<void> {
    const body = JSON.stringify(event);
    if (Buffer.byteLength(body) > BODY_LIMIT) return log("dropped reason=size");
    const bind = self && config.selfReply;
    if (bind && !markPending(config.sessionDir, event.id)) return log("dropped reason=duplicate");
    const timestamp = String(now());
    const signature = createHmac("sha256", config.secret).update(`${timestamp}.${body}`).digest("hex");
    try {
      const response = await send(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json", "X-Muster-Timestamp": timestamp, "X-Muster-Signature": `v1=${signature}` },
        body,
      });
      if (!response.ok && bind) dropPending(config.sessionDir, event.id);
      log(response.ok ? "forwarded" : `push failed status=${response.status}`);
      if (response.ok && bind && requestReply) {
        const id = event.id;
        replies = replies.then(() => requestReply(id)).catch(() => log("self reply failed"));
      }
    } catch {
      if (bind) dropPending(config.sessionDir, event.id);
      log("push failed status=network");
    }
  }

  const forward = async (update: { readonly type?: unknown; readonly messages?: unknown }): Promise<void> => {
    if (update?.type !== "notify" || !Array.isArray(update.messages)) return;
    for (const item of update.messages) await push(item);
  };
  return Object.assign(forward, { settled: (): Promise<void> => replies.then(() => undefined) });
}

const OWN_LID = /^[0-9]{1,32}@lid$/;

function ownLid(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return undefined;
  const lid = normalizeJid(value);
  return lid && OWN_LID.test(lid) ? lid : null;
}

export function resolveSelfIdentity(config: WatchConfig, sock: any, auth: any): SelfIdentity {
  const pn = normalizeJid(sock?.user?.id);
  if (!pn || pn !== config.selfChat || !pn.endsWith("@s.whatsapp.net")) throw new Error("selfChat number does not match the linked account");
  const active = ownLid(sock?.user?.lid);
  const stored = ownLid(auth?.creds?.me?.lid);
  if (active === null || stored === null || active !== stored) throw new Error("self identity lid does not match the linked account");
  return { pn, lid: active };
}

const silent: any = { level: "silent", child: () => silent, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };

export interface SocketOptions {
  readonly mode: "pair" | "run" | "revoke";
  readonly config: WatchConfig;
  readonly baileys: any;
  readonly isLocalTty: boolean;
  readonly log: Log;
  readonly fetch?: Fetch;
  readonly renderQr?: (payload: string) => void | Promise<void>;
  readonly signal?: AbortSignal;
  readonly replyPollMs?: number;
  readonly replyBackoffMs?: number;
}

export async function runSocket(options: SocketOptions): Promise<string> {
  const { mode, config, baileys, log } = options;
  if (mode === "pair" && !options.isLocalTty) throw new Error("pairing requires a local interactive terminal");
  if (mode === "revoke" && !existsSync(join(config.sessionDir, "creds.json"))) return "revoked";
  const release = acquireLock(config.sessionDir);
  mkdirSync(config.sessionDir, { recursive: true, mode: 0o700 });
  let self: SelfIdentity | undefined;
  const forward = createForwarder({ config, log, fetch: options.fetch, self: () => self, replyBackoffMs: options.replyBackoffMs });
  let replyTimer: ReturnType<typeof setInterval> | undefined;
  let replier: ReturnType<typeof createSelfReplier> | undefined;
  let queue = Promise.resolve();
  let sock: any;
  let auth: any;
  let finished = false;
  let retry = 0;
  const wipe = () => rmSync(config.sessionDir, { recursive: true, force: true });
  try {
    return await new Promise<string>((resolveRun, rejectRun) => {
      const finish = (error: Error | null, result = "") => {
        if (finished) return;
        finished = true;
        clearInterval(replyTimer);
        try { sock?.end?.(undefined); } catch {}
        error ? rejectRun(error) : resolveRun(result);
      };
      options.signal?.addEventListener("abort", () => finish(null, "stopped"), { once: true });
      const connect = async () => {
        const { state, saveCreds } = await baileys.useMultiFileAuthState(config.sessionDir);
        if (finished) return;
        auth = state;
        sock = baileys.makeWASocket({
          auth: state, logger: silent, printQRInTerminal: false, syncFullHistory: false, markOnlineOnConnect: false,
          shouldSyncHistoryMessage: () => false, getMessage: async () => undefined,
        });
        sock.ev.on("creds.update", () => { saveCreds().catch(() => log("creds save failed")); });
        if (mode === "run") sock.ev.on("messages.upsert", (update: any) => { queue = queue.then(() => forward(update)); });
        sock.ev.on("connection.update", async (update: any) => {
          if (finished) return;
          if (update?.qr) {
            if (mode !== "pair") return finish(new Error("not paired; run pair on the local console"));
            log("qr=shown on local terminal");
            await options.renderQr?.(String(update.qr));
          }
          if (update?.connection === "open") {
            retry = 0;
            log("connected");
            if (mode === "run" && config.selfChat) {
              let verified: SelfIdentity;
              try {
                verified = resolveSelfIdentity(config, sock, auth);
              } catch (error) {
                return finish(error as Error);
              }
              if (self && (self.pn !== verified.pn || self.lid !== verified.lid)) return finish(new Error("self identity changed; refusing"));
              self = verified;
              if (config.selfReply && !replyTimer) {
                ensureSpool(config.sessionDir);
                const bound = verified;
                replier = createSelfReplier({ sessionDir: config.sessionDir, log, send: (text) => {
                  let current: SelfIdentity;
                  try {
                    current = resolveSelfIdentity(config, sock, auth);
                  } catch (error) {
                    finish(error as Error);
                    return Promise.reject(error);
                  }
                  if (finished || current.pn !== bound.pn || current.lid !== bound.lid) {
                    const error = new Error("self identity changed; refusing");
                    finish(error);
                    return Promise.reject(error);
                  }
                  return sock.sendMessage(bound.lid ?? bound.pn, { text, linkPreview: null });
                } });
                replyTimer = setInterval(() => { queue = queue.then(() => replier?.drain()).then(() => undefined, () => log("reply drain failed")); }, options.replyPollMs ?? REPLY_POLL_MS);
              }
            }
            if (mode === "pair") return finish(null, "paired");
            if (mode === "revoke") {
              try { await sock.logout(); } catch {}
              wipe();
              return finish(null, "revoked");
            }
          }
          if (update?.connection === "close") {
            const code = update?.lastDisconnect?.error?.output?.statusCode;
            if (code === baileys.DisconnectReason?.loggedOut) {
              log("logged out; session deleted");
              wipe();
              return finish(null, "logged-out");
            }
            retry += 1;
            log(`disconnected code=${Number.isInteger(code) ? code : "unknown"} retry=${retry}`);
            setTimeout(() => connect().catch(() => finish(new Error("reconnect failed"))), Math.min(60000, 1000 * 2 ** Math.min(retry, 6)));
          }
        });
      };
      connect().catch(() => finish(new Error("socket start failed")));
    });
  } finally {
    await queue;
    release();
  }
}
