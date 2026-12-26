import type http from 'node:http';
import type { AuditLog } from './audit.ts';
import type { Principal } from './auth/accounts.ts';
import { PolicyError } from './policy.ts';
import type { HostedOutputs } from './store/hosted-outputs.ts';

/**
 * GET /api/outputs/:id: one file a worker attached to a hosted ticket. Signed in only; the ticket's own read rule decides (a person who cannot open
 * the ticket gets the same "not found" as for a file that does not exist). The browser is never asked to render it: it is always an attachment
 * with nosniff, a sandboxing CSP and a type taken from what the server checked, never from what the worker claimed. Every download is audited.
 */
export async function serveOutput(outputs: HostedOutputs | undefined, audit: AuditLog, principal: Principal | null, id: string, res: http.ServerResponse, viaLink = false): Promise<void> {
  const send = (status: number, body: object) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text), 'x-content-type-options': 'nosniff' });
    res.end(text);
  };
  try {
    if (!outputs) return send(404, { ok: false, error: 'Not found.', code: 'not-found' });
    if (!principal || principal.via === 'worker') return send(401, { ok: false, error: 'Not signed in.', code: 'auth' });
    const { file, content, attachment } = await outputs.read(principal, id);
    await audit.append({ actor: `user:${principal.user.id}`, action: 'output.downloaded', target: `output:${file.id}`,
      detail: { projectId: file.projectId, taskId: file.taskId, name: file.name, size: file.size, sha256: file.sha256, ...(viaLink ? { via: 'link' } : {}) } });
    const ascii = file.name.split('/').pop()!.replace(/[^\x20-\x7e]|["\\%]/g, '_');
    res.writeHead(200, {
      // html and svg are served as opaque bytes; everything else keeps the checked type. Either way the browser saves it.
      'content-type': attachment ? 'application/octet-stream' : file.contentType,
      'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name.split('/').pop()!)}`,
      'content-length': content.length, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox", 'x-muster-sha256': file.sha256, 'referrer-policy': 'no-referrer',
    });
    res.end(content);
  } catch (error) {
    if (error instanceof PolicyError) return send(error.status, { ok: false, error: error.message, code: error.code });
    return send(500, { ok: false, error: 'Download failed.', code: 'internal' });
  }
}
