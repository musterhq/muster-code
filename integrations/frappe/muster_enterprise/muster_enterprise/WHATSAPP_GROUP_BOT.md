# WhatsApp group participant (dedicated organisation number)

Muster can take part in allowlisted WhatsApp groups through **one dedicated organisation number**. It
never uses an employee's personal number. When a mapped employee explicitly mentions the bot, Muster
answers read-only, as that employee and only from their own authorised context. The answer goes to
that employee's **private** Muster Inbox. The group only ever sees one constant line:

> Your reply is in your private Muster Inbox.

Frappe never connects to WhatsApp. The organisation's linked gateway posts signed mentions to Frappe.
It posts the constant line to the group only when Frappe returns a receipt. **Live mode is off by
default**: nothing is accepted unless the site config sets both `enabled` and `live` to `true`.

Code: `group_bot.py`. DocType: `Muster WhatsApp Group Member`. Tests: `tests_local/group_bot.py`.

## 1. Site config (`site_config.json`, per site, never served)

```json
"muster_whatsapp_group_bot": {
  "enabled": true,
  "live": false,
  "window_ms": 120000,
  "accounts": {
    "org": {
      "enabled": true,
      "secret": "<random, >=16 chars, unique to this account>",
      "bot_jid": "15550009999@s.whatsapp.net",
      "groups": {"120363000000000001@g.us": "<Muster Workspace>"}
    }
  }
}
```

- The bot is off unless `enabled` and `live` are both exactly `true`. Leave `live: false` until the
  bindings and watches below are in place.
- You can use `secret_encrypted` (Frappe `encrypt()` output) instead of `secret`. An account is refused
  if its secret is shorter than 16 characters or equals the `muster_whatsapp_events` secret or
  another account's secret.
- Each group maps to exactly one workspace. Unlisted groups are refused.
- `window_ms` is the signature freshness window. It defaults to 120 s and is capped at 600 s.
- Config is read from the current site's `frappe.conf` only, so every site has its own accounts,
  secrets and groups.

## 2. Admin binding (System Manager)

Create a **Muster WhatsApp Group Member** for each employee who may use the bot in a group:
employee, workspace, account, `group_jid` (digits@g.us) and `sender_jid` (digits@s.whatsapp.net).

1. Save the record. A new binding is never approved on its first save.
2. Confirm out of band that the number really belongs to the employee, then tick **verified**.
3. Tick **approved** and save again. `approved_by` and `approved_ms` are recorded.
4. If any of employee, workspace, account, group or number changes, verification and approval are
   cleared. Ticking **revoked** or clearing **verified** clears approval at once.
5. A number cannot be bound twice in one group, or to two unrevoked employees on the same account.

## 3. Employee opt-in

The employee also needs one enabled **Muster Event Watch** with service `whatsapp`, their workspace
and scope set to the exact group JID. Opting in stamps `opted_in_ms`. Mentions created before both
`opted_in_ms` and `approved_ms` are refused. The existing Event Watch gates also apply: site and
workspace `allow_event_watch`/`allow_whatsapp`, Inbox, agent profile, OAuth role and daily budget.

## 4. Protocol (gateway -> `muster_enterprise.group_bot.receive`)

- `POST` the raw JSON body with headers `X-Muster-Timestamp: <unix ms>` and
  `X-Muster-Signature: v1=<hex HMAC_SHA256(account secret, "<timestamp>.<raw body>")>`.
- The body has exactly these keys:
  `{"account","group","sender","id","text","created_ms","mentioned":true}`. `sender` and `group`
  are the numeric JIDs reported by the gateway. `mentioned` must be the gateway's own mention
  metadata for the bot, and `text` must start with `@Muster` or `@<bot number>`.
- Responses:
  - `{"accepted": true, "receipt": true}`: a new private answer was stored. The gateway may now
    post the constant line to the group, and nothing else.
  - `{"accepted": true}`: duplicate. Post nothing.
  - `PermissionError("Request refused")`: any refusal. It carries no detail, and the gateway posts
    nothing.

## 5. What is refused (no detail, no answer, no group post)

- Live off or config missing.
- Signature that is bad, missing, stale or from the wrong secret.
- Unknown or disabled account, or a group that is not allowlisted.
- Extra or missing keys, `mentioned` not `true`, a non-numeric sender, or the bot's own number.
- A sender with no binding, or a binding that is unverified, unapproved, revoked, ambiguous or for
  another workspace.
- No watch, or a message older than opt-in or approval, or more than 10 minutes old.
- No leading mention, an empty or over-long question, or control characters.
- Unsupported requests: actions (send, post, approve, delete, schedule and similar), questions about
  the group or chat or other people's messages, links, and @-mentions of other numbers.
- Role, budget, workspace or binding checks that fail before the model runs. These checks run
  again after the model call, before anything is stored.

## 6. How an answer is produced

The sender is resolved on every message from the gateway's JID. Muster never asks the sender for
anything. The request runs as that employee through `agent.answer` with a fixed read-only prompt, no
tools and no prior conversation. The question is passed only as untrusted attachment data. The
answer is stored with `Agent` visibility in conversation `event-whatsapp:<watch name>`, which only
that employee can see through `event_watch.visible`. Dedup uses the Muster Message `request_key` and
an O_EXCL claim file under `<site>/private/whatsapp_group_bot/`. If the model call fails, the claim is
released so a retry can succeed. Message text is never logged.

## Limits

- Mention verification trusts the linked gateway's `mentioned` flag and the leading `@` text.
  Frappe cannot inspect WhatsApp itself.
- The unsupported-request filter is a heuristic, not a classifier. The read-only prompt, the
  authorisation checks and storing answers only in the private Inbox are the real safeguards.
- Frappe never sends to WhatsApp. Posting the constant line is the gateway's job, and only on a
  receipt.
- The new DocType needs `bench migrate`. No hooks or patches were added.
- Tested only with mocks. No real gateway, group or account was used.

## WhatsApp eligibility and reply-only watches

- Personal and `self` WhatsApp watches need raw site+workspace WhatsApp (after deny rules, `allow_whatsapp_linked`) and the per-user event opt-in `allow_whatsapp_event` (a current linked device). No WhatsApp export mapping is needed.
- Group-JID watches are team watches: they need the `group_bot` reader, an approved, verified, unrevoked member binding and a live account that maps the group to the workspace. A personal linked device is neither needed nor sufficient. Revoking the binding or mapping hides the watch at once.
- `self` and group watches are reply-only: the scheduled summariser skips them, so only `self_reply`/`group_bot` answer them (deduplicated by request key before any model call).
- Each watch runs in isolation: a failing reader is rolled back and logged without content, other watches continue, and the job backs off.
- `@Muster` matches in any letter case.
