# whatsapp-watch: opt-in, read-only WhatsApp linked-device listener

A standalone Node service. It listens to explicitly allowlisted chats on a linked device it owns and
forwards each allowed incoming text message to the Frappe endpoint
`muster_enterprise.whatsapp_events.push` (contract: `integrations/frappe/muster_enterprise/muster_enterprise/WHATSAPP_EVENTS.md`).
By default it never sends, replies, marks read, syncs history or exports anything; the optional
self-chat trigger and self-reply adapter below are off unless explicitly enabled. It works the same whether
the Frappe site uses MariaDB or PostgreSQL, because it writes only through the HTTP endpoint.

## Acceptance cases

1. An allowlisted incoming text from an allowlisted sender is forwarded once as
   `{"account","scope","chat","id","sender","text","created_ms"}` with `X-Muster-Timestamp` and
   `X-Muster-Signature: v1=HMAC_SHA256(secret, "<ts>.<raw body>")`. It carries no user or workspace;
   Frappe assigns the identity from `account`.
2. Dropped without a network call: chat not allowlisted, sender not allowlisted, own (`fromMe`)
   message, status/broadcast or newsletter, non-text or blank text, malformed id/jid/timestamp, or
   history/append batches. Text is truncated to 4000 characters, and bodies over 16 KiB are dropped.
3. Config is refused unless `enabled: true`, the endpoint is HTTPS (plain HTTP is allowed only for
   loopback), the account, scopes and participants are valid, the secret comes from a 0600 file
   (never from env), and `sessionDir` is absolute, private and not the existing gateway's
   `~/.muster/whatsapp` store (including overlapping paths).
4. Only one process may use a session directory at a time; a second process is refused while the
   lock owner is alive.
5. `pair` runs only on a local interactive TTY (refused over SSH or without a TTY). `run` never
   pairs: if it gets a QR code, it stops.
6. A remote logout (`loggedOut`) stops the service, deletes the session and does not reconnect.
   `revoke` logs out and deletes the session.
7. Logs never contain message text, chat or sender jids, the secret or the endpoint body. Redirects
   are refused, and failed pushes are logged by status only.

## Optional self-chat trigger and self reply (default off)

- `"selfChat": true` plus `"scopes": {"self": "<your number>@s.whatsapp.net"}` forwards only messages that
  are truly `fromMe: true` in your own "Message yourself" chat (remote jid equal to the socket's own
  normalized pn or lid, no participant, never a group or other sender), are live `notify` events (no
  append/history), and start with `@Muster`. They go through the same signed push as
  `{"account","scope":"self","chat":<own pn>,"id","sender":<own pn>,"text","created_ms"}`. `run` stops if
  the linked account's own number does not equal `scopes.self`. `scopes.self` is refused without `selfChat`.
- `"selfReply": true` (requires `selfChat`) enables a private reply adapter. A local process writes
  `<sessionDir>/replies/<sha256(inbound id) hex>.json` (mode 0600) containing exactly `{"id","text"}`.
  A reply is sent only if the file name hash matches its `id` and the id was a self trigger forwarded by
  this process in the last 15 minutes. It is sent once, prefixed with `Muster · ` (prefixed messages are
  never treated as triggers, which prevents loops), and always to the socket's verified own pn; the
  recipient is never taken from the file. The id is claimed durably in `<sessionDir>/self-claimed/`
  before sending. An error or timeout is not retried, and spool files are deleted after reading.
  The adapter itself opens no network routes, and no history is read.
- `"selfAutoReply": true` (requires `selfReply`; default off) plus `"replySecretFile": "/abs/path"` fills
  that queue automatically. The file must be a regular 0600 file holding this account's `reply_secret`
  (16+ chars), distinct from `secretFile` and its content. After the self trigger push is accepted (2xx),
  the listener POSTs `{"event_id": <id>}` to `/api/method/muster_enterprise.self_reply.reply` with headers
  `X-Muster-Account`, a fresh `X-Muster-Timestamp` (ms) and
  `X-Muster-Signature: v1=hex(HMAC-SHA256(reply key, "<timestamp>.<account>.<body>"))`.
  The response must be exactly `{"message": {"ok": true, "answer", "timestamp", "signature"}}` with
  `signature = v1=hex(HMAC-SHA256(reply key, "<timestamp>.<account>.<event id>.<answer>"))`, bound to the
  requested event id, and a timestamp no earlier than 60 s before the request, no later than 60 s ahead
  and under 5 minutes old. Redirects (never followed), non-JSON, extra fields, forged, tampered, stale or
  oversize answers are rejected and nothing is queued. Network errors and 429/502/503/504 are retried
  up to 3 times, each with a new timestamp and signature. Each event id is requested at most once per
  process and only while its pending marker exists; a verified answer is written atomically (0600, no
  overwrite) to the existing `replies/` queue, and then the adapter sends it only to the verified own pn.
  Answers are never logged.

## Opt-in

1. On the Frappe site, add `muster_whatsapp_events` to `site_config.json` with the account, scopes and
   participants (see `WHATSAPP_EVENTS.md`) and a shared secret.
2. Install pinned dependencies in this directory with `npm ci`, using a reviewed lockfile.
3. Write the same secret to a file with `chmod 600` permissions, then create `config.json`:
   ```json
   {"enabled": true, "endpoint": "https://<site>", "account": "<account-id>",
    "secretFile": "/abs/path/secret", "sessionDir": "/abs/path/whatsapp-watch-session",
    "scopes": {"<scope>": "<exact chat jid>"}, "participants": ["<sender jid>"]}
   ```
4. On the host's own console, run `WHATSAPP_WATCH_CONFIG=/abs/config.json node bin/whatsapp-watch.mjs pair`
   and scan the QR code with WhatsApp > Linked devices. This creates a new linked device and does not reuse
   the CLI gateway session.
5. Run it as a service with `node bin/whatsapp-watch.mjs run`, using the same env variable.

## Revoke

- Run `node bin/whatsapp-watch.mjs revoke` to log out the linked device and delete `sessionDir`. Alternatively,
  remove the device on the phone; the service will stop and delete its session.
- On the Frappe side, set `enabled: false` for the account or feature, or remove it, and rotate the secret.

## Dedicated-number group bot (separate, default off)

`bin/whatsapp-group-bot.mjs` (`src/group-bot.ts`) is a separate participant for a **dedicated** WhatsApp
number added to specific groups. It never runs in personal mode. It has its own command, config file
(`WHATSAPP_GROUP_BOT_CONFIG`), session directory and secret, and is not enabled anywhere by default. The
personal watcher refuses this profile, and the group bot refuses to share the personal watcher's config file.

Config (refused unless every check passes; unknown keys such as `selfChat`, `scopes` or `participants` are refused):

```json
{"enabled": true, "profile": "dedicated-group-bot", "endpoint": "https://<site>", "account": "<account-id>",
 "secretFile": "/abs/path/group-bot-secret", "sessionDir": "/abs/path/group-bot-session",
 "botJid": "<dedicated number>@s.whatsapp.net", "botLid": "<optional>@lid",
 "groups": ["<group id>@g.us"]}
```

- `endpoint` is a bare HTTPS origin (plain HTTP only for loopback). Posts go only to
  `<endpoint>/api/method/muster_enterprise.group_bot.receive` and redirects are refused.
- `secretFile` is mode 0600 with at least 16 characters. `sessionDir` is absolute and must not overlap
  `~/.muster/whatsapp`. An existing session paired to an account other than `botJid` is refused.
- `groups` is a non-empty explicit list of `@g.us` jids. Messages from other groups are dropped.

Identity: nothing is forwarded until the connection opens and the socket's own pn equals `botJid` (and own
lid equals `botLid` when set). `run` refuses a mismatched account; `pair` logs out and wipes a mismatched pairing.

Accepted only (anything else is dropped without a network call):

- Live `notify` upserts (no append/history), not `fromMe`, not broadcast, from an allowlisted group.
- A text message (`extendedTextMessage`) whose `contextInfo.mentionedJid` contains the authenticated bot's
  pn or lid. Typing "@bot" in the body is not a mention. Forwarded messages are dropped.
- Sent within the last 5 minutes (at most 1 minute in the future).
- Sender taken from `key.participant` (pn), or from `key.participantAlt` when the participant is a lid whose
  Baileys lid→pn mapping equals that alt. It is never taken from the body, and the bot itself is never a sender.

Push contract (body truncated to 4000 text characters, max 16 KiB):

```json
{"account": "<account>", "group": "<id>@g.us", "sender": "<digits>@s.whatsapp.net",
 "id": "<message id>", "text": "<text>", "created_ms": 1700000000000, "mentioned": true}
```

Headers: `X-Muster-Timestamp: <unix ms>` and `X-Muster-Signature: v1=<hex HMAC_SHA256(secret, "<ts>.<raw body>")>`.

Receipt: only if the response is HTTP 2xx JSON with `message.accepted === true` and `message.receipt === true`
(Frappe `{"message": {"accepted": true, "receipt": true}}`) does the bot send the hardcoded text `Your reply is in your private Muster Inbox.` to the same
group. Response text is never relayed and no other response field is used. Delivery is at most once:
`<sessionDir>/group-seen/<sha256(group\nid)>` is created exclusively and fsynced before the push (no repost after
a restart), and `<sessionDir>/group-receipts/<same>` is claimed before sending. A failed or timed-out send is not retried.

Commands (host console only for `pair`):

```sh
WHATSAPP_GROUP_BOT_CONFIG=/abs/group-bot.json node bin/whatsapp-group-bot.mjs pair    # link the dedicated number
WHATSAPP_GROUP_BOT_CONFIG=/abs/group-bot.json node bin/whatsapp-group-bot.mjs run
WHATSAPP_GROUP_BOT_CONFIG=/abs/group-bot.json node bin/whatsapp-group-bot.mjs revoke  # log out and delete sessionDir
```

The Frappe method `muster_enterprise.group_bot.receive` must verify the signature and timestamp and dedupe by
`(account, group, id)`. It is not part of this package. Note: the current Frappe `group_bot.py` whitelists
`push`, not `receive`; the two must agree before this is enabled.
