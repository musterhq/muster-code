# Scheduled wakes and event watches

The scheduler wakes employees in the background so their private Inbox can get read-only summaries of
new provider events. Nothing is sent, replied to, approved or changed in any provider.

## Controls
- `Muster Settings.allow_event_watch` and each workspace's `allow_event_watch` are both off by default.
  A `Muster Restriction` with `deny_event_watch` turns them off.
- **Muster Event Watch**: only a System Manager can create one. Each row sets one employee, one workspace,
  one service (`gmail`, `gchat` or `whatsapp`) and a required `scope`. The scope is a Gmail filter, a Chat
  space or a WhatsApp chat. Rows are disabled by default.
- Google Chat uses its own OAuth client: `muster_google_gchat_client_id` and `muster_google_gchat_client_secret`.
  The only scope is `chat.messages.readonly`. It needs `allow_gchat` on the site and workspace, and it is
  blocked by `deny_gchat`. Connections belong to exactly one employee.
- Mattermost mentions run through the existing `mattermost_inbox.run(user, workspace)` for every enabled
  **Muster Mattermost Mention** row.

## Acceptance cases
1. The scheduler runs `event_watch.dispatch` every 5 minutes. It queues no more than `MAX_JOBS`. Job IDs are
   unique for each kind, employee and workspace, and are deduplicated.
2. Eligible jobs take turns across runs, so one employee cannot starve another.
3. A provider or model failure never blocks the dispatcher. That job backs off exponentially and other jobs
   keep running.
4. Each job runs as the employee. The previous session user is restored, even after an error.
5. Before a poll, and both before and after `agent.answer`, the job checks again: enabled user, role on the
   OAuth client, site and workspace flags, service flag, `allow_inbox` and agent mode, agent profile, daily
   budget, an enabled watch with the same service and scope, and the reader's `eligible`.
6. Events from before opt-in are never read or summarised: `since_ms` is never earlier than `opted_in_ms`.
   Changing the service or scope, or re-enabling the watch, restarts from that moment.
7. Each event is stored at most once for each employee and workspace, using a request key built from the
   service, scope and event ID.
8. Event text is passed only as untrusted attachment JSON, under a fixed read-only prompt. Sender names are
   cleaned and email addresses are removed. Content is never logged.
9. Summaries go only to the assignee's Agent Inbox, under the conversation `event-<service>:<watch>`. They are never
   added to chat history.
10. If the service, the watch, or event watch is turned off, existing summaries disappear from the Inbox
    right away.
11. If a reader module is missing or broken, the job stores nothing and does not crash the dispatcher.

## WhatsApp eligibility and reply-only watches

- Personal and `self` WhatsApp watches need raw site+workspace WhatsApp (after deny rules, `allow_whatsapp_linked`) and the per-user event opt-in `allow_whatsapp_event` (a current linked device). No WhatsApp export mapping is needed.
- Group-JID watches are team watches: they need the `group_bot` reader, an approved, verified, unrevoked member binding and a live account that maps the group to the workspace. A personal linked device is neither needed nor sufficient. Revoking the binding or mapping hides the watch at once.
- `self` and group watches are reply-only: the scheduled summariser skips them, so only `self_reply`/`group_bot` answer them (deduplicated by request key before any model call).
- Each watch runs in isolation: a failing reader is rolled back and logged without content, other watches continue, and the job backs off.
- `@Muster` matches in any letter case.
