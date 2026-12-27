#!/usr/bin/env node
import { resolve } from "node:path";
import { loadGroupBotConfig, runGroupBot } from "../src/group-bot.ts";

const mode = process.argv[2];
if (!["pair", "run", "revoke"].includes(mode)) {
  process.stderr.write("usage: whatsapp-group-bot pair|run|revoke (config via WHATSAPP_GROUP_BOT_CONFIG)\n");
  process.exit(2);
}
const log = (line) => process.stderr.write(`whatsapp-group-bot ${line}\n`);
const isLocalTty = Boolean(process.stdin.isTTY && process.stdout.isTTY)
  && !process.env.SSH_CONNECTION && !process.env.SSH_CLIENT && !process.env.SSH_TTY;
const controller = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => controller.abort());
try {
  const path = process.env.WHATSAPP_GROUP_BOT_CONFIG ?? "";
  if (process.env.WHATSAPP_WATCH_CONFIG && path && resolve(process.env.WHATSAPP_WATCH_CONFIG) === resolve(path)) {
    throw new Error("group bot config must be separate from the personal watch config");
  }
  const config = loadGroupBotConfig(path);
  const baileys = await import("@whiskeysockets/baileys");
  const renderQr = async (payload) => {
    const qr = (await import("qrcode-terminal")).default;
    qr.generate(payload, { small: true }, (art) => process.stdout.write(`${art}\n`));
  };
  const result = await runGroupBot({ mode, config, baileys: { ...baileys, makeWASocket: baileys.default ?? baileys.makeWASocket }, isLocalTty, log, renderQr, signal: controller.signal });
  log(`result=${result}`);
  process.exit(0);
} catch (error) {
  log(`error=${error instanceof Error ? error.message : "unknown"}`);
  process.exit(1);
}
