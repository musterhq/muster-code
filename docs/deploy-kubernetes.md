# Muster Server on Kubernetes (user-managed)

This is a **reference manifest**, not a managed service and not a high-availability design. One Muster Server owns one organisation. It runs as **one writer**: one pod, one data volume, one optional PostgreSQL database. Two server processes on the same volume or database would both own the runtime, the task queue and the lease table. Real failover needs durable ownership and shared worker orchestration that this release has not proven, so the manifest pins `replicas: 1`.

Nothing here creates infrastructure, contacts a cluster or sends a message. You apply it, to your own cluster, when you decide to.

## Which install do I want?

| Install | Use it for | Notes |
| --- | --- | --- |
| Standalone laptop (`muster-server start`) | One person or a trial | The process stops when the machine sleeps. Not a durable server. |
| Dedicated Docker host (`docker-compose.example.yml`) | A small team on one always-on machine | Caddy gives HTTPS. Back up the `/data` volume and the secret key. |
| User-managed Kubernetes (`packages/server/deploy/kubernetes/muster-server.yaml`) | A team that already runs a cluster | One StatefulSet replica, one `ReadWriteOnce` volume, an ingress with TLS. |

## Steps

1. Build and push the image from the repository root: `docker build -f packages/server/Dockerfile -t REGISTRY/muster-server:VERSION .`
2. Edit the placeholders in the manifest: image, host name (ConfigMap, ingress and TLS secret), storage size and the ingress namespace in the NetworkPolicy.
3. Create the secrets before the pod starts. Pass values from a file or your secret manager, never on a command line you keep in shell history:
   - `muster-server-owner`, key `password`: the first owner's password. Read once on the first start. Delete the secret afterwards.
   - `muster-server-database`, key `url` (optional): `postgresql://muster@db.example.org/muster?sslmode=verify-full`. See [PostgreSQL](server.md#postgresql). Use a dedicated empty database, one organisation per database.
   - `muster-server-tls`: your certificate, or let your issuer create it.
4. `kubectl apply -f packages/server/deploy/kubernetes/muster-server.yaml`
5. Check `kubectl -n muster rollout status statefulset/muster-server`, then open the public URL and sign in as the owner. `GET /healthz` is the readiness and liveness probe.

## Operating it

- **Stop and restart.** On SIGTERM the server closes sockets, stops connectors, disposes the runtime and exits within 15 seconds, so the 45 second termination grace period is enough. Work that was running is not resumed transparently; wait for active runs to finish before a planned restart. Queue draining is not verified in this release.
- **Backup.** Stop writes, then back up the volume (`muster-server backup` inside the pod, or a volume snapshot), the PostgreSQL database (`pg_dump -Fc`; the CLI reports `serverDatabaseIncluded: false`) and the **secret key separately** from both. Without the key, connector and provider secrets cannot be read after a restore.
- **Restore.** Restore into an empty volume and an empty database, with the same engine version, before the first start. Then run `muster-server doctor` and `muster-server audit verify`.
- **Upgrade and rollback.** Roll the image tag forward with a backup taken first. To roll back, restore the backup that matches the older version. Do not point an older server at data written by a newer one without that restore.
- **Network.** The NetworkPolicy admits only the ingress controller. Egress is left open because agents call model providers and connectors; restrict it to your own policy.
- **Secrets in the image or manifest.** There are none. The secret key lives in the data volume (or `MUSTER_SERVER_SECRET_KEY` from a secret).

## What has and has not been checked

The manifest parses as YAML and keeps `replicas: 1`, the `/healthz` probe and the volume the Docker image documents. It has **not** been applied to a cluster, and the image has not been built or run under Kubernetes by this change. An isolated dry run on a throwaway cluster, covering HTTPS, startup checks, migrations, protected storage, key backup, restore, monitoring, graceful stop and rollback, is still required before relying on it. Verify the same account from web and mobile as part of that run.
