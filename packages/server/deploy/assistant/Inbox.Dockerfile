FROM node:24-bookworm-slim
WORKDIR /watcher
RUN mkdir /inbox && chown 10001:10001 /inbox
COPY scripts/assistant-inbox.mjs scripts/
COPY src/runtime/automations/assistant-inbox.ts src/runtime/automations/webhook.ts src/runtime/automations/x-poll.ts src/runtime/automations/
COPY src/shared/assistant-monitoring.ts src/shared/
USER 10001:10001
CMD ["node","--experimental-transform-types","scripts/assistant-inbox.mjs","/config/watcher.json"]
