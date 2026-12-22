import type http from 'node:http';
import { PolicyError } from './policy.ts';
import type { HostedWorkers } from './store/hosted-workers.ts';

/**
 * POST /worker/v1/rpc: the only door a worker credential opens. It reads the Authorization bearer header and nothing else (no
 * cookies, no client-supplied identity, no source-address trust), and passes the command to HostedWorkers.handle, which accepts
 * claim, ack, heartbeat and complete on scoped tasks and refuses everything else. A worker token is not accepted by /rpc.
 */
const MAX_BODY = 256 * 1024;
const send = (res: http.ServerResponse, status: number, body: unknown) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text) });
  res.end(text);
};

export async function workerGateway(workers: HostedWorkers | undefined, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  try {
    if (!workers) return send(res, 404, { ok: false, error: 'Workers need PostgreSQL task storage.', code: 'unsupported' });
    if (req.method !== 'POST' || new URL(req.url ?? '/', 'http://local').pathname !== '/worker/v1/rpc') return send(res, 404, { ok: false, error: 'Not found.', code: 'not-found' });
    const auth = req.headers.authorization;
    const principal = typeof auth === 'string' && /^Bearer\s+/i.test(auth) ? await workers.authenticate(auth.replace(/^Bearer\s+/i, '').trim()) : null;
    if (!principal) return send(res, 401, { ok: false, error: 'Worker credential is not valid.', code: 'auth' });
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new PolicyError('Send JSON.', 415, 'bad-input');
    let size = 0; const chunks: Buffer[] = [];
    for await (const chunk of req) { size += (chunk as Buffer).length; if (size > MAX_BODY) throw new PolicyError('Request body too large.', 413, 'too-large'); chunks.push(chunk as Buffer); }
    let body: { command?: unknown; input?: unknown };
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new PolicyError('Invalid JSON.', 400, 'bad-input'); }
    const value = await workers.handle(principal, body?.command, body?.input);
    return send(res, 200, { ok: true, value });
  } catch (error) {
    if (error instanceof PolicyError) return send(res, error.status, { ok: false, error: error.message, code: error.code });
    // Never echo driver or stack details to a worker.
    return send(res, 500, { ok: false, error: 'Worker request failed.', code: 'internal' });
  }
}
