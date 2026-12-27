/**
 * A fake model route on a loopback port: OpenAI-compatible `/v1/chat/completions` and Anthropic-compatible `/v1/messages`, both streaming.
 * Deterministic: it answers from a script you give it (text, or tool calls), or from a function of the request. SIMULATED: no model is
 * involved, so nothing here says how a real model behaves; it only lets the real adapter, the real server session and the real policy run
 * over real HTTP. Nothing leaves the machine.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type Step = { text: string } | { tools: Array<{ name: string; args: unknown; id?: string }> };
export interface SeenRequest { path: string; auth: string; body: Record<string, any> }
type Respond = (request: SeenRequest, index: number) => Step | undefined;

export async function fakeModel(options: { apiKey?: string } = {}) {
  const requests: SeenRequest[] = [];
  let queue: Step[] = [], respond: Respond | undefined;
  let serial = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const auth = String(req.headers.authorization ?? req.headers['x-api-key'] ?? '');
      const path = (req.url ?? '').split('?')[0]!;
      if (options.apiKey && !auth.includes(options.apiKey)) { res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'bad key' } })); return; }
      let body: Record<string, any> = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { res.writeHead(400).end(); return; }
      const seen: SeenRequest = { path, auth, body };
      requests.push(seen);
      const step = (respond ? respond(seen, requests.length - 1) : undefined) ?? queue.shift() ?? { text: 'done' };
      if (path.endsWith('/chat/completions')) return openai(res, step);
      if (path.endsWith('/messages')) return anthropic(res, step);
      res.writeHead(404).end();
    });
  });
  const openai = (res: http.ServerResponse, step: Step) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (o: unknown) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    if ('text' in step) send({ choices: [{ delta: { content: step.text } }] });
    else step.tools.forEach((t, index) => send({ choices: [{ delta: { tool_calls: [{ index, id: t.id ?? `call-${++serial}`, function: { name: t.name, arguments: JSON.stringify(t.args) } }] } }] }));
    res.end('data: [DONE]\n\n');
  };
  const anthropic = (res: http.ServerResponse, step: Step) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const events: Array<Record<string, unknown>> = [{ type: 'message_start', message: { id: `msg-${++serial}`, role: 'assistant', content: [], usage: { input_tokens: 5, output_tokens: 1 } } }];
    const blocks = 'text' in step ? [{ type: 'text', text: step.text }] : step.tools.map(t => ({ type: 'tool_use', id: t.id ?? `tu-${++serial}`, name: t.name, input: t.args }));
    blocks.forEach((b: any, index) => {
      if (b.type === 'text') events.push({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index, delta: { type: 'text_delta', text: b.text } });
      else events.push({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } }, { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
      events.push({ type: 'content_block_stop', index });
    });
    events.push({ type: 'message_delta', delta: { stop_reason: 'text' in step ? 'end_turn' : 'tool_use' }, usage: { output_tokens: 2 } }, { type: 'message_stop' });
    res.end(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  };
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    /** The endpoint to give an adapter: it appends `/chat/completions` or `/messages`. */
    endpoint: `${base}/v1`, requests,
    script: (...steps: Step[]) => { queue = [...steps]; respond = undefined; },
    respondWith: (fn: Respond) => { respond = fn; },
    /** The text of every message the model was sent in one request, for scanning (what could it have read?). */
    promptOf: (r: SeenRequest) => JSON.stringify(r.body.messages ?? r.body),
    close: () => { server.closeAllConnections(); server.close(); },
  };
}
export type FakeModel = Awaited<ReturnType<typeof fakeModel>>;
