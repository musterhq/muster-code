/**
 * A local stand-in for GitHub's git hosting (MUS-SPEC-08-911A..M). Every request's path is
 * `<owner>/<repo>.git/...`; the server accepts basic auth only when the password is the token
 * mapped to that owner (`TOKENS` JSON {"owner": "token"}), and records every Authorization it
 * saw (`LOG` file). `git http-backend` serves the repositories under `ROOT`.
 */
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {appendFileSync, writeFileSync} from 'node:fs';

const tokens = JSON.parse(process.env.TOKENS ?? '{}');
const root = process.env.ROOT;
const log = process.env.LOG;
const backend = process.env.GIT_HTTP_BACKEND;

const server = createServer((request, response) => {
  const owner = decodeURIComponent(request.url.split('/')[1] ?? '');
  const header = request.headers.authorization ?? '';
  const password = header.startsWith('Basic ') ? Buffer.from(header.slice(6), 'base64').toString('utf8').split(':').slice(1).join(':') : '';
  if (log) appendFileSync(log, `${owner} ${password}\n`);
  if (!tokens[owner] || password !== tokens[owner]) {
    response.writeHead(401, {'WWW-Authenticate': 'Basic realm="git"', 'Content-Type': 'text/plain'});
    response.end('auth required');
    return;
  }
  const [path, query] = request.url.replace(/^\/[^/]+/, '').split('?');
  const child = spawn(backend, [], {
    env: {...process.env, GIT_PROJECT_ROOT: `${root}/${owner}`, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: path, REQUEST_METHOD: request.method,
      QUERY_STRING: query ?? '', CONTENT_TYPE: request.headers['content-type'] ?? '', REMOTE_USER: owner, REMOTE_ADDR: '127.0.0.1'},
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  request.pipe(child.stdin);
  // Stream the CGI response: its headers end at the first blank line, and the body must flow as it arrives
  // because a push's packfile is acknowledged in both directions.
  let pending = Buffer.alloc(0), headed = false;
  child.stdout.on('data', (chunk) => {
    if (headed) { response.write(chunk); return; }
    pending = Buffer.concat([pending, chunk]);
    const split = pending.indexOf('\r\n\r\n');
    if (split < 0) return;
    const head = pending.subarray(0, split).toString('utf8');
    const status = Number(/^Status: (\d+)/m.exec(head)?.[1] ?? 200);
    const headers = {};
    for (const line of head.split('\r\n')) { const at = line.indexOf(': '); if (at > 0 && !line.startsWith('Status:')) headers[line.slice(0, at)] = line.slice(at + 2); }
    response.writeHead(status, headers);
    headed = true;
    response.write(pending.subarray(split + 4));
  });
  child.on('close', () => response.end());
});
server.listen(0, '127.0.0.1', () => { const line = `${server.address().port}\n`; if (process.env.PORT_FILE) writeFileSync(process.env.PORT_FILE, line); process.stdout.write(line); });
