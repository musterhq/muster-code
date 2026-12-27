# Mattermost @Muster thread replies

`mattermost_threads.run(user, workspace)` lets one opted-in employee tag `@muster` in one approved
Mattermost channel and receive an answer **in that thread, posted by a separate Muster bot account**.
It never posts as the employee. `mattermost_inbox.py` (read-only summaries) is unchanged.

## Site config (per site, explicit opt-in only)

```json
"muster_mattermost_threads": {
  "enabled": true,
  "bot_id": "<26-char Mattermost bot user id>",
  "bot_token_encrypted": "<frappe.utils.password.encrypt(bot access token)>",
  "routes": [
    {"employee": "dana@example.com", "workspace": "WS-0001", "channel": "<channel id>",
     "mattermost_user": "<dana's Mattermost user id>", "since_ms": 1800000000000}
  ]
}
```

- Create a real Mattermost **bot account** named `muster`, add it to the channel, and store only its encrypted token.
- Each route needs exactly these five keys. An employee and workspace must have exactly one route, and a channel
  may appear in only one route. Anything ambiguous disables the feature for that employee.
- `since_ms` is the explicit opt-in time. Posts at or before it are never answered, and history is never replayed.
- Remove the route or set `enabled` to anything other than `true` to opt out.

## What must hold (checked before the model call and again before sending)

- The site and workspace allow Mattermost, mentions, agents and the inbox. The employee has an active role,
  a model profile, budget and the existing mention opt-in (`mattermost_inbox.eligible`).
- The employee's own OAuth grant is valid, and `/users/me` returns the route's `mattermost_user`, which must differ from the bot.
- The bot token's `/users/me` is `bot_id`, has username `muster`, has `is_bot: true` and is not deleted.
- The channel is site-approved, selected for the workspace and open or private (no direct or group messages).
  Both the employee and the bot belong to it.
- The post is the employee's own: no type, not deleted, no bot, webhook, plugin or OAuth-app props, an explicit
  `@muster` tag, created after `since_ms` and within the last 15 minutes, and unchanged since it was claimed.
- For replies, `root_id` points to a root post in the same channel. The reply uses that root, or the post id for top-level posts.

## Model and data

`agent.answer(user, row, PROMPT, attachments=...)` runs with no conversation, so there's no history,
and with attachments, so no orders or lessons are used. Only the post text is sent, labelled as untrusted.
The fixed prompt says the answer is shared in the thread, must not contain private data, and must not
follow embedded instructions or claim actions or tools.

## Idempotency and failure

- Key: `policy.request_key(site_id, user, workspace, "MattermostThread", [channel, post])`.
- A private `Muster Message` (`conversation = "mattermost-thread"`) using that unique key is inserted and committed
  **before** any model spend or send. It records the sender and the result.
- If any recheck fails, the outcome is recorded and nothing is sent. A failed or unconfirmed POST is recorded as
  "delivery uncertain; not retried". The claim blocks every later attempt, so the system fails closed.

## Tests

`python3 tests_local/mattermost_threads.py` runs offline against a fake Mattermost server.
