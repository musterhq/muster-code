import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireLock, createForwarder, loadConfig, runSocket } from "../scripts/whatsapp-watch/src/watch.ts";
import { createSelfReplier, hashId, markPending } from "../scripts/whatsapp-watch/src/self-reply.ts";

const CHAT = "120363000000000001@g.us";
const ALICE = "15550000001@s.whatsapp.net";
const SECRET = "mock-secret-value-123";
const TEXT = "mock confidential body";

function setup(overrides: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), "wa-watch-"));
  const home = join(root, "home");
  mkdirSync(home);
  const secretFile = join(root, "secret");
  writeFileSync(secretFile, SECRET + "\n", { mode: 0o600 });
  const raw = { enabled: true, endpoint: "https://frappe.test", account: "acct-1", secretFile,
    sessionDir: join(root, "session"), scopes: { team: CHAT }, participants: [ALICE], ...overrides };
  const path = join(root, "config.json");
  writeFileSync(path, JSON.stringify(raw), { mode: 0o600 });
  return { root, home, path, raw };
}

function message(over: Record<string, unknown> = {}, key: Record<string, unknown> = {}) {
  return { key: { remoteJid: CHAT, fromMe: false, id: "MSG.1", participant: ALICE, ...key },
    message: { conversation: TEXT }, messageTimestamp: 1_700_000_000, ...over };
}

function harness(over: Record<string, unknown> = {}) {
  const env = setup(over);
  const config = loadConfig(env.path, { home: env.home });
  const calls: { url: string; init: any }[] = [];
  const logs: string[] = [];
  const fetch = async (url: string, init: any) => { calls.push({ url, init }); return new Response("{}", { status: 200 }); };
  const forward = createForwarder({ config, fetch, log: (line: string) => logs.push(line), now: () => 1_700_000_100_000 });
  return { env, config, calls, logs, forward };
}

test("acceptance 1: allowlisted message is forwarded once, signed per contract, without identity fields", async () => {
  const { calls, forward, logs } = harness();
  await forward({ type: "notify", messages: [message()] });
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, "https://frappe.test/api/method/muster_enterprise.whatsapp_events.push");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "error");
  const body = JSON.parse(init.body);
  assert.deepEqual(Object.keys(body).sort(), ["account", "chat", "created_ms", "id", "scope", "sender", "text"]);
  assert.deepEqual(body, { account: "acct-1", scope: "team", chat: CHAT, id: "MSG.1", sender: ALICE, text: TEXT, created_ms: 1_700_000_000_000 });
  const ts = init.headers["X-Muster-Timestamp"];
  assert.equal(ts, "1700000100000");
  const hex = createHmac("sha256", SECRET).update(`${ts}.${init.body}`).digest("hex");
  assert.equal(init.headers["X-Muster-Signature"], `v1=${hex}`);
  const joined = logs.join("\n");
  for (const secretish of [TEXT, CHAT, ALICE, SECRET, hex]) assert.ok(!joined.includes(secretish), "log leaked sensitive value");
});

test("acceptance 2: untrusted or out-of-scope messages are dropped without network", async () => {
  const { calls, forward } = harness();
  const bad = [
    message({}, { remoteJid: "120363999999999999@g.us" }),
    message({}, { participant: "15550009999@s.whatsapp.net" }),
    message({}, { fromMe: true }),
    message({}, { remoteJid: "status@broadcast" }),
    message({}, { id: "bad id/../" }),
    message({ message: { imageMessage: {} } }),
    message({ message: { conversation: "   " } }),
    message({ messageTimestamp: -5 }),
    message({ messageTimestamp: "soon" }),
    { key: null },
    null,
  ];
  await forward({ type: "notify", messages: bad as any });
  await forward({ type: "append", messages: [message()] });
  await forward({ type: "notify", messages: "nope" } as any);
  assert.equal(calls.length, 0);
});

test("long text is truncated to the contract limit and direct chats use the chat as sender", async () => {
  const { calls, forward } = harness({ scopes: { dm: ALICE } });
  await forward({ type: "notify", messages: [message({ message: { extendedTextMessage: { text: "x".repeat(5000) } } }, { remoteJid: ALICE, participant: undefined })] });
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.text.length, 4000);
  assert.equal(body.sender, ALICE);
});

test("failed push is logged by status only and never throws", async () => {
  const env = setup();
  const config = loadConfig(env.path, { home: env.home });
  const logs: string[] = [];
  const forward = createForwarder({ config, log: (l: string) => logs.push(l), fetch: async () => { throw new Error(`boom ${TEXT}`); } });
  await forward({ type: "notify", messages: [message()] });
  const failing = createForwarder({ config, log: (l: string) => logs.push(l), fetch: async () => new Response(TEXT, { status: 403 }) });
  await failing({ type: "notify", messages: [message()] });
  assert.ok(logs.some((l) => l.includes("403")));
  assert.ok(!logs.join("\n").includes(TEXT));
});

test("acceptance 3: unsafe configuration is refused", () => {
  const cases: Record<string, unknown>[] = [
    { enabled: false },
    { endpoint: "http://frappe.test" },
    { endpoint: "https://user:pw@frappe.test" },
    { account: "../x" },
    { scopes: {} },
    { scopes: { team: "not-a-jid" } },
    { participants: [] },
    { secretFile: "relative/secret" },
    { sessionDir: "relative" },
    { secret: SECRET },
    { user: "someone@example.test" },
  ];
  for (const over of cases) {
    const env = setup(over);
    assert.throws(() => loadConfig(env.path, { home: env.home }), /config refused/, JSON.stringify(Object.keys(over)));
  }
  const loose = setup();
  chmodSync(loose.raw.secretFile as string, 0o644);
  assert.throws(() => loadConfig(loose.path, { home: loose.home }), /secret/i);
  const reuse = setup();
  const shared = join(reuse.home, ".muster", "whatsapp", "default");
  writeFileSync(reuse.path, JSON.stringify({ ...reuse.raw, sessionDir: shared }));
  assert.throws(() => loadConfig(reuse.path, { home: reuse.home }), /session/i);
  writeFileSync(reuse.path, JSON.stringify({ ...reuse.raw, sessionDir: join(reuse.home, ".muster") }));
  assert.throws(() => loadConfig(reuse.path, { home: reuse.home }), /session/i);
  const local = setup({ endpoint: "http://127.0.0.1:8000" });
  assert.equal(loadConfig(local.path, { home: local.home }).endpoint, "http://127.0.0.1:8000");
});

test("acceptance 4: session lock refuses a concurrent owner and allows reuse after release", () => {
  const { config } = harness();
  const release = acquireLock(config.sessionDir);
  assert.throws(() => acquireLock(config.sessionDir), /in use/i);
  release();
  acquireLock(config.sessionDir)();
});

function mockBaileys() {
  const ev = new EventEmitter();
  const sock: any = { ev, logoutCalled: false, ended: false, async logout() { this.logoutCalled = true; }, end() { this.ended = true; },
    sendMessage() { throw new Error("must never send"); }, readMessages() { throw new Error("must never read-ack"); } };
  const baileys = {
    DisconnectReason: { loggedOut: 401, restartRequired: 515 },
    useMultiFileAuthState: async (dir: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "creds.json"), "{}"); return { state: {}, saveCreds: async () => {} }; },
    makeWASocket: (opts: any) => { (sock as any).opts = opts; return sock; },
  };
  return { ev, sock, baileys };
}

test("acceptance 5: pairing is refused off a local TTY and run mode never pairs", async () => {
  const { config } = harness();
  const { baileys } = mockBaileys();
  await assert.rejects(runSocket({ mode: "pair", config, baileys, isLocalTty: false, log: () => {} }), /local/i);
  const mock = mockBaileys();
  const logs: string[] = [];
  const done = runSocket({ mode: "run", config, baileys: mock.baileys, isLocalTty: true, log: (l: string) => logs.push(l), fetch: async () => new Response("{}") });
  await new Promise((r) => setImmediate(r));
  assert.equal(mock.sock.opts.syncFullHistory, false);
  assert.equal(mock.sock.opts.markOnlineOnConnect, false);
  mock.ev.emit("connection.update", { qr: "2@mock-qr-payload" });
  await assert.rejects(done, /pair/i);
  assert.ok(!logs.join("\n").includes("mock-qr-payload"));
});

test("acceptance 6: remote logout stops, deletes the session and releases the lock", async () => {
  const { config } = harness();
  const mock = mockBaileys();
  const done = runSocket({ mode: "run", config, baileys: mock.baileys, isLocalTty: false, log: () => {}, fetch: async () => new Response("{}") });
  await new Promise((r) => setImmediate(r));
  assert.ok(existsSync(config.sessionDir));
  mock.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } });
  assert.equal(await done, "logged-out");
  assert.ok(!existsSync(config.sessionDir));
  acquireLock(config.sessionDir)();
});

test("revoke logs out and deletes the session; listener never replies", async () => {
  const { config } = harness();
  mkdirSync(config.sessionDir, { mode: 0o700 });
  writeFileSync(join(config.sessionDir, "creds.json"), "{}");
  const mock = mockBaileys();
  const done = runSocket({ mode: "revoke", config, baileys: mock.baileys, isLocalTty: false, log: () => {} });
  await new Promise((r) => setImmediate(r));
  mock.ev.emit("connection.update", { connection: "open" });
  assert.equal(await done, "revoked");
  assert.ok(mock.sock.logoutCalled);
  assert.ok(!existsSync(config.sessionDir));
});

test("run mode forwards upserts from the socket and drops history sync", async () => {
  const { config } = harness();
  const mock = mockBaileys();
  const calls: string[] = [];
  const done = runSocket({ mode: "run", config, baileys: mock.baileys, isLocalTty: false, log: () => {}, fetch: async (_u: string, i: any) => { calls.push(i.body); return new Response("{}"); } });
  await new Promise((r) => setImmediate(r));
  assert.equal(mock.sock.opts.shouldSyncHistoryMessage(), false);
  mock.ev.emit("messages.upsert", { type: "notify", messages: [message()] });
  mock.ev.emit("messaging-history.set", { messages: [message()] });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, 1);
  mock.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } });
  await done;
});

test("revoke without a paired session is a no-op that opens no socket", async () => {
  const { config } = harness();
  const mock = mockBaileys();
  assert.equal(await runSocket({ mode: "revoke", config, baileys: mock.baileys, isLocalTty: false, log: () => {} }), "revoked");
  assert.equal((mock.sock as any).opts, undefined);
});

const OWN = "15550000042@s.whatsapp.net";
const OWN_LID = "987654321@lid";
const selfOn = { selfChat: true, scopes: { team: CHAT, self: OWN } };
const selfMsg = (text = "@Muster what is next?", key: Record<string, unknown> = {}) =>
  message({ message: { conversation: text } }, { remoteJid: OWN, fromMe: true, id: "SELF.1", participant: undefined, ...key });
const ownId = { pn: OWN, lid: OWN_LID };

function selfHarness(over: Record<string, unknown> = {}, identity: any = ownId) {
  const env = setup({ ...selfOn, ...over });
  const config = loadConfig(env.path, { home: env.home });
  const calls: any[] = [];
  const logs: string[] = [];
  const forward = createForwarder({ config, log: (l: string) => logs.push(l), now: () => 1_700_000_100_000, self: () => identity,
    fetch: async (_u: string, init: any) => { calls.push(JSON.parse(init.body)); return new Response("{}"); } });
  return { env, config, calls, logs, forward };
}

function writeReply(sessionDir: string, payload: unknown, name = hashId((payload as any)?.id ?? "x")) {
  mkdirSync(join(sessionDir, "replies"), { recursive: true, mode: 0o700 });
  writeFileSync(join(sessionDir, "replies", `${name}.json`), typeof payload === "string" ? payload : JSON.stringify(payload), { mode: 0o600 });
}

test("self-chat config is opt-in, tied to an own number and reply requires selfChat", () => {
  const ok = setup(selfOn);
  const config = loadConfig(ok.path, { home: ok.home });
  assert.equal(config.selfChat, OWN);
  assert.equal(config.selfReply, false);
  assert.equal(loadConfig(setup().path, { home: ok.home }).selfChat, undefined);
  for (const over of [
    { selfChat: true },
    { selfChat: "yes", scopes: { team: CHAT, self: OWN } },
    { selfChat: true, scopes: { team: CHAT, self: "120363000000000002@g.us" } },
    { selfChat: true, scopes: { team: CHAT, self: OWN_LID } },
    { scopes: { team: CHAT, self: OWN } },
    { selfReply: true },
    { selfReply: 1, ...selfOn },
  ]) {
    const env = setup(over);
    assert.throws(() => loadConfig(env.path, { home: env.home }), /config refused/, JSON.stringify(over));
  }
});

test("self-chat @Muster trigger is forwarded signed under the self scope by pn or lid", async () => {
  const { calls, forward, logs } = selfHarness();
  await forward({ type: "notify", messages: [selfMsg(), selfMsg("@muster  hi", { id: "SELF.2", remoteJid: OWN_LID }), selfMsg("@Muster x", { id: "SELF.3", remoteJid: "15550000042:7@s.whatsapp.net" })] });
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], { account: "acct-1", scope: "self", chat: OWN, id: "SELF.1", sender: OWN, text: "@Muster what is next?", created_ms: 1_700_000_000_000 });
  assert.ok(calls.every((c) => c.chat === OWN && c.sender === OWN && c.scope === "self"));
  assert.ok(!logs.join("\n").includes(OWN));
});

test("self-chat negatives: other senders, groups, untriggered, loops, append and unverified identity are dropped", async () => {
  const { calls, forward } = selfHarness();
  await forward({ type: "notify", messages: [
    selfMsg("hello no trigger"),
    selfMsg("@Musterbot hi"),
    selfMsg("Muster · @Muster reply echo"),
    selfMsg("@Muster hi", { fromMe: false }),
    selfMsg("@Muster hi", { fromMe: "true" }),
    selfMsg("@Muster hi", { remoteJid: "15550000043@s.whatsapp.net" }),
    selfMsg("@Muster hi", { remoteJid: "111@lid" }),
    selfMsg("@Muster hi", { remoteJid: CHAT, participant: OWN }),
    selfMsg("@Muster hi", { participant: OWN }),
    selfMsg("@Muster hi", { id: "bad id" }),
    message({ message: { imageMessage: { caption: "@Muster" } } }, { remoteJid: OWN, fromMe: true }),
    message({ message: { conversation: "@Muster" } }, { fromMe: true }),
  ] as any });
  await forward({ type: "append", messages: [selfMsg()] });
  assert.equal(calls.length, 0);
  const mismatch = selfHarness({}, { pn: "15550000043@s.whatsapp.net", lid: undefined });
  await mismatch.forward({ type: "notify", messages: [selfMsg()] });
  const unknown = selfHarness({}, null);
  await unknown.forward({ type: "notify", messages: [selfMsg()] });
  const off = harness();
  await off.forward({ type: "notify", messages: [selfMsg()] });
  assert.equal(mismatch.calls.length + unknown.calls.length + off.calls.length, 0);
});

test("self replier sends once, prefixed, only to the bound own chat, and never retries", async () => {
  const { config, forward, calls } = selfHarness({ selfReply: true });
  await forward({ type: "notify", messages: [selfMsg()] });
  await forward({ type: "notify", messages: [selfMsg()] });
  assert.equal(calls.length, 1, "duplicate inbound id is not forwarded twice");
  const sent: string[] = [];
  const logs: string[] = [];
  const replier = createSelfReplier({ sessionDir: config.sessionDir, log: (l) => logs.push(l), send: async (text) => { sent.push(text); } });
  writeReply(config.sessionDir, { id: "SELF.1", text: "Next: ship it" });
  assert.equal(await replier.drain(), 1);
  assert.deepEqual(sent, ["Muster · Next: ship it"]);
  assert.deepEqual(readdirSync(join(config.sessionDir, "replies")), []);
  writeReply(config.sessionDir, { id: "SELF.1", text: "again" });
  assert.equal(await replier.drain(), 0);
  assert.equal(markPending(config.sessionDir, "SELF.1"), false, "claim is durable");
  assert.equal(sent.length, 1);
  assert.ok(!logs.join("\n").includes("ship it"));
});

test("self replier rejects unbound, mismatched, malformed, oversize, expired and public spool entries", async () => {
  const { config } = selfHarness({ selfReply: true });
  for (const id of ["A.1", "A.2", "A.3", "A.4", "A.5", "A.6"]) markPending(config.sessionDir, id);
  const sent: string[] = [];
  let clock = Date.now();
  const replier = createSelfReplier({ sessionDir: config.sessionDir, log: () => {}, now: () => clock, send: async (t) => { sent.push(t); } });
  writeReply(config.sessionDir, { id: "NOT.BOUND", text: "x" });
  writeReply(config.sessionDir, { id: "A.1", text: "x" }, hashId("A.2"));
  writeReply(config.sessionDir, { id: "A.3", text: "x", to: "15550000043@s.whatsapp.net" });
  writeReply(config.sessionDir, { id: "A.4", text: "   " });
  writeReply(config.sessionDir, "not json", hashId("A.5"));
  writeReply(config.sessionDir, { id: "A.6", text: "x" });
  chmodSync(join(config.sessionDir, "replies", `${hashId("A.6")}.json`), 0o644);
  assert.equal(await replier.drain(), 0);
  writeReply(config.sessionDir, { id: "A.4", text: "y".repeat(4001) });
  assert.equal(await replier.drain(), 0);
  clock += 16 * 60 * 1000;
  writeReply(config.sessionDir, { id: "A.1", text: "late" });
  assert.equal(await replier.drain(), 0);
  assert.deepEqual(sent, []);
});

test("ambiguous send failure is claimed and not retried", async () => {
  const { config } = selfHarness({ selfReply: true });
  markPending(config.sessionDir, "B.1");
  let attempts = 0;
  const logs: string[] = [];
  const replier = createSelfReplier({ sessionDir: config.sessionDir, log: (l) => logs.push(l), timeoutMs: 20, send: () => { attempts += 1; return new Promise(() => {}); } });
  writeReply(config.sessionDir, { id: "B.1", text: "x" });
  await replier.drain();
  writeReply(config.sessionDir, { id: "B.1", text: "x" });
  await replier.drain();
  assert.equal(attempts, 1);
  assert.ok(logs.includes("reply failed; not retried"));
});

function selfSock(userId = "15550000042:3@s.whatsapp.net", userLid: string | null = "987654321:3@lid", credsLid: string | null = "987654321:7@lid") {
  const mock = mockBaileys();
  const sends: any[] = [];
  mock.sock.user = { id: userId, lid: userLid ?? undefined };
  const auth: any = { creds: { me: { id: userId, lid: credsLid ?? undefined } } };
  mock.baileys.useMultiFileAuthState = async (dir: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "creds.json"), "{}"); return { state: auth, saveCreds: async () => {} }; };
  mock.sock.sendMessage = async (jid: string, content: any) => { sends.push({ jid, content }); };
  return { ...mock, sends, auth };
}

test("run mode workflow: self trigger is forwarded and the spooled reply goes only to the verified own lid", async () => {
  const { config } = selfHarness({ selfReply: true });
  const mock = selfSock();
  const pushed: any[] = [];
  const done = runSocket({ mode: "run", config, baileys: mock.baileys, isLocalTty: false, log: () => {}, replyPollMs: 5,
    fetch: async (_u: string, i: any) => { pushed.push(JSON.parse(i.body)); return new Response("{}"); } });
  await new Promise((r) => setImmediate(r));
  mock.ev.emit("connection.update", { connection: "open" });
  mock.ev.emit("messages.upsert", { type: "notify", messages: [selfMsg("@Muster status", { remoteJid: OWN_LID })] });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].scope, "self");
  writeReply(config.sessionDir, { id: "SELF.1", text: "all green" });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(mock.sends, [{ jid: OWN_LID, content: { text: "Muster · all green", linkPreview: null } }]);
  mock.ev.emit("messages.upsert", { type: "notify", messages: [selfMsg("Muster · all green", { id: "ECHO.1" })] });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(pushed.length, 1, "own reply does not loop");
  mock.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } });
  await done;
});

async function selfReplyRun(mock: ReturnType<typeof selfSock>, config: any, logs: string[] = []) {
  const done = runSocket({ mode: "run", config, baileys: mock.baileys, isLocalTty: false, log: (l: string) => logs.push(l), replyPollMs: 5, fetch: async () => new Response("{}") });
  done.catch(() => {});
  await new Promise((r) => setImmediate(r));
  mock.ev.emit("connection.update", { connection: "open" });
  await new Promise((r) => setTimeout(r, 5));
  return done;
}

test("runSocket fails closed when the active and stored own lid disagree", async () => {
  for (const [userLid, credsLid] of [["987654321:3@lid", "987654322@lid"], ["987654321@lid", null], [null, "987654321@lid"], ["abc@lid", "abc@lid"]]) {
    const { config } = selfHarness({ selfReply: true });
    const mock = selfSock(undefined, userLid as string | null, credsLid as string | null);
    await assert.rejects(selfReplyRun(mock, config), /lid does not match/);
    assert.deepEqual(mock.sends, []);
  }
});

test("runSocket sends to plain pn when both own lids are absent, once, without preview or delivery claim", async () => {
  const { config } = selfHarness({ selfReply: true });
  const mock = selfSock(undefined, null, null);
  const logs: string[] = [];
  const done = selfReplyRun(mock, config, logs);
  markPending(config.sessionDir, "SELF.2");
  writeReply(config.sessionDir, { id: "SELF.2", text: "see https://example.invalid" });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(mock.sends, [{ jid: OWN, content: { text: "Muster · see https://example.invalid", linkPreview: null } }]);
  assert.ok(logs.includes("reply submitted"));
  assert.ok(!logs.includes("reply sent"));
  mock.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } });
  await done;
});

test("runSocket refuses to drain after the own identity switches", async () => {
  const { config } = selfHarness({ selfReply: true });
  const mock = selfSock();
  const done = selfReplyRun(mock, config);
  await new Promise((r) => setTimeout(r, 1));
  assert.equal(mock.sends.length, 0);
  mock.auth.creds.me.lid = "111111111@lid";
  markPending(config.sessionDir, "SELF.3");
  writeReply(config.sessionDir, { id: "SELF.3", text: "x" });
  await assert.rejects(done, /lid does not match/);
  assert.deepEqual(mock.sends, []);
});

test("run mode refuses selfChat when the linked account is not the configured own number", async () => {
  const { config } = selfHarness({ selfReply: true });
  const mock = selfSock("15550000043:3@s.whatsapp.net");
  const done = runSocket({ mode: "run", config, baileys: mock.baileys, isLocalTty: false, log: () => {}, fetch: async () => new Response("{}") });
  await new Promise((r) => setImmediate(r));
  mock.ev.emit("connection.update", { connection: "open" });
  await assert.rejects(done, /does not match/);
  assert.deepEqual(mock.sends, []);
});

test("default watcher never replies even with a spooled reply present", async () => {
  const { config } = harness();
  const mock = mockBaileys();
  (mock.sock as any).user = { id: "15550000042:3@s.whatsapp.net" };
  const done = runSocket({ mode: "run", config, baileys: mock.baileys, isLocalTty: false, log: () => {}, replyPollMs: 5, fetch: async () => new Response("{}") });
  await new Promise((r) => setImmediate(r));
  mock.ev.emit("connection.update", { connection: "open" });
  writeReply(config.sessionDir, { id: "MSG.1", text: "x" });
  await new Promise((r) => setTimeout(r, 30));
  mock.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } });
  assert.equal(await done, "logged-out");
});

const REPLY_KEY = "mock-reply-key-0123456789";
const NOW = 1_700_000_100_000;

function replyKeyFile(value = REPLY_KEY, mode = 0o600) {
  const file = join(mkdtempSync(join(tmpdir(), "wa-reply-")), "reply-key");
  writeFileSync(file, value + "\n", { mode });
  chmodSync(file, mode);
  return file;
}

function frappeSign(stamp: string, id: string, answer: string | null, key = REPLY_KEY) {
  return "v1=" + createHmac("sha256", key).update(`${stamp}.acct-1.${id}.${answer ?? ""}`).digest("hex");
}

function frappeReply(init: any, answer: string | null, over: Record<string, unknown> = {}, key = REPLY_KEY) {
  const body = JSON.parse(init.body);
  const stamp = String(NOW + 1000);
  const message = { ok: true, answer, timestamp: stamp, signature: frappeSign(stamp, body.event_id, answer, key), ...over };
  return new Response(JSON.stringify({ message }), { status: 200 });
}

function autoHarness(reply: (init: any, attempt: number) => Response | Promise<Response>, now = () => NOW) {
  const env = setup({ ...selfOn, selfReply: true, selfAutoReply: true, replySecretFile: replyKeyFile() });
  const config = loadConfig(env.path, { home: env.home });
  const pushes: any[] = [];
  const calls: { url: string; init: any }[] = [];
  const logs: string[] = [];
  const fetch = async (url: string, init: any) => {
    if (url.endsWith("whatsapp_events.push")) { pushes.push(JSON.parse(init.body)); return new Response("{}"); }
    calls.push({ url, init });
    return reply(init, calls.length);
  };
  const forward = createForwarder({ config, fetch, log: (l: string) => logs.push(l), now, self: () => ownId, replyBackoffMs: 1 });
  const spooled = () => readdirSync(join(config.sessionDir, "replies")).filter((n) => n.endsWith(".json"));
  return { config, pushes, calls, logs, forward, spooled };
}

test("self auto reply is default off and requires selfReply plus a distinct private per-account key", () => {
  assert.equal(loadConfig(setup({ ...selfOn, selfReply: true }).path, { home: "/nonexistent" }).selfAutoReply, false);
  const ok = loadConfig(setup({ ...selfOn, selfReply: true, selfAutoReply: true, replySecretFile: replyKeyFile() }).path, { home: "/nonexistent" });
  assert.equal(ok.selfAutoReply, true);
  assert.ok(!JSON.stringify(ok).includes(REPLY_KEY));
  for (const over of [
    { ...selfOn, selfAutoReply: true, replySecretFile: replyKeyFile() },
    { ...selfOn, selfReply: true, selfAutoReply: "yes", replySecretFile: replyKeyFile() },
    { ...selfOn, selfReply: true, selfAutoReply: true },
    { ...selfOn, selfReply: true, selfAutoReply: true, replySecretFile: "relative/key" },
    { ...selfOn, selfReply: true, selfAutoReply: true, replySecretFile: replyKeyFile(REPLY_KEY, 0o644) },
    { ...selfOn, selfReply: true, selfAutoReply: true, replySecretFile: replyKeyFile("short") },
    { ...selfOn, selfReply: true, replySecretFile: replyKeyFile() },
  ]) assert.throws(() => loadConfig(setup(over).path, { home: "/nonexistent" }), /config refused/);
  const same = setup({ ...selfOn, selfReply: true, selfAutoReply: true });
  writeFileSync(same.path, JSON.stringify({ ...same.raw, replySecretFile: same.raw.secretFile }));
  assert.throws(() => loadConfig(same.path, { home: "/nonexistent" }), /differ/);
  writeFileSync(join(same.root, "dup"), SECRET, { mode: 0o600 });
  writeFileSync(same.path, JSON.stringify({ ...same.raw, replySecretFile: join(same.root, "dup") }));
  assert.throws(() => loadConfig(same.path, { home: "/nonexistent" }), /differ/);
});

test("accepted self push calls the signed reply method and queues only the verified answer", async () => {
  const h = autoHarness((init) => frappeReply(init, "Next: ship it"));
  await h.forward({ type: "notify", messages: [selfMsg()] });
  await h.forward.settled();
  assert.equal(h.pushes.length, 1);
  assert.equal(h.calls.length, 1);
  const { url, init } = h.calls[0];
  assert.equal(url, "https://frappe.test/api/method/muster_enterprise.self_reply.reply");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "manual");
  assert.equal(init.body, JSON.stringify({ event_id: "SELF.1" }));
  assert.equal(init.headers["X-Muster-Account"], "acct-1");
  assert.equal(init.headers["X-Muster-Timestamp"], String(NOW));
  const expected = createHmac("sha256", REPLY_KEY).update(`${NOW}.acct-1.${init.body}`).digest("hex");
  assert.equal(init.headers["X-Muster-Signature"], `v1=${expected}`);
  assert.notEqual(init.headers["X-Muster-Signature"], `v1=${createHmac("sha256", SECRET).update(`${NOW}.acct-1.${init.body}`).digest("hex")}`);
  assert.deepEqual(h.spooled(), [`${hashId("SELF.1")}.json`]);
  const sends: any[] = [];
  await createSelfReplier({ sessionDir: h.config.sessionDir, log: () => {}, now: () => NOW, send: async (t) => { sends.push(t); } }).drain();
  assert.deepEqual(sends, ["Muster · Next: ship it"]);
  assert.ok(!h.logs.join("\n").includes("ship it"));
});

test("malicious, forged, stale, mismatched and redirected replies are never queued", async () => {
  const cases: [string, (init: any) => Response][] = [
    ["signature", (init) => frappeReply(init, "forged", {}, "attacker-key-0123456789")],
    ["signature", () => new Response(JSON.stringify({ message: { ok: true, answer: "tampered", timestamp: String(NOW), signature: frappeSign(String(NOW), "SELF.1", "real") } }))],
    ["signature", () => new Response(JSON.stringify({ message: { ok: true, answer: "other", timestamp: String(NOW), signature: frappeSign(String(NOW), "OTHER.9", "other") } }))],
    ["stale", (init) => frappeReply(init, "old", { timestamp: String(NOW - 10 * 60 * 1000), signature: frappeSign(String(NOW - 10 * 60 * 1000), "SELF.1", "old") })],
    ["stale", (init) => frappeReply(init, "future", { timestamp: String(NOW + 10 * 60 * 1000), signature: frappeSign(String(NOW + 10 * 60 * 1000), "SELF.1", "future") })],
    ["format", (init) => frappeReply(init, "x", { chat: "15550000099@s.whatsapp.net" })],
    ["format", () => new Response("<html>not json</html>")],
    ["format", (init) => frappeReply(init, "x", { ok: false })],
    ["size", (init) => frappeReply(init, "y".repeat(5000))],
    ["redirect", () => new Response(null, { status: 302, headers: { Location: "https://evil.test/" } })],
    ["redirect", () => { const r = new Response("{}"); Object.defineProperty(r, "redirected", { value: true }); return r; }],
    ["status=403", () => new Response("denied", { status: 403 })],
  ];
  for (const [reason, reply] of cases) {
    const h = autoHarness(reply);
    await h.forward({ type: "notify", messages: [selfMsg()] });
    await h.forward.settled();
    assert.deepEqual(h.spooled(), [], reason);
    assert.ok(h.logs.includes(`self reply rejected reason=${reason}`), `${reason}: ${h.logs.join("|")}`);
    assert.equal(h.calls.length, 1, reason);
    assert.equal(existsSync(join(h.config.sessionDir, "self-pending", hashId("SELF.1"))), false, reason);
  }
});

test("transient failures retry with fresh timestamps; exhausted retries queue nothing", async () => {
  let clock = NOW;
  const h = autoHarness((init, n) => n < 3 ? (n === 1 ? Promise.reject(new Error("offline")) : new Response("", { status: 503 })) : frappeReply(init, "eventually"), () => (clock += 1000));
  await h.forward({ type: "notify", messages: [selfMsg()] });
  await h.forward.settled();
  assert.equal(h.calls.length, 3);
  const stamps = h.calls.map((c) => c.init.headers["X-Muster-Timestamp"]);
  assert.equal(new Set(stamps).size, 3);
  for (const { init } of h.calls) {
    const ts = init.headers["X-Muster-Timestamp"];
    assert.equal(init.headers["X-Muster-Signature"], "v1=" + createHmac("sha256", REPLY_KEY).update(`${ts}.acct-1.${init.body}`).digest("hex"));
  }
  assert.deepEqual(h.spooled(), [`${hashId("SELF.1")}.json`]);
  const down = autoHarness(() => new Response("", { status: 502 }));
  await down.forward({ type: "notify", messages: [selfMsg()] });
  await down.forward.settled();
  assert.equal(down.calls.length, 3);
  assert.deepEqual(down.spooled(), []);
  assert.ok(down.logs.includes("self reply failed; gave up"));
});

test("duplicate events, unaccepted pushes, non-self events and default-off never call the reply method", async () => {
  const h = autoHarness((init) => frappeReply(init, "once"));
  await h.forward({ type: "notify", messages: [selfMsg(), selfMsg()] });
  await h.forward({ type: "notify", messages: [selfMsg()] });
  await h.forward({ type: "notify", messages: [message()] });
  await h.forward.settled();
  assert.equal(h.calls.length, 1);
  assert.equal(h.pushes.length, 2);
  assert.deepEqual(h.spooled(), [`${hashId("SELF.1")}.json`]);
  writeReply(h.config.sessionDir, { id: "SELF.1", text: "second" });
  assert.deepEqual(h.spooled().length, 1);

  const env = setup({ ...selfOn, selfReply: true, selfAutoReply: true, replySecretFile: replyKeyFile() });
  const config = loadConfig(env.path, { home: env.home });
  const urls: string[] = [];
  const rejected = createForwarder({ config, now: () => NOW, self: () => ownId, log: () => {}, replyBackoffMs: 1,
    fetch: async (url: string) => { urls.push(url); return new Response("", { status: 401 }); } });
  await rejected({ type: "notify", messages: [selfMsg()] });
  await rejected.settled();
  assert.equal(urls.length, 1);

  const off = selfHarness({ selfReply: true });
  await off.forward({ type: "notify", messages: [selfMsg()] });
  await off.forward.settled();
  assert.equal(off.calls.length, 1);
  assert.equal(off.calls[0].scope, "self");
});

test("run mode end to end: self note -> signed reply -> verified queue -> sent only to own number", async () => {
  const env = setup({ ...selfOn, selfReply: true, selfAutoReply: true, replySecretFile: replyKeyFile() });
  const config = loadConfig(env.path, { home: env.home });
  const mock = selfSock();
  const replyCalls: any[] = [];
  const done = runSocket({ mode: "run", config, baileys: mock.baileys, isLocalTty: false, log: () => {}, replyPollMs: 5, replyBackoffMs: 1,
    fetch: async (url: string, init: any) => {
      if (url.endsWith("whatsapp_events.push")) return new Response("{}");
      replyCalls.push(init);
      const id = JSON.parse(init.body).event_id;
      const stamp = String(Date.now());
      if (id === "EVIL.1") return new Response(JSON.stringify({ message: { ok: true, answer: "pwned", timestamp: stamp, signature: frappeSign(stamp, id, "pwned", "attacker-key-0123456789") } }));
      return new Response(JSON.stringify({ message: { ok: true, answer: "all green", timestamp: stamp, signature: frappeSign(stamp, id, "all green") } }));
    } });
  await new Promise((r) => setImmediate(r));
  mock.ev.emit("connection.update", { connection: "open" });
  mock.ev.emit("messages.upsert", { type: "notify", messages: [selfMsg("@Muster status", { remoteJid: OWN_LID })] });
  mock.ev.emit("messages.upsert", { type: "notify", messages: [selfMsg("@Muster hack", { id: "EVIL.1" })] });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(replyCalls.length, 2);
  assert.deepEqual(mock.sends, [{ jid: OWN_LID, content: { text: "Muster · all green", linkPreview: null } }]);
  mock.ev.emit("messages.upsert", { type: "notify", messages: [selfMsg("Muster · all green", { id: "ECHO.2" })] });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(replyCalls.length, 2);
  mock.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } });
  assert.equal(await done, "logged-out");
});
