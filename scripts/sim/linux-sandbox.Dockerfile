# SIMULATED Linux host for the worker OS sandbox (13-1285). A throwaway Debian container with a real bubblewrap, a real /usr/bin/nc
# and an unprivileged user, so the real packages/server/src/worker/sandbox.ts runs against a real Linux kernel's namespaces.
# It is not one of the operator's own Linux hosts: see the "Known gaps" of each 13-1285 case.
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends bubblewrap netcat-openbsd ca-certificates \
 && rm -rf /var/lib/apt/lists/* && mkdir -p /work && chown node:node /work
USER node
WORKDIR /work
