# Dedicated Muster host

This is a deployment template for an always-on Linux host with Docker Compose. Each instance runs the headless Muster Server and owns a separate persistent volume. No host folders, personal credentials or Docker socket are mounted. A local test of the repository Dockerfile verified web login, assistant history, pending review across restart and mobile token revocation. A hosted installation needs its own domain, provider access and backups.

1. Build the repository's packages/server/Dockerfile from the repository root. Set MUSTER_IMAGE to the resulting tag.
2. Create a distinct owner password file outside the checkout. Make it readable by container UID 10001, keep it private and set MUSTER_PASSWORD_FILE to the absolute path.
3. Start one instance with `docker compose -p mira up -d --wait`. Use a unique project name, port and password file for each additional instance.
4. Open the loopback endpoint through a secure tunnel. Sign in as admin and configure only the provider and apps this assistant needs. Confirm that both the server and the provider can respond. Avoid exposing port 7470 directly.
5. Verify the instance with `docker compose -p mira ps`. Configure host monitoring for health, storage and provider failures. Test restart and missed triggers before relying on it.
6. Stop using `docker compose -p mira down`. Keep the state volume and back it up together with the encryption keys.

This is not a desktop session migration or a mobile pairing relay. A local laptop cannot execute scheduled work during sleep. The host must remain powered and connected.

## One server for web and mobile

Use the [HTTPS Compose example](../../docker-compose.example.yml) for a public domain. Use that file instead of the loopback-only Compose example above. The account, assistant conversations and scheduled work live on the server.

1. Point the chosen DNS name at the dedicated host. Allow HTTPS and the HTTP certificate challenge on ports 443 and 80. Keep the database, the internal application port and the automation listener private.
2. From the repository root build the server and prepare a private deployment directory.

   ```sh
   docker build -f packages/server/Dockerfile -t muster-server .
   mkdir -m 700 -p "$HOME/muster-host"
   cp packages/server/docker-compose.example.yml "$HOME/muster-host/compose.yaml"
   cd "$HOME/muster-host"
   ```

3. In compose.yaml replace every occurrence of muster.example.com with your domain. On first installation generate a unique password, store it in a password manager and ensure the mounted secret is readable by UID 10001. Do not overwrite an existing installation's secret.

   ```sh
   (umask 077 && set -C && openssl rand -hex 32 > owner-password.txt)
   sudo chown 10001:10001 owner-password.txt
   docker compose up -d --wait
   docker compose ps
   ```

4. Sign in to the HTTPS site as admin, connect a provider and create a named assistant. Invite each additional person with their own account. Keep the owner secret out of mobile builds.
5. On the phone choose **Sign in to server** on the pairing screen or under **Settings → Hosted workspace**. Use the same HTTPS address and your own server credentials. Open the existing assistant and send a follow-up. Check the web thread for the same message. A phone without a paired desktop opens the saved server session at launch. Sign out to revoke this device's token. If offline, revoke the token separately on the server.
6. Restart the server and confirm the thread returns. Back up the persistent data volume and encryption keys together before upgrades. The host must stay powered on. Native hosted chats currently support assistant messages. Desktop control and paired approval decisions still use the separate desktop link.

## Optional dedicated inbox worker

For the private single-assistant template, provide a directory readable by UID 10001 containing watcher.json and its separate token and hook files. Use the [inbox configuration](../../../agent-app/scripts/assistant-inbox.md) with database path /inbox/events.sqlite and secret paths beneath /config. Use only a matching, approval-gated assistant webhook. The worker shares the server's network namespace to reach loopback, with its own persistent volume and no Docker socket. Set MUSTER_INBOX_CONFIG to the absolute configuration directory along with the variables above.

```sh
docker compose -p mira -f compose.yaml -f inbox.yaml up --build -d --wait
```

This worker bundles Gmail and X polling and local HTTP listeners. Personal WhatsApp needs the additional linked-device gateway and session files. Browser handoff needs the extension and a local route to the listener. No external ingress or personal credentials are provisioned by Compose.
