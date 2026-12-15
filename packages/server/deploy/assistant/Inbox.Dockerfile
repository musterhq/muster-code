FROM node:24-bookworm-slim
WORKDIR /watcher
RUN mkdir /inbox && chown 10001:10001 /inbox
COPY scripts/inbox-deps/package.json scripts/inbox-deps/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY scripts/assistant-inbox.mjs scripts/
COPY src/runtime/automations/assistant-inbox.ts src/runtime/automations/webhook.ts src/runtime/automations/x-poll.ts src/runtime/automations/outlook-poll.ts src/runtime/automations/atlassian-poll.ts src/runtime/automations/imap-poll.ts src/runtime/automations/mattermost-poll.ts src/runtime/automations/
COPY src/shared/assistant-monitoring.ts src/shared/
USER 10001:10001
CMD ["node","--experimental-transform-types","scripts/assistant-inbox.mjs","/config/watcher.json"]
