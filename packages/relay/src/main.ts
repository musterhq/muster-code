/** `npm start` in packages/relay: a standalone phone relay (#326). */
import {readFileSync} from 'node:fs';
import {startRelay} from './relay.ts';

const port = Number(process.env.MUSTER_RELAY_PORT ?? 7480);
const host = process.env.MUSTER_RELAY_HOST ?? '127.0.0.1';
const cert = process.env.MUSTER_RELAY_TLS_CERT, key = process.env.MUSTER_RELAY_TLS_KEY;
if (!!cert !== !!key) throw Error('Provide both a TLS certificate and key.');
const maxConnections=Number(process.env.MUSTER_RELAY_CONNECTIONS ?? 512);
const maxPhonesPerDesktop=Number(process.env.MUSTER_RELAY_PHONES ?? 16);
const tls = cert && key ? {cert: readFileSync(cert, 'utf8'), key: readFileSync(key, 'utf8')} : undefined;
const relay = await startRelay({host, port, maxConnections, maxPhonesPerDesktop, ...(tls ? {tls} : {}), log: line => console.log(`[relay] ${line}`)});
console.log(`[relay] listening on ${relay.url} (configure the reachable address in Phone settings)`);
const stop = () => { void relay.close().then(() => process.exit(0)); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
