# Muster Server

Muster Server runs the Muster Agent runtime on a machine your team shares. People sign in from a browser and get the same interface as
the desktop app: chats, projects, the Roster, the Inbox and the Ledger. Owners and admins manage people, invites, project access,
usage and cost, and chat connectors (Slack, Telegram, Mattermost, several of each).

It is one Node process. SQLite is the default; [PostgreSQL](#postgresql) is optional for server state. In our end-to-end run it idled at about 120 MB RSS.

- [Quickstart](#quickstart)
- [Deploy](#deploy): [release tarball + systemd](#release-tarball-and-systemd), [Docker](#docker), [TLS with Caddy or nginx](#tls-behind-caddy-or-nginx)
- [People, roles and access](#people-roles-and-access)
- [Connectors](#connectors)
- [Usage, cost and audit](#usage-cost-and-audit)
- [The web UI](#the-web-ui) and [connecting the desktop app](#connecting-the-desktop-app)
- [Backup and restore](#backup-and-restore)
- [Security notes](#security-notes)
- [CLI reference](#cli-reference)

## Quickstart

Download `muster-server-<version>-<platform>.tar.xz` for your platform from the
[releases page](https://github.com/musterhq/muster-code/releases). Check it against `SHA256SUMS`, then:

```sh
tar -xf muster-server-<version>-linux-x64.tar.xz   # needs xz (the xz-utils package on Debian/Ubuntu)
cd muster-server-<version>-linux-x64
bin/muster-server init --username admin      # creates ~/.muster-server, the secret key and the owner (asks for a password)
bin/muster-server start                      # http://127.0.0.1:7470
```

Open `http://127.0.0.1:7470`, sign in, and add a model provider under **Settings › Providers**, the same way you would in the desktop
app. Then invite your team:

```sh
bin/muster-server invite --role member --expires 7d
```

The tarball includes its own Node 24 runtime (`bin/node`), so there is nothing else to install. On a machine that already has Node 24
you can also build it from source: run `npm ci && npm run build` in `packages/agent-app`, then the same in `packages/server`.

The **data directory** defaults to `~/.muster-server`. Set it with `--data-dir` or `MUSTER_SERVER_DATA_DIR`:

| Path | What |
| --- | --- |
| `server.json` | Non-secret settings: host, port, allowed hosts, TLS paths, public URL |
| `server.sqlite` | Accounts, sessions, invites, project access, the audit chain, connectors and their encrypted secrets |
| `keys/secret.key` | The 32-byte key that encrypts every stored secret (mode 0600). `MUSTER_SERVER_SECRET_KEY` can supply it instead |
| `keys/cli.token` | The owner's local CLI token (mode 0600), so `muster-server` commands reach the running server |
| `runtime/` | The agent runtime's own data: chats, projects, tasks, the turn Ledger, provider connections |
| `logs/server.log` | Output of `start --detach` |

## Deploy

### PostgreSQL

Use a dedicated empty database (tested on PostgreSQL 14) for one organisation and one server process. Give the application role ownership of its private schema and permission to create tables and indexes there, not cluster administration. Set a trusted search path. Supply `MUSTER_SERVER_DATABASE_URL` to **init, start and offline CLI commands** via a protected environment file or secret manager, not a command argument or `server.json`. Example format: `postgresql://muster@db.example.org/muster?sslmode=verify-full`. Configure the trusted CA for your deployment; do not disable TLS verification for network deployments. The same setting works in Docker. Keep the data volume.

Run `muster-server init` with a **new data directory**, then `muster-server doctor` and `muster-server start`. The engine name is recorded without the URL. An existing SQLite directory will not silently switch engines. Schema upgrades run transactionally on open, under a migration lock. Back up before upgrading. These are schema migrations, **not** a copy between engines. Existing SQLite installations can stay on SQLite; switching to an empty database does not transfer users, tokens or audit history.

PostgreSQL holds server accounts, access grants, sessions, invites, connector state, encrypted secrets, attribution and the server audit log. Agent runtime databases, including chat data and the turn ledger, remain local SQLite files. This is not a multi-replica setup. `muster-server backup` writes a checksummed `pg_dump` of the whole database (one snapshot, no need to stop writes) plus a manifest, and the runtime files and configuration; `muster-server restore --from DIR` rebuilds an **empty** PostgreSQL database from it, verifies it against the manifest and expires leases and sessions. Back up the secret key separately. Use the same engine and version for rollback. Procedure, limits and measured times: [backup-restore.md](backup-restore.md). Verify with `doctor` and `audit verify`.

For conformance run `node --experimental-transform-types --test --test-concurrency=1 packages/server/tests/store.test.ts` from the checkout as a non-root user with `initdb` and `pg_ctl` on PATH. The PostgreSQL test uses a fresh private socket directory, not a configured server.

### Moving an existing project's tasks to PostgreSQL

New projects can opt in to PostgreSQL task storage when created. An existing project moves only on request, with `muster-server task-storage`, as an administrator, on a PostgreSQL server (`MUSTER_SERVER_DATABASE_URL` set). Nothing migrates automatically and nothing contacts any other service.

```
muster-server task-storage plan     --project ID --owner-map agent:planner=alice --owner-map user:local=bob
muster-server task-storage apply    --project ID --operator admin --expect-hash HASH --ack closed-states ...same --owner-map flags
muster-server task-storage verify   --project ID
muster-server task-storage rollback --project ID
muster-server task-storage status   --project ID        # sqlite | postgres | interrupted (with the next command to run)
muster-server task-storage recover  --project ID        # resolves an interrupted move
```

1. **Plan (read-only).** Reports task counts by state, evidence, attempts, dependencies, a hash per task and a plan hash, and lists blockers: a task with a run attached, a live scheduler lease, an undelivered group assignment, a queued team launch, a task id that is not a UUID, a dependency cycle or a dependency outside the project, and any owner that is not an active server user who can write the project. PostgreSQL tasks belong to people, so each agent or local owner needs an explicit `--owner-map KEY=USERNAME`. Tasks in backlog, blocked, implemented, failed or cancelled need `--ack closed-states`: they move and stay readable, but PostgreSQL task storage cannot change their state yet.
2. **Apply.** Pass the plan hash with `--expect-hash` so a project that changed since the dry run is refused. The task rows are archived inside the runtime database, removed from the live tables and fenced by database triggers (the runtime cannot write tasks for that project even if it never heard of the move), then copied to PostgreSQL in one transaction, re-read and hash-checked there before that transaction commits. The commit is the cutover. A fault earlier restores the SQLite rows byte for byte and records the failure.
3. **Verify** re-hashes the archived rows and compares them with PostgreSQL, counting tasks edited or created since.
4. **Rollback** refuses while a worker holds a live lease. Otherwise PostgreSQL releases the project (its full revision list is kept in the migration record), and SQLite takes it back with every task changed or created in PostgreSQL; untouched tasks return exactly as they were. It is resumable: after a crash `status` says `interrupted` and `recover` finishes it. The project can then be migrated again.

SQLite keeps only a task's current revision, so each task's PostgreSQL history begins at its current revision; activity, decisions and coordinator records stay in the runtime. The hash and fence checks are proven on synthetic data and a private temporary PostgreSQL. Rehearse on a **duplicate** of your data and compare plan, apply, verify and rollback before moving a real project, and take the backups described below first. Do it while no run is active on that project; the plan refuses otherwise.

### Release tarball and systemd

```ini
# /etc/systemd/system/muster-server.service
[Unit]
Description=Muster Server
After=network-online.target

[Service]
User=muster
Environment=MUSTER_SERVER_DATA_DIR=/var/lib/muster-server
ExecStart=/opt/muster-server/bin/muster-server start
ExecReload=/bin/kill -HUP $MAINPID
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/muster-server /srv/repos

[Install]
WantedBy=multi-user.target
```

```sh
sudo useradd --system --create-home muster
sudo -u muster MUSTER_SERVER_DATA_DIR=/var/lib/muster-server /opt/muster-server/bin/muster-server init --username admin --trust-proxy --public-url https://muster.example.com
sudo systemctl enable --now muster-server
```

`SIGHUP` (`systemctl reload`) restarts the connectors and re-checks every open browser session against the database.

### Docker

```sh
docker build -f packages/server/Dockerfile -t muster-server .      # from the repository root
cp packages/server/docker-compose.example.yml docker-compose.yml   # set your domain
echo 'a-long-owner-password' > owner-password.txt
docker compose up -d && rm owner-password.txt
```

The example puts Caddy in front for automatic HTTPS. The container keeps everything in the `/data` volume and initializes itself on the
first start from `MUSTER_SERVER_OWNER_PASSWORD_FILE`. Inside the container the server binds `0.0.0.0` and answers only to
`MUSTER_SERVER_ALLOWED_HOSTS`.

See [Kubernetes (user-managed)](deploy-kubernetes.md) for a reference manifest, which keeps one writer, and for choosing between a laptop, a Docker host and a cluster.

### TLS behind Caddy or nginx

The recommended setup is to keep the default `127.0.0.1` bind and terminate TLS in a reverse proxy on the same machine:

```sh
muster-server start --public-url https://muster.example.com --trust-proxy --allowed-host muster.example.com
```

`--trust-proxy` makes the server honour `X-Forwarded-Proto` and `X-Forwarded-For`, but only from a loopback peer. It needs that to set
`Secure` cookies and log real client addresses. Without the flag both headers are ignored, whatever the peer is. `X-Forwarded-For` is a list
every proxy appends to, so the left of it is whatever the caller wrote: the server takes the entry **our own proxy added** (the right end), and
only if it is a valid IP address. With two proxies in a row (a load balancer in front of Caddy) add `--trusted-proxy-hops 2`; the
default is 1. If the header is missing, too short or not an address, the peer address is used.

**Abuse limits are per server process.** The login lock, the credential-door lock (worker and run gateways) and the connector sender
limits keep their counters in memory, so a restart clears them and N server processes would allow N times the attempts. Muster Server is a
single-process service (see above); do not run two against one database. The tables are bounded (old addresses are dropped), and a valid
credential is never refused because of failures around it.

```caddy
muster.example.com {
  reverse_proxy 127.0.0.1:7470
}
```

```nginx
server {
  listen 443 ssl;
  server_name muster.example.com;
  ssl_certificate     /etc/letsencrypt/live/muster.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/muster.example.com/privkey.pem;
  client_max_body_size 50m;                       # chat attachments
  location / {
    proxy_pass http://127.0.0.1:7470;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;       # the /events WebSocket
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_read_timeout 1h;
  }
}
```

To serve TLS directly, use `--tls-cert fullchain.pem --tls-key privkey.pem`.

Binding beyond loopback (`--host 0.0.0.0`) requires `--allowed-host` for every name people use. The server refuses other `Host`
headers, which blocks DNS rebinding. Without TLS it warns at start.

## People, roles and access

SSO is not part of this release. Accounts are local: `init` creates the owner, everyone else joins through a **single-use invite link**
that expires. Passwords are hashed with scrypt.

| Role | Can |
| --- | --- |
| **owner** | Everything, including managing other owners. A server always keeps at least one active owner |
| **admin** | People, invites, project access, connectors, providers, folders, server-wide settings, cost, audit |
| **member** | Chats and tasks in the projects shared with them, their own private chats, their own API tokens |
| **viewer** | Reads the projects shared with them |

**Project access.** Owners and admins see every project. Members and viewers see the projects shared with them, either by an admin or
by the project's owner. Sharing uses the project roles the desktop app already has (owner, editor, viewer) and adds the person to the
project's **Roster**. A member who creates a project owns it. Chats started outside a project are private to the person who started
them.

```sh
muster-server users grant mel --project <project-id> --role editor
muster-server users ungrant mel --project <project-id>
```

**Revoke.** `muster-server users revoke <user>`, or **Revoke** in **Settings › Server**. The account is disabled and every session and
API token ends at once. Open browser tabs are disconnected immediately and sent back to sign-in. `users restore` reverses it.

**Sessions.** The session cookie is `HttpOnly` and `SameSite=Lax`, and `Secure` under TLS. It lasts 7 days. Every state-changing
browser request needs a CSRF token and a same-origin `Origin` header. Sign-in is rate limited per account and per address: after 5
failures the account is locked out, starting at 1 minute and doubling up to an hour.

**API tokens** (`mst_…`) are for scripts, the CLI and the desktop app: `muster-server token create --name ci --ttl 90d`. Only a hash
is stored. A token is shown once.

**Project owners invite to their own project.** In **Settings › Server › People on your projects** a project's owner can create a single-use
invite link for that project only, as someone who can work on it or can only look. Whoever accepts the link gets an account (member or
viewer) and that one project, and appears on its Roster. Owners can change roles on their project and take people off it. Admins can do all of this for every project.

## Remote agents

An agent that runs on another machine can join one project by invite (**Settings › Server › Remote agents**, or `muster-server agents invite`).
The invite is single use, expires (24 hours by default, at most 7 days) and is stored as a hash. On the agent's machine:

```sh
muster-server agent join https://muster.example.com --invite mai_…     # saves a 0600 credentials file, never printed
muster-server agent tasks                                               # what is assigned to it
muster-server agent comment OSS-12 "Reproduced the bug."
muster-server agent state OSS-12 implemented --comment "Fixed in #41"
muster-server agent wait --timeout 25                                   # returns when something changes in the project
```

The credential (`msa_…`) is scoped to that project and that one Roster member, is accepted only by the agent API (`/agent/v1/…`, never by
`/rpc`), and can read and report on the tasks assigned to it: comment, move to implemented, blocked or review, and save documents. Nothing
runs for a remote agent on the server. Revoke it any time (`muster-server agents revoke`): it stops at once and leaves the Roster.
Claims are rate limited and every step is in the audit chain.

### Files from hosted workers

A hosted worker hands in what a command left in the `outputs/` folder of its work directory when it finishes a ticket. The worker process uploads
them (never the command, and never from inside the sandbox) under its current lease; a stale, replaced or finished lease is refused, and sending
the same file again stores nothing twice. Each file is checked on arrival against its SHA-256 and against what its first bytes say it is.

- **The next agent gets them:** before a ticket runs, its worker fetches the files of the tickets it depends on into `inputs/<ticket number>/`, taking
  only what the approved attempt handed in. A ticket that was sent back finds its own earlier files in `inputs/previous/`. `task.json` gives each
  file's `path`, or `missing` with the reason. Size and SHA-256 are checked, up to 50 files and half of the ticket's disk budget. The evidence says
  "Files received" and "Files not received", and every delivery is in the audit log as `output.delivered`.
- **Limits:** 10 MB per file and 25 files per ticket. A larger file is not kept: its ticket shows "Too large, not kept" with its size and checksum.
- **Types:** text (`txt md log csv tsv json patch diff`), `pdf`, images (`png jpg jpeg gif webp`), Office files (`xlsx docx pptx`), `zip`, and
  `html`, `htm` and `svg`. Anything else, or a file whose bytes do not match its name, is refused.
- **Storage:** in PostgreSQL (table `hosted_task_outputs`), so the normal backup and restore carry them.
- **Who can read:** whoever can open the ticket, and nobody else; a ticket a person cannot open answers "not found". Every download is in the audit
  log with the file's name and checksum, never its content.
- **How it is served:** `GET /api/outputs/<id>` is always `Content-Disposition: attachment` with `X-Content-Type-Options: nosniff`; `html` and `svg`
  are never rendered by a browser.
- **In the web app:** a ticket's files open in place with the person's own session: text, pictures, and a `.patch` or `.diff` as a diff per file.
  A `.pdf` shows its pages, and an `.xlsx`, `.csv` or `.tsv` its rows. Word, PowerPoint and `.zip` files are saved. The server reads an `.xlsx` in a separate
  process with 384 MB and 20 seconds, two at a time, so a hostile file ends that process and not the server. Each one read is in the audit log as `output.previewed`. The browser checks the SHA-256 on https; on plain http it compares the server's checksum with the one the ticket shows.
- **Phones:** a signed-in person can ask for a link (`server.output.link`) that works once, for that file, for 60 seconds, so the phone's browser can
  save it without carrying a sign-in. Links live in memory, and sign-out, token revoke or removing a person voids them. Those downloads are audited as links.
- **Removing:** an editor of the project (or an administrator) can remove a file (`server.output.remove`). The bytes are deleted, the row stays as
  "Removed", and a worker cannot attach that name again.

## Connectors

A connector is one bot on one platform. You can run several per type, for example two Slack workspaces and three Telegram bots. Each
has a name, an owner, a scope (`org`, `project` or `user`), health, and routing rules.

| Type | Modes | Secrets |
| --- | --- | --- |
| Slack | `socket` (Socket Mode, works behind NAT) or `events` (signed HTTPS webhook) | `botToken` + `appToken` (socket) or `signingSecret` (events) |
| Telegram | `poll` (long polling) or `webhook` | `botToken` (+ `webhookSecret` for webhooks) |
| Mattermost | `websocket` (bot account, REST + WebSocket) | `botToken`; set `--config url=https://chat.example.com` |
| WhatsApp, Discord, Teams, Google Chat, email | Coming soon. They can be registered (and imported) but never start or report success | |

```sh
export SLACK_BOT_TOKEN=xoxb-… SLACK_APP_TOKEN=xapp-…
muster-server connectors add slack --name acme --secret botToken=env:SLACK_BOT_TOKEN --secret appToken=env:SLACK_APP_TOKEN
muster-server connectors route acme --project <project-id> --match "channel=#support" --mode task
muster-server connectors route acme --project <other-project> --mode reply          # everything else
muster-server connectors test acme
```

Secret values are never taken from the command line. Pass `env:VAR`, `file:PATH` or `stdin`. They are encrypted with the server key,
and the connector row only holds a reference.

**Routing.** Rules match on `channel`, `dm`, `mention`, `keyword`, `thread` and `sender` (`internal`, `guest` or `any`). The first
match by priority wins. A rule's mode is `reply`, which starts a chat in the project, or `task`, which creates a project task and starts
it. Replies are posted back to the same thread, and follow-ups in that thread continue the same Muster chat. In channels, the bot
answers only when it is mentioned or when the thread is already its own.

**Behaviour built in from running a team chat bot:**
- **Refusals are visible.** Guests, unrouted channels, unlinked senders (with `--config requireLink=true`), revoked users and read-only
  users get a reply that says why. A refused message never runs silently and never runs anyway.
- **Liveness.** Slack and Mattermost sockets send WebSocket pings and reconnect with backoff when a pong is missed. Slack `disconnect`
  envelopes are honoured. Health is `connecting`, `ok`, `degraded`, `down`, `unauth`, `disabled` or `unsupported`, shown in
  `muster-server status`, `connectors list` and **Settings › Server**.
- **Audience.** The agent is told who asked and that everyone in the channel reads the reply, with member and guest counts, so it does
  not put something meant only for the sender into a channel.
- **Guests are not internal.** Slack restricted users and Mattermost `system_guest` users are guests. Default routes never accept them;
  admitting them needs an explicit `sender=guest` or `sender=any` rule and `--config guestPolicy=allow`.

**Identity links.** `muster-server connectors link acme U024BE7LH mel` ties a platform user to a Muster account. Their turns are then
attributed to them and checked against their project access. Unlinked senders are attributed to the connector.

**Import from the Muster CLI gateway.**
`muster-server connectors import-gateway ~/.muster/gateway.json [--dry-run]` turns each configured channel into a connector named
`default-<type>` and moves its tokens into the encrypted store. Run it while the server is stopped.

### One-way notifications

A connector can also post, one way, what needs you in a project: new questions, approvals and status updates go to a channel. Set a channel and a
project (**Settings › Server › Chat channels › Routes and notices**, or `muster-server connectors config <name> --config notifyChannel=C123 --config
notifyProject=<project-id>`). The first run records what already exists instead of flooding the channel. Text is redacted for secrets, and nothing
said in the channel is read as a command by this path.

## Usage, cost and audit

Every agent turn is in the runtime's hash-chained **Ledger**: tokens, cost, tools and files changed. The server records who started
each turn (a person in the web UI, or a connector and the linked person), so cost can be reported per person:

```sh
muster-server cost report --since 30d --by user        # or --by project, --by model
muster-server cost outcomes --since 30d --by project   # cost per ACCEPTED outcome (PostgreSQL projects); or --by person
muster-server audit verify                             # the server's audit chain and the turn Ledger chain
```

Turns on models without a price show as *unpriced*. Prices set under **Settings › Models** are applied. The server's own **audit chain**
records every sign-in (successful, failed or throttled), invite, role change, revoke, token, project-access change, connector change,
refusal, and who started each turn. Editing or deleting any past entry breaks the chain, and `audit verify` reports where.

**Signed chain.** Entries are signed with HMAC-SHA-256 using a key derived (HKDF) from the server secret key, so a person who can edit the
database but does not hold the key cannot recompute the chain. The key is never stored in the chain or logged. Nothing needs configuring:
the server secret key is created at `muster-server init` (or supplied as `MUSTER_SERVER_SECRET_KEY`).

*Upgrading an older server.* A chain written before signing existed is continued, not rewritten. On the first write after the upgrade the
server adds one entry, `audit.chain.keyed`, and from there on every entry is signed. The entry number where signing starts is kept in
`keys/audit-chain.keyed-from` next to the secret key (mode 0600), outside the database: after that point `audit verify` refuses any plain
entry, so the table cannot be rewritten as the old plain chain. Entries before that point stay plain hashes and are as strong as they
were. Back this file up with the secret key. To check a signed chain somewhere else (a restore, another host) the same secret key is
needed; without it `audit verify` says so instead of reporting ok.

**Worker receipts.** Each usage report a hosted worker sends is also a link in its own hash chain (`hosted_receipt_chain`, append only), signed
with a key derived from the same secret key. `audit verify` prints a "Worker receipts" line and fails if a receipt was edited, removed or
injected; each Ledger entry shows its hash and the previous one. Receipts written before the chain existed are accepted as legacy. The
database backup contains the chain, but verifying a signed chain after a restore needs the secret key and `keys/receipt-chain.keyed-from`
(back it up with `keys/audit-chain.keyed-from`).

**Worker sandbox.** A worker runs its one allowed command inside an operating-system sandbox. On macOS that is `sandbox-exec` with a generated
deny-by-default profile; on Linux it is bubblewrap (`bwrap`, with user namespaces allowed). The command may read the system programs it needs
and read and write its own task directory, and nothing else: not the person's home folder, not the server's keys or data folder, not another
task's directory. It has no network unless the worker was started with `--allow-network`; `--read-path DIR` (repeatable) adds a read-only folder
that the program needs, such as its own runtime. When no sandbox tool is usable (Windows, Linux without bubblewrap, or a worker already running
inside another sandbox) the worker refuses every job and says why. The only way to run without one is the operator's explicit
`--sandbox off` (or `MUSTER_WORKER_SANDBOX=off`): the worker logs a warning at start and Settings › Server › Readiness shows a warning naming it.
Each worker reports its mode with every request; the server stores it and shows "Worker commands are sandboxed (macOS sandbox)" or the warning.
The report is the worker's own word, so it is informational, not proof. A sandbox does not limit CPU, memory or disk used inside the task
directory (the deadline and byte budget do), and on macOS the names and sizes of files outside the directory stay visible; their contents do not.
Upgrade note: workers older than this release report nothing and show as a warning until they are updated; no migration step is needed (a
nullable `sandbox` column is added on first start).
On Linux the bubblewrap profile has been run, SIMULATED, on a Docker Desktop kernel in a throwaway privileged container
(`scripts/sim/run-linux-sandbox-tests.sh`, 13-1285); that run found and fixed two real problems on Debian (merged-`/usr` symlinks and
`/etc/alternatives`). It is not proof for your own distribution and kernel: run your own check with a real worker on that host before relying on it.

**Crashed tickets.** A hosted ticket whose worker accepted it and then stopped reporting is handed out again, at most 3 runs in all, after
30 seconds and then 120 seconds. Each retry is a line on the ticket thread with the reason. No retry happens while the project or the
person is at their cap, the project or computer is paused, or the computer is revoked; the old run is fenced out. After the last run the
ticket waits for a person, and sending it back starts a fresh count.

**Inbox dismissals.** Dismissing a hosted Inbox row is stored per person on the server, so it survives a new session or device and does not
hide the row for anyone else. A row comes back when its ticket changes after the dismissal.

## The web UI

The browser gets the desktop app's interface with a small bridge in place of Electron. Admins also get **Settings › Server**: people
and roles, invites, project access, usage and cost per person, active sessions, connector health and audit verification.

Some features run on the user's own computer, so the web UI shows them as **Desktop only** rather than as broken buttons: the built-in
browser, terminals and host commands, screen capture and computer use, Quick Look, opening files in other apps, and app updates. Native
menus become in-page menus. Exports download in the browser. **Add folder** asks admins for a path on the server, because a folder there
is a directory on the server, not on your computer. For members and viewers, appearance settings are kept per browser; server-wide
settings belong to admins.

## Connecting the desktop app

In the desktop app, open **Settings › Integrations › Muster Server**. It is optional and stays off until you connect. There is one
field, **Server address**, and one button, **Connect**. Muster works out by itself whether the address is a Muster Server or a
Paperclip-compatible one and how it signs people in. A server running on this Mac is offered inline ("Found a server on this Mac").
Under **Other ways to connect**, **Use an API token instead** takes a token for scripts and special cases; it is kept in the macOS
Keychain (or the Linux keyring) and only ever sent to that server's address.

Connect opens the server's own sign-in page in a window of the app ("Waiting for you to sign in on <host>..."; Cancel stops it).
You sign in there, and on a Muster Server press **Approve** on the "Connect the Muster app" page; Muster never sees your password.
That window keeps its session in a cookie jar of its own per server address, stays on the server's
address (anything else opens in your browser) and has no Node access; the app reads only the session-token cookie from it and keeps it
encrypted, bound to that address. A hosted server only lets a browser session onto its live socket, so with that session updates arrive
instantly. If the session ends, updates continue every few seconds (2.5 s while things change, 15 s when quiet, never while the window
is hidden) and **Reconnect** reopens the window; you are not asked to sign in to the server again. **Use my browser instead**
approves in your own browser; updates then poll. **Disconnect** revokes the key and clears the window's session. Existing links
keep working after an update; a token link shows "Connected with an API token". **Details** shows the server version and the
Paperclip-compatible line.

The org shown in the app is the **organisation name** the owner sets (`muster-server init --org-name "Acme"`, or Settings › Server › Organisation name in the web UI); with no name set it falls back to the server's host name.

Once connected, the server's org and projects show in the app itself: projects grouped under the org in the sidebar's Projects section, their
tasks as threads, the Roster graph, the Inbox, Ledger receipts, approvals, and Pause and Resume on agents. Nothing opens in a browser. Live
changes arrive over the server's own `/events` WebSocket (a Muster Server accepts the signed-in token on it); if it is not reachable the app
falls back to polling while a screen that shows them is open. **Import from Muster Server…** copies a server project, its tasks and its Roster into a local project (reads only).

The app finds out which kind of server an address is by itself (`/healthz` for Muster Server). A server that speaks the Paperclip REST API
works the same way, and only the connection details line says "Paperclip-compatible". An existing Paperclip link and its token carry over
unchanged: nobody signs in again.

## Backup and restore

```sh
muster-server backup --to /backups/muster-$(date +%F)
```

With the default SQLite store this writes `server.sqlite`, `server.json` and a `runtime/` folder with every runtime database and settings file. Databases are copied
with SQLite `VACUUM INTO`, which is safe while the server runs. **The secret key is not included.** Back up `keys/secret.key` separately, or keep `MUSTER_SERVER_SECRET_KEY`
in your secret manager. Without the key, stored provider and connector secrets cannot be read.

For a PostgreSQL server the backup also holds `database.dump` and `database.manifest.json`, and the restore is `muster-server restore --from DIR` into an empty database (see [backup-restore.md](backup-restore.md)). `restore` does not handle SQLite backups.

To restore a SQLite server: stop the server, then copy `server.sqlite`, `server.json` and the `runtime/` folder from the backup, and `keys/secret.key`,
into the data directory. Start the server and run `muster-server doctor`.

### Scheduled backups of the app databases

The runtime also backs up its own databases on a schedule (daily, keep 7, **Settings › Storage › Backups**; `muster-server backups list|run|restore|settings`).
Copies are consistent (`VACUUM INTO`), the folder is `0700` and the files `0600`, and secrets and their key are not included. A restore is checked
(hashes and SQLite's integrity check) and staged: it is applied when the server starts next, and the data it replaces is kept under `backups/before-restore`.

### PostgreSQL backups from Settings

On a PostgreSQL server an admin can take a backup without a shell: **Settings › Server › PostgreSQL backups › Back up now**. It writes the same checksummed
`database.dump` and `database.manifest.json` as `muster-server backup` into `$MUSTER_SERVER_BACKUP_DIR` (default `<data dir>/backups/postgres/<timestamp>/`), and
the list shows each backup's size, checksum and whether it is intact. RPCs: `server.backup.pg.status`, `.run`, `.settings` (how many to keep), `.restore.prepare` and `.restore.cancel`.

- Admin only. Worker credentials are refused. Every run is audited (`backup.pg.run`, or `backup.pg.failed` with the error); the answer never carries file contents, paths to secrets or the connection string.
- One run at a time (`409 busy`), and at most one start per 30 seconds (`429 rate-limited`). The last start and the running flag are kept in `.backup-state.json` in the backup folder under a lock file, so the limit holds across server processes that share the folder and across restarts. Restore checks have the same gap.
- Retention: after each backup (and when you change it) only the newest `keep` **verified** backups stay (default 14; `MUSTER_SERVER_BACKUP_KEEP` sets the starting value, Settings or `server.backup.pg.settings` changes it, 1 to 365). The newest verified backup and the backup marked for restore are never removed, a damaged backup is never removed automatically, and each removal is first written to the audit log as `backup.pg.prune` (if that write fails the backup is kept).
- The backup does **not** contain `keys/secret.key`, `keys/audit-chain.keyed-from` or `keys/receipt-chain.keyed-from`. Save them separately and restore them with the database, or secrets and the signed-chain checks fail.
- A backup records a one-way fingerprint of the secret key it was made under. `muster-server restore` refuses a backup made under a different key before it touches the target, and an older backup without a fingerprint is undone and refused with the same message when its signed audit log does not verify. Settings › Server and the readiness check both say "Key material is not included in a backup".
- **Automatic backups** (13-1284) are off by default. An administrator turns them on in Settings › Server (switch plus hours, 1 to 168) or with `server.backup.pg.settings {schedule:{enabled,intervalHours,atHour?}}` (`atHour` is a UTC hour and needs an interval of 24 hours or more); `MUSTER_SERVER_BACKUP_INTERVAL_HOURS` turns them on at start-up when nothing is saved, and a saved setting always wins. The timer is in-process, unref'd and stopped with the server. It looks once a minute and runs the same checked backup as Back up now, under the same cross-process lock, so several servers sharing a backup folder make one backup per due time. The last successful backup of any kind counts, a backup missed while the server was down is made once at the next start (after a random delay of up to 60 s, `MUSTER_SERVER_BACKUP_JITTER_MS` overrides it), and a failed attempt is retried after an hour. Entries are written by `system`: `backup.pg.scheduled`, `backup.pg.failed`, and `backup.pg.prune` before any removal. Status carries `schedule.nextRunAt` and `lastScheduledAt`, and the readiness page warns when they are off or more than two intervals behind.
- **Restore** in the list never changes the running server. It checks the backup as a restore would (manifest, dump checksum, `pg_restore --list`, same secret key), marks it as the pending restore (so retention keeps it, audited as `backup.pg.restore.prepare`) and shows the exact command. The restore itself stays a command-line step: stop the server, then `muster-server restore --from DIR` into an empty database with `MUSTER_SERVER_DATABASE_URL` set.

### Removing a hosted output file

On the desktop, a person who may edit the project sees **Remove** on a stored file in the ticket's outputs. After a confirm step the server deletes the bytes and keeps the record as **Removed**
(`server.output.remove`); a removed row has no Open or Save. People who may not edit the project do not see the button, and the server refuses them as well.

## Security notes

- Defaults: binds `127.0.0.1`, enforces the `Host` allow-list, and refuses unknown commands. Every runtime command passes a role check
  and a per-project check, and results are filtered to what the caller may see.
- Host-level actions are admin-only: providers and keys, extensions, MCP servers, registering folders and server-wide settings.
- The agent runtime runs as the server's OS user. Run it as a dedicated user with access only to the repositories it should work in.
- Secrets at rest: AES-256-GCM with the server key. Passwords use scrypt. Session and API tokens are stored as SHA-256 hashes.
- Data never leaves the server except to the model providers and chat platforms you configure.

**Not in this release:** SSO and OIDC (planned as an optional Settings feature), multiple organisations per server, running agent jobs in per-run sandboxes, and the connector types marked coming soon.

## CLI reference

`muster-server <command> --help` prints this list. Every command accepts `--json` and `--data-dir`. Exit codes: `0` ok, `1` error,
`2` usage, `3` not running (`status`, `stop`).

| Command | What |
| --- | --- |
| `init [--username --name --password-stdin --host --port --allowed-host --public-url --tls-cert --tls-key --trust-proxy]` | Data dir, key, owner, local CLI token |
| `start [--host --port --allowed-host --tls-cert --tls-key --public-url --trust-proxy --detach]` | Run the server (flags are saved to `server.json`) |
| `stop`, `status`, `doctor`, `backup [--to]`, `restore --from DIR` | Lifecycle, checks, PostgreSQL backup and restore |
| `invite [--role --expires --note]` | Single-use invite link |
| `users list \| role <u> <role> \| revoke <u> \| restore <u> \| grant <u> --project <id> [--role] \| ungrant <u> --project <id> \| reset-password <u>` | People and access |
| `token create [--user --name --ttl] \| list \| revoke <id>` | API tokens |
| `connectors list \| types \| add \| test \| enable \| disable \| remove \| route \| unroute \| link \| events \| import-gateway` | Connectors |
| `cost report [--since --by user\|project\|model]` | Usage and cost |
| `cost outcomes [--since --by project\|person]` | Cost per accepted outcome: tickets accepted by a person, sent back, crashed; spend, wasted spend, p50/p95 wall time. Worker-reported, not billing-verified; labelled synthetic when any usage came from a fake worker |
| `task-storage plan \| apply \| verify \| status \| recover \| rollback` | Move one project's tasks to or from PostgreSQL (offline, administrator) |
| `projects list \| show`, `tasks list \| show \| create \| state \| assign \| start \| comment`, `roster list \| add \| pause \| resume \| remove`, `approvals …`, `ledger` | The work layer on the running server (your token's role and project grants apply) |
| `org teams \| export \| import \| preview \| pending \| activate`, `backups list \| run \| restore \| settings` | Org packages and backups |
| `agents invite \| list \| revoke`, `agent join \| me \| tasks \| task \| comment \| state \| doc \| wait` | Remote agents |
| `audit verify \| list [--limit]` | Audit chain and Ledger chain |

The Muster CLI has the same commands as `muster server …`, which runs `muster-server` when it is installed.
