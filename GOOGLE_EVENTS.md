# Google event readers

`muster_enterprise.google_events` reads recent Gmail and Google Chat events for one employee,
using only that employee's grant stored by `google.py` (`Muster Connection`, encrypted
`refresh_token`). There is no other token path and nothing is written to Google.

## Contract

- `eligible(user, workspace, service) -> bool`: use it both when showing the source and before ingestion.
  It makes no network calls and returns `False` instead of raising.
- `poll(user, workspace, service, scope, since_ms) -> list[dict]` returns plain dicts
  `{id, sender, text, created_ms, thread}`, newest first, with at most 20 items.
- `service` must be exactly `gmail` or `gchat` (lowercase).
- The worker must first call `frappe.set_user(user)`. No browser `Authorization` header is needed,
  but `user` must equal `frappe.session.user`. The caller cannot choose a different identity.

## Checks before every Google request and again before returning

- Muster Settings are enabled and the site tenant is unchanged.
- The session user matches `user`, is not Guest, and is enabled.
- The user still belongs to an enabled workspace where `allow_<service>` is set.
  Google Chat also needs `allow_gchat`, which stays absent until that config is wired.
- `google.configured(service)` is true and `google.SCOPES[service]` is the expected read-only scope.
- An active connection row exists for the same site, user, workspace and service, and it was issued to the
  current OAuth client. A grant is refused if it was revoked or disconnected during a poll, or if it belongs
  to another tenant or another OAuth client.

## Gmail

- Scope: `https://www.googleapis.com/auth/gmail.readonly` (already in `google.py`).
- `scope` is a single non-empty filter chosen by the user or admin, such as `label:vendors`.
  The limit is 200 printable characters and it may not contain `{}`.
- Endpoint: `GET https://gmail.googleapis.com/gmail/v1/users/me/messages`, called with
  `q="(<filter>) after:<seconds>"` and `maxResults=20`. It is followed by one metadata `GET` per id,
  using `format=metadata`, `metadataHeaders=From,Subject` and
  `fields=id,threadId,internalDate,snippet,payload/headers`. Message bodies and attachments are never fetched.
- `text` is `Subject — snippet`.

## Google Chat

- Required OAuth scope (read-only): `https://www.googleapis.com/auth/chat.messages.readonly`.
  Configure `muster_google_gchat_client_id`/`_secret`, then add `"gchat"` to `google.SCOPES`.
  This is wired separately. Until then, `eligible` is false and `poll` refuses.
- `scope` must be exactly `spaces/<id>`, set explicitly by the admin. Wildcards, DMs found by
  listing, and other chats are not supported.
- Endpoints: first `GET https://chat.googleapis.com/v1/spaces/<id>`, so a caller who is not a member
  gets a 403 and is refused. Then `GET .../spaces/<id>/messages` is called with `pageSize=20`,
  `orderBy="createTime desc"` and `filter=createTime > "<RFC3339>"`.
- Messages whose `name` falls outside the configured space are dropped.

## Replay and untrusted data

- `since_ms` must be an integer that is not in the future. It is clamped to no more than 7 days back,
  and events at or before it are dropped, as are events more than 5 minutes in the future.
- Ids must match strict patterns, and duplicate ids are dropped.
- Text is treated only as data. Control characters are removed. Sender is capped at 200 characters
  and text at 1000. Content is never logged, and Google error bodies are never shown.

## Acceptance cases (tests/google_events.py)

1. The Gmail request shape is checked: query, bounds, and metadata-only fields with no attachments.
2. The Google Chat request shape is checked: first-party URL, space check, filter, and a read-only scope.
3. Metadata is parsed into the contract dict.
4. Polling is refused when a grant is missing or revoked, including revocation mid-poll after the reads.
5. Polling is refused for another tenant, a changed OAuth client, another user, another workspace,
   or a removed service allowance.
6. Bad scope, service, or since values are refused before any network call.
7. Hostile text is neutralised, and hostile ids and foreign-space messages are dropped.
8. Replay bounds are enforced: old and future events are dropped and the window is clamped.
9. `eligible` returns false in every negative case and makes no network calls.
10. Google Chat is refused while `google.py` has no `gchat` scope.
