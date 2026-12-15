# Dedicated Muster host

This is a deployment template for an always-on Linux host with Docker Compose. Each instance runs the headless Muster Server and owns a separate persistent volume. No host folders, personal credentials or Docker socket are mounted. Local tests used a separate Node 24 test image with the built runtime and networking disabled. The production image and external host still need verification.

1. Build the repository's packages/server/Dockerfile from the repository root. Set MUSTER_IMAGE to the resulting tag.
2. Create a distinct owner password file outside the checkout. Make it readable by container UID 10001, keep it private and set MUSTER_PASSWORD_FILE to the absolute path.
3. Start one instance with `docker compose -p mira up -d --wait`. Use a unique project name, port and password file for each additional instance.
4. Open the loopback endpoint through a secure tunnel. Sign in as admin and configure only the provider and apps this assistant needs. Confirm that both the server and the provider can respond. Avoid exposing port 7470 directly.
5. Verify the instance with `docker compose -p mira ps`. Configure host monitoring for health, storage and provider failures. Test restart and missed triggers before relying on it.
6. Stop using `docker compose -p mira down`. Keep the state volume and back it up together with the encryption keys.

This is not a desktop session migration or a mobile pairing relay. A local laptop cannot execute scheduled work during sleep. The host must remain powered and connected.
