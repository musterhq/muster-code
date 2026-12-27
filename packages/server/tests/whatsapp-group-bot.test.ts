import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGroupParticipant, GROUP_BOT_PROFILE, loadGroupBotConfig, RECEIPT_TEXT, runGroupBot, verifyIdentity } from "../scripts/whatsapp-watch/src/group-bot.ts";
import { loadConfig } from "../scripts/whatsapp-watch/src/watch.ts";

const GROUP = "120363000000000001@g.us";
const OTHER_GROUP = "120363000000000002@g.us";
const BOT = "15550000100@s.whatsapp.net";
const BOT_LID = "111111111@lid";
const ALICE = "15550000001@s.whatsapp.net";
const ALICE_LID = "222222222@lid";
const SECRET = "mock-group-bot-secret-0123456789";
const TEXT = "@bot mock confidential question";
const NOW = 1_700_000_100_000;
const ACCEPTED = JSON.stringify({ message: { accepted: true, receipt: true } });

function setup(overrides: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), "wa-group-bot-"));
  const home = join(root, "home");
  mkdirSync(home);
  const secretFile = join(root, "secret");
  writeFileSync(secretFile, SECRET + "\n", { mode: 0o600 });
  const raw = { enabled: true, profile: GROUP_BOT_PROFILE, endpoint: "https://frappe.test", account: "acct-1", secretFile,
    sessionDir: join(root, "session"), botJid: BOT, botLid: BOT_LID, groups: [GROUP], ...overrides };
  const path = join(root, "config.json");
  writeFileSync(path, JSON.stringify(raw), { mode: 0o600 });
  return { root, home, path, raw };
}

function message(key: Record<string, unknown> = {}, ext: Record<string, unknown> = {}, context: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
  return {
    key: { remoteJid: GROUP, fromMe: false, id: "MSG.1", participant: ALICE, ...key },
    message: { extendedTextMessage: { text: TEXT, contextInfo: { mentionedJid: [BOT], ...context }, ...ext } },
    messageTimestamp: Math.floor(NOW / 1000) - 10,
    ...over,
  };
}

function harness(opts: { over?: Record<string, unknown>; response?: () => Response; identity?: any; resolveLid?: (lid: string) => unknown; send?: () => Promise<unknown> } = {}) {
  const env = setup(opts.over);
  const config = loadGroupBotConfig(env.path, { home: env.home });
  const calls: { url: string; init: any }[] = [];
  const sends: { group: string; text: string }[] = [];
  const logs: string[] = [];
  const handle = createGroupParticipant({
    config, log: (line) => logs.push(line), now: () => NOW,
    identity: () => (opts.identity === undefined ? { pn: BOT, lid: BOT_LID } : opts.identity),
    resolveLid: opts.resolveLid,
    fetch: async (url, init) => { calls.push({ url, init }); return opts.response ? opts.response() : new Response(ACCEPTED); },
    send: async (group, text) => { sends.push({ group, text }); return opts.send?.(); },
  });
  return { env, config, calls, sends, logs, handle };
}

test("mentioned allowlisted group message is posted signed per contract and gets only the hardcoded receipt", async () => {
  const { calls, sends, logs, handle } = harness();
  await handle({ type: "notify", messages: [message()] });
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, "https://frappe.test/api/method/muster_enterprise.group_bot.receive");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "error");
  const body = JSON.parse(init.body);
  assert.deepEqual(body, { account: "acct-1", group: GROUP, sender: ALICE, id: "MSG.1", text: TEXT, created_ms: NOW - 10_000, mentioned: true });
  assert.deepEqual(Object.keys(body).sort(), ["account", "created_ms", "group", "id", "mentioned", "sender", "text"]);
  const ts = init.headers["X-Muster-Timestamp"];
  assert.equal(ts, String(NOW));
  const hex = createHmac("sha256", SECRET).update(`${ts}.${init.body}`).digest("hex");
  assert.equal(init.headers["X-Muster-Signature"], `v1=${hex}`);
  assert.deepEqual(sends, [{ group: GROUP, text: RECEIPT_TEXT }]);
  assert.equal(RECEIPT_TEXT, "Your reply is in your private Muster Inbox.");
  const joined = logs.join("\n");
  for (const secretish of [TEXT, GROUP, ALICE, SECRET, hex]) assert.ok(!joined.includes(secretish), "log leaked sensitive value");
});

test("ephemeral wrapper and bot lid mention are accepted", async () => {
  const { calls, handle } = harness();
  const inner = message({}, {}, { mentionedJid: [BOT_LID] });
  await handle({ type: "notify", messages: [{ ...inner, message: { ephemeralMessage: { message: inner.message } } }] });
  assert.equal(calls.length, 1);
});

test("non-mentions, wrong senders, forwards, fromMe, broadcasts, history and stale messages are dropped without network", async () => {
  const { calls, sends, handle } = harness();
  const bad = [
    message({}, {}, { mentionedJid: [] }),
    message({}, {}, { mentionedJid: ["15550009999@s.whatsapp.net"] }),
    message({}, {}, { mentionedJid: undefined }),
    message({}, { text: `@${BOT.split("@")[0]} hello` }, { mentionedJid: [] }),
    { ...message(), message: { conversation: `@${BOT.split("@")[0]} hi` } },
    message({}, {}, { isForwarded: true }),
    message({}, {}, { forwardingScore: 3 }),
    message({ fromMe: true }),
    message({ fromMe: undefined }),
    message({ participant: BOT }),
    message({ participant: BOT_LID }),
    message({ participant: undefined }),
    message({ participant: "not-a-jid" }),
    message({ participant: "120363000000000009@g.us" }),
    message({ remoteJid: OTHER_GROUP }),
    message({ remoteJid: ALICE }),
    message({ remoteJid: "status@broadcast" }),
    message({ remoteJid: "123@newsletter" }),
    message({}, {}, {}, { broadcast: true }),
    message({ id: "bad id/../" }),
    message({}, { text: "   " }),
    message({}, {}, {}, { messageTimestamp: Math.floor(NOW / 1000) - 3600 }),
    message({}, {}, {}, { messageTimestamp: Math.floor(NOW / 1000) + 3600 }),
    message({}, {}, {}, { messageTimestamp: "soon" }),
    { key: null },
    null,
  ];
  await handle({ type: "notify", messages: bad as any });
  await handle({ type: "append", messages: [message()] });
  await handle({ type: "notify", messages: "nope" } as any);
  assert.equal(calls.length, 0);
  assert.equal(sends.length, 0);
});

test("sender jid comes only from key.participant or a participantAlt verified through the lid mapping, never the body", async () => {
  const verified = harness({ resolveLid: (lid) => (lid === ALICE_LID ? ALICE : undefined) });
  await verified.handle({ type: "notify", messages: [message({ participant: ALICE_LID, participantAlt: ALICE })] });
  assert.equal(JSON.parse(verified.calls[0].init.body).sender, ALICE);

  const spoofed = harness({ resolveLid: () => "15550000777@s.whatsapp.net" });
  await spoofed.handle({ type: "notify", messages: [message({ participant: ALICE_LID, participantAlt: ALICE })] });
  const noMapping = harness();
  await noMapping.handle({ type: "notify", messages: [message({ participant: ALICE_LID, participantAlt: ALICE })] });
  const noAlt = harness({ resolveLid: () => ALICE });
  await noAlt.handle({ type: "notify", messages: [message({ participant: ALICE_LID })] });
  for (const h of [spoofed, noMapping, noAlt]) assert.equal(h.calls.length, 0);

  const body = harness();
  await body.handle({ type: "notify", messages: [message({ participant: "15550000002:7@s.whatsapp.net" }, { text: `sender: ${ALICE}` })] });
  assert.equal(JSON.parse(body.calls[0].init.body).sender, "15550000002@s.whatsapp.net");
});

test("without a verified bot identity nothing is forwarded", async () => {
  const { calls, handle } = harness({ identity: null });
  await handle({ type: "notify", messages: [message()] });
  assert.equal(calls.length, 0);
});

test("only an exact Frappe accepted+receipt response sends the receipt; nothing else is relayed", async () => {
  const responses = [
    () => new Response(JSON.stringify({ message: { accepted: true, receipt: false } })),
    () => new Response(JSON.stringify({ message: { accepted: true } })),
    () => new Response(JSON.stringify({ accepted: true, receipt: true })),
    () => new Response(JSON.stringify({ message: { accepted: "true", receipt: true, text: "model output" } })),
    () => new Response("not json"),
    () => new Response(ACCEPTED, { status: 500 }),
    () => new Response("x".repeat(20000)),
    () => { throw new Error("network"); },
  ];
  for (const response of responses) {
    const h = harness({ response });
    await h.handle({ type: "notify", messages: [message()] });
    assert.equal(h.sends.length, 0);
  }
  const extra = harness({ response: () => new Response(JSON.stringify({ message: { accepted: true, receipt: true, text: "model output" } })) });
  await extra.handle({ type: "notify", messages: [message()] });
  assert.deepEqual(extra.sends, [{ group: GROUP, text: RECEIPT_TEXT }]);
});

test("receipt is durable at-most-once: duplicates, restarts and failed pushes never resend or repost", async () => {
  const first = harness();
  await first.handle({ type: "notify", messages: [message(), message()] });
  assert.equal(first.calls.length, 1);
  assert.equal(first.sends.length, 1);
  const restarted = createGroupParticipant({
    config: first.config, log: () => {}, now: () => NOW, identity: () => ({ pn: BOT, lid: BOT_LID }),
    fetch: async (url, init) => { first.calls.push({ url, init }); return new Response(ACCEPTED); },
    send: async (group, text) => { first.sends.push({ group, text }); },
  });
  await restarted({ type: "notify", messages: [message()] });
  assert.equal(first.calls.length, 1);
  assert.equal(first.sends.length, 1);
  assert.equal(readdirSync(join(first.config.sessionDir, "group-receipts")).length, 1);

  let fail = true;
  const failing = harness({ response: () => (fail ? new Response("", { status: 503 }) : new Response(ACCEPTED)) });
  await failing.handle({ type: "notify", messages: [message()] });
  fail = false;
  await failing.handle({ type: "notify", messages: [message()] });
  assert.equal(failing.calls.length, 1);
  assert.equal(failing.sends.length, 0);

  const ambiguous = harness({ send: async () => { throw new Error("send failed"); } });
  await ambiguous.handle({ type: "notify", messages: [message(), message()] });
  assert.equal(ambiguous.sends.length, 1);
});

test("config is a separate opt-in profile requiring a dedicated bot id and explicit groups", () => {
  const ok = setup();
  const config = loadGroupBotConfig(ok.path, { home: ok.home });
  assert.equal(config.botJid, BOT);
  assert.deepEqual([...config.groups], [GROUP]);
  assert.ok(!JSON.stringify(config).includes(SECRET));
  assert.throws(() => loadConfig(ok.path, { home: ok.home }), /unknown key/, "personal watch refuses the group bot profile");
  const cases: Record<string, unknown>[] = [
    { enabled: false },
    { enabled: undefined },
    { profile: undefined },
    { profile: "personal" },
    { botJid: undefined },
    { botJid: "15550000100@lid" },
    { botJid: GROUP },
    { botLid: BOT },
    { groups: [] },
    { groups: undefined },
    { groups: [ALICE] },
    { groups: ["status@broadcast"] },
    { endpoint: "http://frappe.test" },
    { endpoint: "https://frappe.test/api/method/x" },
    { selfChat: true },
    { scopes: { team: GROUP } },
    { participants: [ALICE] },
    { sessionDir: "relative/session" },
  ];
  for (const over of cases) {
    const env = setup(over);
    assert.throws(() => loadGroupBotConfig(env.path, { home: env.home }), /refused/, JSON.stringify(over));
  }
  const home = join(mkdtempSync(join(tmpdir(), "wa-group-bot-home-")), "h2");
  const overlap = setup({ sessionDir: join(home, ".muster", "whatsapp", "bot") });
  assert.throws(() => loadGroupBotConfig(overlap.path, { home }), /overlaps/);
  const weak = setup();
  writeFileSync(join(weak.root, "secret"), "short", { mode: 0o600 });
  assert.throws(() => loadGroupBotConfig(weak.path, { home: weak.home }), /too short/);
});

test("a session paired to a different account than botJid is refused", () => {
  const env = setup();
  mkdirSync(env.raw.sessionDir as string, { mode: 0o700 });
  writeFileSync(join(env.raw.sessionDir as string, "creds.json"), JSON.stringify({ me: { id: "15550000001:4@s.whatsapp.net" } }), { mode: 0o600 });
  assert.throws(() => loadGroupBotConfig(env.path, { home: env.home }), /different account/);
  writeFileSync(join(env.raw.sessionDir as string, "creds.json"), JSON.stringify({ me: { id: "15550000100:4@s.whatsapp.net" } }), { mode: 0o600 });
  assert.equal(loadGroupBotConfig(env.path, { home: env.home }).botJid, BOT);
});

test("identity verification requires the configured pn and lid", () => {
  const { config } = harness();
  assert.deepEqual(verifyIdentity(config, { id: "15550000100:12@s.whatsapp.net", lid: "111111111:12@lid" }), { pn: BOT, lid: BOT_LID });
  assert.equal(verifyIdentity(config, { id: "15550000001:12@s.whatsapp.net", lid: "111111111:12@lid" }), undefined);
  assert.equal(verifyIdentity(config, { id: "15550000100:12@s.whatsapp.net", lid: "999@lid" }), undefined);
  assert.equal(verifyIdentity(config, { id: "15550000100:12@s.whatsapp.net" }), undefined);
  assert.equal(verifyIdentity(config, undefined), undefined);
});

function mockBaileys(user: any = { id: "15550000100:3@s.whatsapp.net", lid: "111111111:3@lid" }) {
  const ev = new EventEmitter();
  const sends: { jid: string; content: unknown }[] = [];
  const sock: any = { ev, user, opts: undefined, logouts: 0,
    end() {}, async logout() { sock.logouts += 1; },
    async sendMessage(jid: string, content: unknown) { sends.push({ jid, content }); } };
  const baileys = {
    DisconnectReason: { loggedOut: 401 },
    async useMultiFileAuthState() { return { state: {}, saveCreds: async () => {} }; },
    makeWASocket(opts: unknown) { sock.opts = opts; return sock; },
  };
  return { baileys, ev, sock, sends };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test("run mode: forwards only after the dedicated identity is verified and replies with the receipt to the same group", async () => {
  const { config } = harness();
  const mock = mockBaileys();
  const pushed: any[] = [];
  const done = runGroupBot({ mode: "run", config, baileys: mock.baileys, isLocalTty: false, log: () => {}, now: () => NOW,
    fetch: async (_u: string, i: any) => { pushed.push(JSON.parse(i.body)); return new Response(ACCEPTED); } });
  await tick();
  assert.equal(mock.sock.opts.syncFullHistory, false);
  assert.equal(mock.sock.opts.markOnlineOnConnect, false);
  mock.ev.emit("messages.upsert", { type: "notify", messages: [message({ id: "EARLY.1" })] });
  await tick(5);
  assert.equal(pushed.length, 0, "nothing before identity verification");
  mock.ev.emit("connection.update", { connection: "open" });
  mock.ev.emit("messages.upsert", { type: "notify", messages: [message()] });
  mock.ev.emit("messages.upsert", { type: "append", messages: [message({ id: "HIST.1" })] });
  await tick(10);
  assert.equal(pushed.length, 1);
  assert.deepEqual(mock.sends, [{ jid: GROUP, content: { text: RECEIPT_TEXT } }]);
  mock.ev.emit("messages.upsert", { type: "notify", messages: [message({ fromMe: true, id: "ECHO.1", participant: BOT })] });
  await tick(5);
  assert.equal(pushed.length, 1);
  mock.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } });
  assert.equal(await done, "logged-out");
  assert.ok(!existsSync(config.sessionDir));
});

test("run and pair stop when the linked account is not the configured dedicated number", async () => {
  const { config } = harness();
  const mock = mockBaileys({ id: "15550000001:3@s.whatsapp.net", lid: "111111111:3@lid" });
  const done = runGroupBot({ mode: "run", config, baileys: mock.baileys, isLocalTty: false, log: () => {}, fetch: async () => new Response(ACCEPTED) });
  await tick();
  mock.ev.emit("connection.update", { connection: "open" });
  await assert.rejects(done, /dedicated botJid/);
  assert.equal(mock.sock.logouts, 0, "run never logs out a mismatched account");

  const pairMock = mockBaileys({ id: "15550000001:3@s.whatsapp.net" });
  const paired = runGroupBot({ mode: "pair", config, baileys: pairMock.baileys, isLocalTty: true, log: () => {} });
  await tick();
  pairMock.ev.emit("connection.update", { connection: "open" });
  await assert.rejects(paired, /dedicated botJid/);
  assert.equal(pairMock.sock.logouts, 1);
  assert.ok(!existsSync(config.sessionDir));
});

test("pairing is refused off a local TTY and run never pairs", async () => {
  const { config } = harness();
  await assert.rejects(runGroupBot({ mode: "pair", config, baileys: mockBaileys().baileys, isLocalTty: false, log: () => {} }), /local/);
  const mock = mockBaileys();
  const done = runGroupBot({ mode: "run", config, baileys: mock.baileys, isLocalTty: true, log: () => {} });
  await tick();
  mock.ev.emit("connection.update", { qr: "2@mock-qr" });
  await assert.rejects(done, /pair/);
});
