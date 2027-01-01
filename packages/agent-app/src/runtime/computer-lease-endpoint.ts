/** #906: the take-control lease of a chat's computer use, served on a token-protected local endpoint so the muster_computer
 *  server (which the agent spawns per chat) can see when the person has control, and pause the session when the
 *  person starts using the driven app themselves. Same shape as the browser bridge: 127.0.0.1 on a free port, a random
 *  32-byte bearer token, and an endpoint file `{url, token}` readable by this user only. The server reads the file on each
 *  call, so a restarted Muster (new port, new token) is picked up without restarting the server. */
import {randomBytes, timingSafeEqual} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type {ComputerControlOwner, ComputerControlReason} from '../shared/domains/computer-protocol.ts';

export interface ComputerLease { owner: ComputerControlOwner; reason?: ComputerControlReason }
/** #906: whether the chat's run was paused until the person hands control back, and until when it waits. */
export interface ComputerPark { paused: boolean; expiresAt?: string }
export interface ComputerLeaseEndpointOptions {
  /** Where the endpoint file goes (the agent-tools folder in Muster's data). */
  dir: string;
  lease(chatId: string): ComputerLease;
  control(chatId: string, owner: ComputerControlOwner, reason?: ComputerControlReason): ComputerLease;
  /** #906: the server's wait for Hand back ran out; the run pauses until the person hands control back. */
  park?(chatId: string): Promise<ComputerPark>;
}
export const COMPUTER_ENDPOINT_FILE = 'computer-endpoint.json';
const MAX_BODY = 4096;
const CHAT_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export class ComputerLeaseEndpoint {
  private server?: http.Server;
  private starting?: Promise<string>;
  private disposed = false;
  private readonly token = randomBytes(32);
  readonly file: string;
  constructor(private readonly options: ComputerLeaseEndpointOptions) { this.file = path.join(options.dir, COMPUTER_ENDPOINT_FILE); }

  /** Starts once and answers the endpoint file's path; a later call after a failed start tries again. */
  ensure(): Promise<string> {
    if (this.disposed) return Promise.reject(new Error('Muster is closing.'));
    if (this.server?.listening && fs.existsSync(this.file)) return Promise.resolve(this.file);
    this.starting ??= this.start().finally(() => { this.starting = undefined; });
    return this.starting;
  }

  private async start(): Promise<string> {
    if (!this.server?.listening) {
      this.server?.close();
      const server = http.createServer((request, response) => void this.handle(request, response));
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve()); });
      server.unref();
      this.server = server;
    }
    const {port} = this.server.address() as {port: number};
    fs.mkdirSync(this.options.dir, {recursive: true, mode: 0o700});
    // Written aside and renamed, so a server reading it never sees half a file.
    const temporary = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({url: `http://127.0.0.1:${port}/v1/`, token: this.token.toString('hex')}), {mode: 0o600});
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, this.file);
    return this.file;
  }

  private authorized(header: string | undefined): boolean {
    const presented = Buffer.from(/^Bearer ([a-f0-9]{64})$/.exec(header ?? '')?.[1] ?? '', 'hex');
    return presented.length === this.token.length && timingSafeEqual(presented, this.token);
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const reply = (status: number, body: unknown) => { response.writeHead(status, {'content-type': 'application/json'}); response.end(JSON.stringify(body)); };
    const route = request.url === '/v1/lease' ? 'lease' : request.url === '/v1/control' ? 'control' : request.url === '/v1/park' ? 'park' : undefined;
    if (request.method !== 'POST' || !route || !this.authorized(request.headers.authorization)) { reply(403, {error: 'Forbidden'}); return; }
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of request) { size += (chunk as Buffer).length; if (size > MAX_BODY) { reply(413, {error: 'Too large'}); return; } chunks.push(chunk as Buffer); }
    let body: {chatId?: unknown; owner?: unknown; reason?: unknown; onlyIfAuto?: unknown};
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { reply(400, {error: 'Invalid JSON'}); return; }
    if (typeof body.chatId !== 'string' || !CHAT_ID.test(body.chatId)) { reply(400, {error: 'Invalid chat id.'}); return; }
    try {
      if (route === 'lease') { reply(200, this.options.lease(body.chatId)); return; }
      // Pausing only makes the run wait for the person, and only while they hold a Take control they pressed: nothing an
      // agent can do with the token here gives it control or ends the person's.
      if (route === 'park') { reply(200, this.options.park ? await this.options.park(body.chatId) : {paused: false}); return; }
      if (body.owner !== 'agent' && body.owner !== 'user') { reply(400, {error: 'Invalid control owner.'}); return; }
      if (body.reason !== undefined && body.reason !== 'input') { reply(400, {error: 'Invalid control reason.'}); return; }
      const current = this.options.lease(body.chatId);
      // Hand back in Muster goes through the runtime's computer.control, never this endpoint. The token is readable by
      // anything running as this user (an agent's own shell included), so here owner agent can only end an automatic
      // pause, and only as the idle hand-back (onlyIfAuto); a Take control the person pressed is theirs to end.
      if (body.owner === 'agent' && body.onlyIfAuto !== true) { reply(403, {error: 'Only the person can hand back control.'}); return; }
      // Handing back after the person went idle never overrides a Take control they pressed in the meantime.
      if (body.onlyIfAuto === true && current.reason !== 'input') { reply(200, current); return; }
      // The person's own input never turns a manual Take control into an automatic one (which idle would hand back).
      if (body.owner === 'user' && body.reason === 'input' && current.owner === 'user') { reply(200, current); return; }
      reply(200, this.options.control(body.chatId, body.owner, body.reason === 'input' ? 'input' : undefined));
    } catch (error) { reply(500, {error: error instanceof Error ? error.message : String(error)}); }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const server = this.server; this.server = undefined;
    if (server) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    try { if (JSON.parse(fs.readFileSync(this.file, 'utf8')).token === this.token.toString('hex')) fs.rmSync(this.file, {force: true}); } catch {}
  }
}
