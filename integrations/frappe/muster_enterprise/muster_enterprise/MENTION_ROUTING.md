# Mattermost @Muster routing

`mattermost_inbox.py` can route a Mattermost post that tags `@Muster`, or the workspace agent alias, to
exactly one employee's private Inbox. Routing is read-only. Muster sends GET requests only. It never posts,
replies, reacts, approves or changes anything in Mattermost.

## Prerequisites

All of the following must hold for the assignee on every run, and again after the model call:

- Muster Settings: `enabled`, `allow_agents`, `allow_mattermost` and `allow_mattermost_mentions` are on.
- The assignee is an enabled user (not `Guest` or `Administrator`), has an allowed OAuth Client role, belongs to
  the workspace and has opted in to Mattermost mentions there.
- The assignee has a connected Mattermost grant for that workspace that passes `providers._grant` verification.
- The channel is site-approved, selected for the workspace, joined by the assignee, and is an open (`O`) or
  private (`P`) team channel. Direct (`D`) and group (`G`) messages are never read.
- The workspace has enough daily model budget left.

## Site config

Set the `muster_mattermost_routing` key in `site_config.json`:

```json
{
  "muster_mattermost_routing": {
    "site_id": "<Muster Settings.site_id>",
    "workspaces": {
      "<Muster Workspace name>": [
        {
          "channel": "<26-char Mattermost channel id>",
          "assignee": "<Frappe user, e.g. buyer@example.com>",
          "mattermost_user": "<26-char Mattermost user id of the assignee's grant>",
          "muster_since": 1767225600000,
          "alias": "mira",
          "alias_since": 1767312000000
        }
      ]
    }
  }
}
```

The top-level object must contain only `site_id` and `workspaces`, and `site_id` must equal this site's
`Muster Settings.site_id`.

`channel`, `assignee`, `mattermost_user` and `muster_since` are required. No other fields are allowed except
`alias` and `alias_since`.

- `muster_since` / `alias_since` are positive integer epoch milliseconds, the time of the opt-in. Only posts
  created strictly after it are routed.
- `alias` is optional. The agent alias needs its own separate opt-in: `alias` and `alias_since` must both be set
  or both be omitted. `alias` must match `[a-z0-9._-]{1,64}`, must not be `muster`, must equal the workspace's
  `agent_name` (trimmed and lower-cased), and must not equal the assignee's Mattermost username.
- `mattermost_user` must equal the user id returned by `/api/v4/users/me` for the assignee's grant.

## Ambiguity rules

If any entry is invalid, or the config is ambiguous, **all routing on the site is disabled**. Muster does not
guess at partial routing. A config is ambiguous if:

- a channel appears more than once, in the same workspace or across workspaces (no fan-out of one tag to
  multiple employees or workspaces);
- an assignee has more than one entry in a workspace.

A route is also skipped while a real Mattermost account owns the handle `muster` or the alias, because a
tag would then also be a personal mention.

Routes apply only to their own workspace. An entry for another workspace or another site's `site_id` is ignored.

## What is routed

A post is routed only if it is all of the following:

- a normal post in the routed channel;
- written by a human (not `from_bot`, `from_webhook`, `from_oauth_app`, `from_plugin`, a bot account or a
  system message);
- not written by the assignee (this prevents self-trigger loops);
- created after the matching opt-in time;
- not already stored as the assignee's personal mention.

The post text goes to the model only as untrusted attached data under a fixed read-only prompt.
Each post is stored at most once, under a `MattermostRoute` request key bound to the site, assignee, workspace, post
and channel.

## No history replay

A per-employee cursor is kept in the `muster_mattermost_route_cursor` cache hash. It is tied to a fingerprint
of the route, the Mattermost account and the connection record. On first sight, and after any revoke,
reconnect, opt-out, ineligibility, routing change, leaving the channel or deselecting it, the cursor resets
to the newest existing post. Earlier posts are never processed. After the model call, everything is checked
again: the grant, eligibility, the route and fingerprint, channel approval and selection, membership, that the
post still exists and still tags Muster, the budget, and that the post is not a duplicate. If any check fails,
nothing is stored. If the model call fails, the post stays pending and the run stops at once, so no further
post in that run reaches the failing model; the scheduled job then backs off (5 minutes, doubling, at most
6 hours) before it retries.

## Scheduler

`event_watch.wake("mattermost", user, workspace)` calls `mattermost_inbox.run(user, workspace)`. `run` returns
the number of summaries stored. Any exception is caught there, rolled back and backed off. `check(workspace)`
runs the same path on demand, for the signed-in employee only.
