# WhatsApp selected-chat events (read-only)

Gateway-pushed, site-private spool of messages from explicitly selected WhatsApp chats of the
already-linked gateway account. Muster never logs in, sends, replies, exports or reads the gateway's
credential store. Disabled unless `muster_whatsapp_events` exists in `site_config.json`.

## Configuration (site_config.json, protected, never served)

```json
"muster_whatsapp_events": {
  "enabled": true,
  "secret": "<shared HMAC key>",            // or "secret_encrypted": "<frappe encrypt() output>"
  "window_ms": 300000,
  "accounts": {
    "<account-id>": {
      "enabled": true, "user": "<frappe user>", "workspace": "<Muster Workspace>",
      "service": "whatsapp",
      "scopes": {"<scope>": "<exact chat jid>"},
      "participants": {"<sender jid>": "<display label>"}
    }
  }
}
```

One account maps to exactly one user + workspace. Several accounts for the same user + workspace
are refused as ambiguous.

## Push format (gateway -> `muster_enterprise.whatsapp_events.push`)

- `POST` raw JSON body; headers `X-Muster-Timestamp: <unix ms>`, `X-Muster-Signature: v1=<hex>`
  where hex = `HMAC_SHA256(secret, "<timestamp>.<raw body>")`.
- Body: `{"account", "scope", "chat", "id", "sender", "text", "created_ms"}`.
- Accepted only if: configured+enabled, signature valid (constant-time), timestamp within
  `window_ms`, account enabled, `scope` mapped and `chat` equals its jid exactly, `sender` in
  `participants`, `id` matches `[A-Za-z0-9._:-]{1,128}`, text is a non-empty string (truncated to 4000).
- Duplicate `id` within a scope is a no-op (dedup); replays outside the window are refused.
- Stored at `<site>/private/whatsapp_events/<sha256(site|user|workspace|service|scope)>/<sha256(id)>.json`.
  Message text is never logged.

## Read API (current Frappe session only; identity is server-assigned)

- `eligible(user, workspace, service) -> bool`
- `poll(user, workspace, service, scope, since_ms) -> [{id, sender, text, created_ms, thread}]`,
  `thread` = exact chat jid, sender = mapped label, ascending, at most 100, `created_ms > since_ms`.

## Acceptance cases

1. Signed, mapped event is accepted and returned by `poll` to the mapped user with exact chat id.
2. Duplicate id is stored once.
3. Refused: feature absent/disabled, missing/bad signature, stale or future timestamp, unknown
   account, disabled account, unmapped scope, chat mismatch, unknown participant, malformed id/text.
4. Refused reads: Guest, Administrator, another user's name, disabled user, wrong service,
   workspace not mapped, ambiguous mapping, unmapped scope -> `eligible` False / `poll` raises.
5. Scopes and users are isolated: one user's poll never sees another scope's or user's events.
6. No message text appears in logs.
