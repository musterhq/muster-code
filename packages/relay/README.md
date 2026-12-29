# @muster/relay

The standalone relay for the Muster phone link (#326). It forwards end-to-end encrypted frames between a paired phone and a desktop
and never holds keys or reads content. See [docs/mobile/DESIGN.md](../../docs/mobile/DESIGN.md) §2 and §8.

This repository does not supply a public endpoint. Use a separate operator-controlled host for off-network access. The Frappe employee site is not a public relay. Personal pairing on the same Wi-Fi works without this service on clients with direct-only pairing support.

## Container deployment

Build from the repository root. The image uses Node 24, runs as a non-root user, and expects a TLS certificate and private key mounted read-only. Do not put key material in the image. Configure the hostname and TLS chain for the host you control. A phone and desktop must both reach the same instance. Do not put independent replicas behind a round-robin load balancer.

```sh
docker build -f packages/relay/Dockerfile -t muster-relay:local .
docker run -d --name muster-relay --restart unless-stopped --read-only --cap-drop ALL \
  --security-opt no-new-privileges --memory 256m --cpus 1 \
  -v /etc/muster/relay-tls:/tls:ro -p 443:7480 muster-relay:local
```

Mount fullchain.pem and privkey.pem readable by the container user. Use an HTTPS GET on /healthz to check for status 204. Enter the corresponding secure WebSocket origin in desktop Phone settings. New phones receive that address through the QR. Restart the container after rotating the certificate. The desktop and phone reconnect automatically after a short interruption.

The service defaults to 512 concurrent sockets and 16 phones per route. Override with MUSTER_RELAY_CONNECTIONS and MUSTER_RELAY_PHONES. These are admission limits, not throughput guarantees. Registration authenticates a route, not an organisation. Restrict ingress to intended clients and enforce connection and traffic limits upstream. Never log request paths containing route IDs. Keep the development recording option off.

## Local development

```sh
npm start                      # ws://127.0.0.1:7480
MUSTER_RELAY_TLS_CERT=cert.pem MUSTER_RELAY_TLS_KEY=key.pem MUSTER_RELAY_HOST=0.0.0.0 npm start   # wss:// on the network
```

Without a certificate the relay listens on loopback only, to sit behind a TLS tunnel or proxy (for example
`cloudflared tunnel --url http://localhost:7480`, which gives a free `https://….trycloudflare.com` address; use it as
`wss://….trycloudflare.com`). It refuses plain `ws://` on any other address, and the desktop and phone refuse `ws://`
relay addresses off the local network. Every socket is pinged every 25 s and dropped after a missed pong; a desktop
that does not register within 10 s is closed; messages larger than one Noise message (87,384 base64 characters) are refused.

A desktop registers its route by signing a fresh challenge with its Ed25519 route key; the route id is the hash of that public
key, so the relay never holds anything that would let it, or someone watching a `ws://` link, register the route itself.

`startRelay({test: true})` is for tests only: it records every forwarded payload in `frames` and honours `intercept` (change,
drop or duplicate a payload). Without the flag both are inert. The workflow tests in
`packages/agent-app/tests/mobile-326.test.ts` start it in-process.
