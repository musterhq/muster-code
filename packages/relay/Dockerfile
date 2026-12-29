FROM node:24-bookworm-slim
WORKDIR /opt/muster
COPY packages/server/src/net/ws.ts packages/server/src/net/ws.ts
COPY packages/relay/package.json packages/relay/package.json
COPY packages/relay/src/ packages/relay/src/
ENV MUSTER_RELAY_HOST=0.0.0.0 MUSTER_RELAY_PORT=7480 MUSTER_RELAY_TLS_CERT=/tls/fullchain.pem MUSTER_RELAY_TLS_KEY=/tls/privkey.pem
USER node
EXPOSE 7480
CMD ["node","--experimental-transform-types","packages/relay/src/main.ts"]
