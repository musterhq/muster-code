# Backing up and restoring a hosted (PostgreSQL) Muster server

Status: rehearsed on a private temporary PostgreSQL 14 with synthetic data. Not yet rehearsed on a production database, a managed PostgreSQL service or a second host.

## What a backup covers

`muster-server backup --to DIR` with `MUSTER_SERVER_DATABASE_URL` set writes:

| File | What it is |
|---|---|
| `database.dump` | `pg_dump --format=custom` of **every table in the `public` schema** of the server database (a table added later is covered without a list to update). |
| `database.manifest.json` | Format, time, Muster and schema version, dump size and SHA-256, row count per table, content hashes of task history and cost rows, audit entry count and head, and its own checksum. |
| `server.json` | Server settings (no connection string). |
| `runtime/*.json`, `runtime/*.sqlite` | The desktop runtime files the server hosts (copied as before). |

In the database that means: users, sessions, API tokens, invites, project access, the hash-chained audit log, encrypted secrets, connectors and their events, and every `hosted_task_*` table (organisation, projects, intents, immutable history, leases, derived latest view, cost rows, migration records) and `hosted_workers`.

* **One snapshot.** The manifest and `pg_dump` read the same exported REPEATABLE READ snapshot. Writers do not have to stop, and a row written during the backup is either in both or in neither (test 13-1235A).
* **No plaintext credentials.** Session, API token, invite and worker keys are stored as SHA-256 hashes; provider and connector secrets are encrypted with a key that is **not** in the database. The test reads the dump as SQL and searches it for each plaintext key.
* Files are `0600` in a `0700` directory. Treat the backup as private as the database: it holds every ticket, finding and audit entry.
* The connection password is passed to `pg_dump`/`pg_restore` through the environment, never on a command line.

## What it does not cover (read this)

* **The secret key** (`keys/secret.key` or `MUSTER_SERVER_SECRET_KEY`). Without it the `secrets` table cannot be read. Back it up separately.
* **Desktop runtime databases** (chats, the turn Ledger, project rows, coordinator records, decisions that stayed in the runtime). The `runtime/*.sqlite` files are copied by the older file backup; they are not part of the PostgreSQL snapshot, so database and runtime files are **not one consistent point in time**. A hosted project's tickets are in PostgreSQL but the project row itself is in the runtime: restore both from the same backup run.
* **Hindsight memory** stores and any object or file storage outside PostgreSQL.
* **Continuous protection.** There is no WAL archiving or point-in-time recovery. RPO is the time since the last backup you took; schedule it.
* **SQLite servers.** `muster-server restore` rebuilds PostgreSQL servers only. A SQLite server is restored by copying the files back (see `docs/server.md`).
* **Creating the database or role.** An administrator creates the empty target database.

## Restore

```sh
# 1. new host or new empty database, same PostgreSQL major version; secret key already in place
export MUSTER_SERVER_DATABASE_URL=postgresql://…/muster_restored
# 2. data directory configured for PostgreSQL (restore copies server.json from the backup if there is none)
muster-server restore --from /backups/muster-2026-12-22 [--keep-sessions]
# 3. start and check
muster-server start && muster-server doctor && muster-server audit verify
```

Restore works in this order and stops at the first failure:

1. The manifest's own checksum, the dump's size and SHA-256 and the dump's table of contents are checked. A missing manifest, a truncated or altered dump or an edited manifest is refused **before the target is touched**.
2. The target must have **no tables**. It never merges into, or replaces, an organisation.
3. `pg_restore --single-transaction --exit-on-error`: all of it or none of it.
4. Every table's row count, the task-history and cost-row content hashes and the audit head are compared with the manifest, and the audit hash chain is verified. A mismatch clears what was restored (the target had no tables before) and fails.
5. Only then does restore make the server safe to start:
   * **Every live lease is expired.** A restored lease must not look as if a worker is still running it. Heartbeat and complete on it are refused with 409; nothing is replayed. An acknowledged lease that is expired cannot be re-claimed by the existing lease rules, so that ticket needs a person to send it back (existing behaviour, not changed here).
   * **Every session is revoked** (people sign in again with their password) unless `--keep-sessions` is given.
   * One `server.restore` entry is appended to the audit chain with the counts above.

## Things a restore cannot know

* **Revocations after the backup come back.** A worker key or API token revoked after the backup was taken is valid again after a restore, because the backup does not contain the future. The command prints how many worker keys and API tokens are valid; revoke the ones that should not be (`muster-server worker revoke`, `token revoke`) before starting the server to the network.
* People removed or demoted after the backup come back as they were.
* The manifest checksum catches accidents and hand edits. It is not a signature: someone who can rewrite both the dump and the manifest can produce a consistent forgery. Keep backups where only administrators can write.

## Measured on synthetic data (a laptop, local socket, PostgreSQL 14)

These say the procedure works and how its cost scales roughly. They are **not** capacity or recovery-time claims for a production database.

| Database | Backup | Restore + verify | Dump size |
|---|---|---|---|
| Finance rehearsal: 3 tickets accepted, 8 cost rows, 2 workers, a small audit chain | ~0.1 s | ~0.07 s | 60 KB |
| 3,000 tickets (≈200 B titles) + 20,000 audit entries | 0.19 s | 0.26 s | 1.5 MB |

RTO for a real incident is dominated by getting a host, the key and the database ready, then the restore itself, then revoking credentials revoked after the backup. RPO equals your backup interval.

## Rehearse before you rely on it

Every quarter and after every upgrade: back up, restore into an empty database on another host, run `doctor` and `audit verify`, open the restored server with a test account, and check that one known ticket (for example the finance 50 ordered / 46 received / 4 outstanding finding) shows the same evidence and the same reviewer.
