import type http from 'node:http';
import { PolicyError } from './policy.ts';
import type { HostedWorkers } from './store/hosted-workers.ts';
import type { CredentialDoorGuard } from './abuse-guard.ts';
import type { Principal } from './auth/accounts.ts';
import { MAX_OUTPUT_BYTES, type HostedFile } from './store/hosted-outputs.ts';

/**
 * POST /worker/v1/rpc: the only door a worker credential opens. It reads the Authorization bearer header and nothing else (no
 * cookies, no client-supplied identity, no source-address trust), and passes the command to HostedWorkers.handle, which accepts
 * claim, ack, heartbeat and complete on scoped tasks and refuses everything else. A worker token is not accepted by /rpc.
 */
const MAX_BODY = 256 * 1024;
const send = (res: http.ServerResponse, status: number, body: unknown, retryAfter = 0) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text), ...(retryAfter ? { 'retry-after': String(retryAfter) } : {}) });
  res.end(text);
};

/** Rejected credentials from one source are shed with 429 and Retry-After; a credential that authenticates is never refused because of them. */
export interface DoorLock { guard: CredentialDoorGuard; source(): string }

/** Told, after the server has saved it, that a worker changed a ticket: ids only, so a person's open phone or browser can refresh at once. */
export type TicketChanged = (change: { projectId: string; taskId: string }) => void;
/** Told before a file goes to a worker; if this fails the file is not sent, so every file that reached one is on record. */
export type FileDelivered = (principal: Principal, file: HostedFile) => Promise<unknown>;
const announce = (changed: TicketChanged | undefined, projectId: unknown, taskId: unknown) => {
  if (!changed || typeof projectId !== 'string' || typeof taskId !== 'string' || !projectId || !taskId) return;
  try { changed({ projectId, taskId }); } catch { /* a push that fails never fails a saved change */ }
};

export async function workerGateway(workers: HostedWorkers | undefined, req: http.IncomingMessage, res: http.ServerResponse, lock?: DoorLock, changed?: TicketChanged, delivered?: FileDelivered): Promise<void> {
  try {
    if (!workers) return send(res, 404, { ok: false, error: 'Workers need PostgreSQL task storage.', code: 'unsupported' });
    const url = new URL(req.url ?? '/', 'http://local');
    const upload = url.pathname === '/worker/v1/output', fetching = url.pathname === '/worker/v1/input';
    if (req.method !== 'POST' || (url.pathname !== '/worker/v1/rpc' && !upload && !fetching)) return send(res, 404, { ok: false, error: 'Not found.', code: 'not-found' });
    const auth = req.headers.authorization;
    const token = typeof auth === 'string' && /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : '';
    const principal = token ? await workers.authenticate(token, req.headers['x-muster-worker-sandbox']) : null;
    if (!principal) {
      const wait = lock ? lock.guard.rejected('worker', lock.source(), token) : 0;
      return wait ? send(res, 429, { ok: false, error: 'Too many rejected credentials from this address. Try again later.', code: 'rate-limited' }, wait)
        : send(res, 401, { ok: false, error: 'Worker credential is not valid.', code: 'auth' });
    }
    lock?.guard.accepted('worker', lock.source(), token);
    if (upload) return await attach(workers, principal, url, req, res, changed);
    if (fetching) return await deliver(workers, principal, url, req, res, delivered);
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new PolicyError('Send JSON.', 415, 'bad-input');
    let size = 0; const chunks: Buffer[] = [];
    for await (const chunk of req) { size += (chunk as Buffer).length; if (size > MAX_BODY) throw new PolicyError('Request body too large.', 413, 'too-large'); chunks.push(chunk as Buffer); }
    let body: { command?: unknown; input?: unknown };
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new PolicyError('Invalid JSON.', 400, 'bad-input'); }
    const value = await workers.handle(principal, body?.command, body?.input);
    // A claim, an acknowledgement and a completion move a ticket a person is looking at; heartbeats and usage reports do not.
    const input = (body?.input && typeof body.input === 'object' ? body.input : {}) as { projectId?: unknown; id?: unknown; taskId?: unknown };
    if (body?.command === 'worker.claimNext') { const lease = value as { phase?: string; projectId?: unknown; task?: { id?: unknown } } | undefined; if (lease?.phase === 'claimed' || lease?.phase === 'accepted') announce(changed, lease.projectId, lease.task?.id); }
    else if (body?.command === 'worker.ack' || body?.command === 'worker.complete') announce(changed, input.projectId, input.id ?? input.taskId);
    return send(res, 200, { ok: true, value });
  } catch (error) {
    if (error instanceof PolicyError) return send(res, error.status, { ok: false, error: error.message, code: error.code });
    // Never echo driver or stack details to a worker.
    return send(res, 500, { ok: false, error: 'Worker request failed.', code: 'internal' });
  }
}

/** POST /worker/v1/input?projectId&taskId&revision&leaseId&fileId: the raw bytes of one file this running ticket was handed (hosted-outputs.ts decides). */
async function deliver(workers: HostedWorkers, principal: Principal, url: URL, req: http.IncomingMessage, res: http.ServerResponse, delivered?: FileDelivered) {
  req.resume();
  const q = (key: string) => url.searchParams.get(key) ?? '';
  const { file, content } = await workers.inputFile(principal, { projectId: q('projectId'), taskId: q('taskId'), revision: Number(q('revision')), leaseId: q('leaseId'), fileId: q('fileId') });
  await delivered?.(principal, file);
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': content.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-muster-sha256': file.sha256 });
  res.end(content);
}

/** POST /worker/v1/output?projectId&taskId&revision&leaseId&requestId&name[&sha256][&tooLarge=1&size=N]: the raw bytes of one file. The body is read only up to the limit. */
async function attach(workers: HostedWorkers, principal: Principal, url: URL, req: http.IncomingMessage, res: http.ServerResponse, changed?: TicketChanged) {
  const q = (key: string) => url.searchParams.get(key) ?? '';
  const tooLarge = q('tooLarge') === '1';
  const chunks: Buffer[] = []; let size = 0;
  if (!tooLarge) {
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_OUTPUT_BYTES) { req.resume(); throw new PolicyError(`A file may be at most ${MAX_OUTPUT_BYTES / 1024 / 1024} MB.`, 413, 'too-large'); }
      chunks.push(chunk as Buffer);
    }
  }
  const file = await workers.attachFile(principal, { projectId: q('projectId'), taskId: q('taskId'), revision: Number(q('revision')), leaseId: q('leaseId'), requestId: q('requestId'), name: q('name'),
    ...(q('sha256') ? { sha256: q('sha256') } : {}), ...(tooLarge ? { tooLarge: true, size: Number(q('size')) } : {}) }, Buffer.concat(chunks));
  announce(changed, q('projectId'), q('taskId'));
  return send(res, 200, { ok: true, value: file });
}
