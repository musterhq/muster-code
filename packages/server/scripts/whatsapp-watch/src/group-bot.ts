import { createHash, createHmac } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { acquireLock, normalizeJid } from "./watch.ts";

export const GROUP_BOT_PROFILE = "dedicated-group-bot";
export const GROUP_BOT_METHOD = "/api/method/muster_enterprise.group_bot.receive";
export const RECEIPT_TEXT = "Your reply is in your private Muster Inbox.";
export const FRESH_MS = 5 * 60 * 1000;
const FUTURE_SKEW_MS = 60 * 1000;
const MARKER_TTL_MS = 24 * 60 * 60 * 1000;
const TEXT_LIMIT = 4000;
const BODY_LIMIT = 16384;
const RESPONSE_LIMIT = 16384;
const SEND_TIMEOUT_MS = 30000;
const EVENT_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const PN = /^[0-9]{5,20}@s\.whatsapp\.net$/;
const LID = /^[0-9]{1,32}@lid$/;
const GROUP = /^[0-9]{1,32}(-[0-9]{1,16})?@g\.us$/;
const ACCOUNT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KEYS = new Set(["enabled", "profile", "endpoint", "account", "secretFile", "sessionDir", "botJid", "botLid", "groups"]);
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

type Log = (line: string) => void;
type Fetch = (url: string, init: any) => Promise<Response>;

export interface GroupBotConfig {
  readonly endpoint: string;
  readonly account: string;
  readonly sessionDir: string;
  readonly botJid: string;
  readonly botLid: string | undefined;
  readonly groups: ReadonlySet<string>;
  readonly secret: string;
}

export interface BotIdentity {
  readonly pn: string;
  readonly lid: string | undefined;
}

function refuse(reason: string): never {
  throw new Error(`group bot config refused: ${reason}`);
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function privateMode(path: string): boolean {
  return (statSync(path).mode & 0o077) === 0;
}

export function loadGroupBotConfig(path: string, options: { readonly home?: string } = {}): GroupBotConfig {
  if (!path || !isAbsolute(path)) refuse("WHATSAPP_GROUP_BOT_CONFIG must be an absolute path");
  let raw: any;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    refuse("config file unreadable or not JSON");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) refuse("config must be an object");
  for (const key of Object.keys(raw)) if (!KEYS.has(key)) refuse(`unknown key ${JSON.stringify(key).slice(0, 40)}`);
  if (raw.enabled !== true) refuse("enabled must be true (opt-in)");
  if (raw.profile !== GROUP_BOT_PROFILE) refuse(`profile must be "${GROUP_BOT_PROFILE}"`);
  let url: URL;
  try {
    url = new URL(String(raw.endpoint));
  } catch {
    refuse("endpoint invalid");
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) refuse("endpoint must be a bare origin");
  if (!(url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname)))) refuse("endpoint must be https (http only for loopback)");
  if (typeof raw.account !== "string" || !ACCOUNT.test(raw.account)) refuse("account invalid");
  if (typeof raw.botJid !== "string" || !PN.test(raw.botJid)) refuse("botJid must be the dedicated number as <digits>@s.whatsapp.net");
  if (raw.botLid !== undefined && (typeof raw.botLid !== "string" || !LID.test(raw.botLid))) refuse("botLid must be <digits>@lid");
  if (!Array.isArray(raw.groups) || raw.groups.length === 0) refuse("groups must be a non-empty list");
  const groups = new Set<string>();
  for (const jid of raw.groups) {
    if (typeof jid !== "string" || !GROUP.test(jid)) refuse("group invalid");
    groups.add(jid);
  }
  if (typeof raw.secretFile !== "string" || !isAbsolute(raw.secretFile)) refuse("secretFile must be an absolute path");
  let secret = "";
  try {
    if (!lstatSync(raw.secretFile).isFile() || !privateMode(raw.secretFile)) refuse("secret file must be a regular 0600 file");
    secret = readFileSync(raw.secretFile, "utf8").trim();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("group bot config refused")) throw error;
    refuse("secret file unreadable");
  }
  if (secret.length < 16) refuse("secret too short");
  if (typeof raw.sessionDir !== "string" || !isAbsolute(raw.sessionDir)) refuse("sessionDir must be an absolute path");
  const sessionDir = resolve(raw.sessionDir);
  const shared = join(options.home ?? homedir(), ".muster", "whatsapp");
  if (inside(shared, sessionDir) || inside(sessionDir, shared)) refuse("sessionDir overlaps the existing gateway session store");
  if (existsSync(sessionDir)) {
    if (!lstatSync(sessionDir).isDirectory() || !privateMode(sessionDir)) refuse("sessionDir must be a private (0700) directory");
    const creds = join(sessionDir, "creds.json");
    if (existsSync(creds)) {
      let me: string | undefined;
      try {
        me = normalizeJid(JSON.parse(readFileSync(creds, "utf8"))?.me?.id);
      } catch {}
      if (me !== raw.botJid) refuse("sessionDir is paired to a different account than botJid");
    }
  }
  const config = { endpoint: url.origin, account: raw.account, sessionDir, botJid: raw.botJid, botLid: raw.botLid, groups } as unknown as GroupBotConfig;
  Object.defineProperty(config, "secret", { value: secret, enumerable: false });
  return Object.freeze(config);
}

export function verifyIdentity(config: GroupBotConfig, user: any): BotIdentity | undefined {
  const pn = normalizeJid(user?.id);
  if (!pn || pn !== config.botJid || !PN.test(pn)) return undefined;
  const lid = normalizeJid(user?.lid);
  const verifiedLid = lid && LID.test(lid) ? lid : undefined;
  if (config.botLid && verifiedLid !== config.botLid) return undefined;
  return { pn, lid: verifiedLid };
}

export function markerName(group: string, id: string): string {
  return createHash("sha256").update(`${group}\n${id}`).digest("hex");
}

function stateDirs(sessionDir: string) {
  return { seen: join(sessionDir, "group-seen"), receipts: join(sessionDir, "group-receipts") };
}

function claim(dir: string, name: string): boolean {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let fd: number;
  try {
    fd = openSync(join(dir, name), "wx", 0o600);
  } catch (error: any) {
    if (error?.code === "EEXIST") return false;
    throw error;
  }
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return true;
}

export function pruneMarkers(sessionDir: string, now: number): void {
  for (const dir of Object.values(stateDirs(sessionDir))) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const file = join(dir, name);
      try {
        if (now - statSync(file).mtimeMs > MARKER_TTL_MS) rmSync(file, { force: true });
      } catch {}
    }
  }
}

function unwrap(message: any): any {
  return message?.ephemeralMessage?.message ?? message;
}

function secondsOf(value: any): number | undefined {
  const seconds = typeof value === "number" ? value : typeof value?.toNumber === "function" ? value.toNumber() : NaN;
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

export interface GroupParticipantOptions {
  readonly config: GroupBotConfig;
  readonly log: Log;
  readonly identity: () => BotIdentity | undefined;
  readonly send: (group: string, text: string) => Promise<unknown>;
  readonly resolveLid?: (lid: string) => Promise<unknown> | unknown;
  readonly fetch?: Fetch;
  readonly now?: () => number;
  readonly sendTimeoutMs?: number;
}

export function createGroupParticipant(options: GroupParticipantOptions) {
  const { config, log } = options;
  const post = options.fetch ?? (globalThis.fetch as Fetch);
  const now = options.now ?? Date.now;
  const url = `${config.endpoint}${GROUP_BOT_METHOD}`;
  const dirs = stateDirs(config.sessionDir);

  async function senderOf(key: any, bot: BotIdentity): Promise<string | undefined> {
    const participant = normalizeJid(key.participant);
    if (!participant) return undefined;
    let sender: string | undefined;
    if (PN.test(participant)) sender = participant;
    else if (LID.test(participant)) {
      const alt = normalizeJid(key.participantAlt);
      if (!alt || !PN.test(alt) || !options.resolveLid) return undefined;
      let mapped: string | undefined;
      try {
        mapped = normalizeJid(await options.resolveLid(participant));
      } catch {}
      if (mapped !== alt) return undefined;
      sender = alt;
    }
    if (!sender || sender === bot.pn || participant === bot.lid) return undefined;
    return sender;
  }

  async function sendReceipt(group: string): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        options.send(group, RECEIPT_TEXT),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), options.sendTimeoutMs ?? SEND_TIMEOUT_MS); }),
      ]);
      log("receipt sent");
    } catch {
      log("receipt failed; not retried");
    } finally {
      clearTimeout(timer);
    }
  }

  async function handle(item: any): Promise<void> {
    const bot = options.identity();
    if (!bot) return log("dropped reason=unverified");
    const key = item?.key;
    if (!key || typeof key !== "object" || key.fromMe !== false) return log("dropped reason=origin");
    if (item.broadcast === true) return log("dropped reason=broadcast");
    const group = key.remoteJid;
    if (typeof group !== "string" || !GROUP.test(group) || !config.groups.has(group)) return log("dropped reason=group");
    if (typeof key.id !== "string" || !EVENT_ID.test(key.id)) return log("dropped reason=id");
    const sender = await senderOf(key, bot);
    if (!sender) return log("dropped reason=sender");
    const inner = unwrap(item.message);
    const ext = inner?.extendedTextMessage;
    if (!ext || typeof ext.text !== "string" || !ext.text.trim()) return log("dropped reason=content");
    const context = ext.contextInfo;
    if (context?.isForwarded === true || (Number(context?.forwardingScore) || 0) > 0) return log("dropped reason=forwarded");
    const mentions = Array.isArray(context?.mentionedJid) ? context.mentionedJid.map(normalizeJid) : [];
    if (!mentions.some((jid: string | undefined) => jid && (jid === bot.pn || (bot.lid && jid === bot.lid)))) return log("dropped reason=mention");
    const created = secondsOf(item.messageTimestamp);
    const current = now();
    if (!created || created < current - FRESH_MS || created > current + FUTURE_SKEW_MS) return log("dropped reason=stale");
    const event = { account: config.account, group, sender, id: key.id, text: ext.text.slice(0, TEXT_LIMIT), created_ms: created, mentioned: true };
    const body = JSON.stringify(event);
    if (Buffer.byteLength(body) > BODY_LIMIT) return log("dropped reason=size");
    const name = markerName(group, key.id);
    if (!claim(dirs.seen, name)) return log("dropped reason=duplicate");
    const timestamp = String(now());
    const signature = createHmac("sha256", config.secret).update(`${timestamp}.${body}`).digest("hex");
    let accepted = false;
    try {
      const response = await post(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json", "X-Muster-Timestamp": timestamp, "X-Muster-Signature": `v1=${signature}` },
        body,
      });
      if (!response.ok) return log(`push failed status=${response.status}`);
      const text = await response.text();
      if (text.length > RESPONSE_LIMIT) return log("push response ignored reason=size");
      const parsed = JSON.parse(text);
      accepted = parsed?.message?.accepted === true && parsed?.message?.receipt === true;
    } catch {
      return log("push failed status=network");
    }
    if (!accepted) return log("forwarded; no receipt");
    if (!claim(dirs.receipts, name)) return log("receipt skipped reason=duplicate");
    await sendReceipt(group);
  }

  return async (update: { readonly type?: unknown; readonly messages?: unknown }): Promise<void> => {
    if (update?.type !== "notify" || !Array.isArray(update.messages)) return;
    for (const item of update.messages) {
      try {
        await handle(item);
      } catch {
        log("dropped reason=error");
      }
    }
  };
}

const silent: any = { level: "silent", child: () => silent, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };

export interface GroupBotSocketOptions {
  readonly mode: "pair" | "run" | "revoke";
  readonly config: GroupBotConfig;
  readonly baileys: any;
  readonly isLocalTty: boolean;
  readonly log: Log;
  readonly fetch?: Fetch;
  readonly renderQr?: (payload: string) => void | Promise<void>;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
}

export async function runGroupBot(options: GroupBotSocketOptions): Promise<string> {
  const { mode, config, baileys, log } = options;
  if (mode === "pair" && !options.isLocalTty) throw new Error("pairing requires a local interactive terminal");
  if (mode === "revoke" && !existsSync(join(config.sessionDir, "creds.json"))) return "revoked";
  const release = acquireLock(config.sessionDir);
  mkdirSync(config.sessionDir, { recursive: true, mode: 0o700 });
  pruneMarkers(config.sessionDir, (options.now ?? Date.now)());
  let identity: BotIdentity | undefined;
  let sock: any;
  let queue = Promise.resolve();
  let finished = false;
  let retry = 0;
  const handle = createGroupParticipant({
    config, log, fetch: options.fetch, now: options.now, identity: () => identity,
    send: (group, text) => sock.sendMessage(group, { text }),
    resolveLid: (lid) => sock?.signalRepository?.lidMapping?.getPNForLID?.(lid),
  });
  const wipe = () => rmSync(config.sessionDir, { recursive: true, force: true });
  try {
    return await new Promise<string>((resolveRun, rejectRun) => {
      const finish = (error: Error | null, result = "") => {
        if (finished) return;
        finished = true;
        identity = undefined;
        try { sock?.end?.(undefined); } catch {}
        error ? rejectRun(error) : resolveRun(result);
      };
      options.signal?.addEventListener("abort", () => finish(null, "stopped"), { once: true });
      const connect = async () => {
        const { state, saveCreds } = await baileys.useMultiFileAuthState(config.sessionDir);
        if (finished) return;
        sock = baileys.makeWASocket({
          auth: state, logger: silent, printQRInTerminal: false, syncFullHistory: false, markOnlineOnConnect: false,
          shouldSyncHistoryMessage: () => false, getMessage: async () => undefined,
        });
        sock.ev.on("creds.update", () => { saveCreds().catch(() => log("creds save failed")); });
        if (mode === "run") sock.ev.on("messages.upsert", (update: any) => { queue = queue.then(() => handle(update)); });
        sock.ev.on("connection.update", async (update: any) => {
          if (finished) return;
          if (update?.qr) {
            if (mode !== "pair") return finish(new Error("not paired; run pair on the local console"));
            log("qr=shown on local terminal");
            await options.renderQr?.(String(update.qr));
          }
          if (update?.connection === "open") {
            retry = 0;
            const verified = verifyIdentity(config, sock?.user);
            if (!verified) {
              if (mode === "pair") {
                try { await sock.logout(); } catch {}
                wipe();
              }
              return finish(new Error("linked account is not the configured dedicated botJid"));
            }
            log("connected; dedicated identity verified");
            if (mode === "pair") return finish(null, "paired");
            if (mode === "revoke") {
              try { await sock.logout(); } catch {}
              wipe();
              return finish(null, "revoked");
            }
            identity = verified;
          }
          if (update?.connection === "close") {
            identity = undefined;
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
