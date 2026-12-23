/**
 * A fake Hindsight memory server on a loopback port: per-bank retain, recall (word-overlap ranking, not embeddings), list, delete bank,
 * health/version, and reflect that asks a configured model route (the fake model) to answer from THAT BANK'S memories only.
 * SIMULATED: it follows the endpoints and shapes the vendored Hindsight client uses, so the real memory domain, policy and client run over
 * real HTTP; it is not Hindsight (no embeddings, no entity graph, no consolidation, no async operations, no real LLM). Nothing leaves the machine.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeMemory { id: string; text: string; type: string; metadata: Record<string, unknown>; documentId?: string }
export interface FakeHindsightOptions { /** An OpenAI-compatible endpoint (…/v1) that reflect asks. Without one, reflect is unavailable (as on a server with LLM provider "none"). */ modelEndpoint?: string }

const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter(w => !STOP.has(w)));
const STOP = new Set(['the', 'and', 'for', 'which', 'does', 'what', 'who', 'how', 'use', 'uses', 'every', 'are', 'was', 'with', 'that', 'this', 'about']);

export async function fakeHindsight(o: FakeHindsightOptions = {}) {
  const banks = new Map<string, FakeMemory[]>();
  const requests: Array<{ method: string; path: string; bank: string | null; auth: string; body: Record<string, any> | null }> = [];
  const reflectPrompts: Array<{ bank: string; prompt: string }> = [];
  const controls = { down: false, unhandled: [] as string[] };
  let serial = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', async () => {
      const url = new URL(req.url!, 'http://x'), path = url.pathname;
      const send = (status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value)); };
      let body: Record<string, any> | null = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { return send(400, { detail: 'bad json' }); }
      const m = /^\/v1\/default\/banks\/([^/]+)(?:\/(.*))?$/.exec(path);
      requests.push({ method: req.method ?? 'GET', path, bank: m ? decodeURIComponent(m[1]!) : null, auth: String(req.headers.authorization ?? ''), body });
      if (controls.down && path !== '/health') return send(503, { detail: 'down' });
      if (path === '/health') return send(200, { status: 'healthy' });
      if (path === '/version') return send(200, { api_version: '0.4.0-fake', features: { observations: false, mcp: false, worker: false, bank_config_api: false, file_upload_api: false } });
      if (path === '/v1/default/banks' && req.method === 'GET') return send(200, { banks: [...banks.keys()].map(bank_id => ({ bank_id })) });
      if (!m) { controls.unhandled.push(`${req.method} ${path}`); return send(404, { detail: 'not found' }); }
      const bank = decodeURIComponent(m[1]!), rest = m[2] ?? '';
      if (!rest && req.method === 'DELETE') { banks.delete(bank); return send(200, { success: true }); }
      if (rest === 'memories' && req.method === 'POST') {
        const store = banks.get(bank) ?? []; banks.set(bank, store);
        const items = Array.isArray(body?.items) ? body!.items as Array<Record<string, any>> : [];
        for (const item of items) {
          if (item.document_id) { const at = store.findIndex(x => x.documentId === item.document_id); if (at >= 0) store.splice(at, 1); }
          store.push({ id: `mem-${++serial}`, text: String(item.content ?? ''), type: 'world', metadata: item.metadata ?? {}, ...(item.document_id ? { documentId: String(item.document_id) } : {}) });
        }
        return send(200, { success: true, bank_id: bank, items_count: items.length, is_async: false });
      }
      if (rest === 'memories/recall' && req.method === 'POST') return send(200, { results: rank(bank, String(body?.query ?? '')).map(({ memory, score }) => ({ id: memory.id, text: memory.text, type: memory.type, score })) });
      if (rest === 'memories/list' && req.method === 'GET') return send(200, { items: (banks.get(bank) ?? []).map(x => ({ id: x.id, text: x.text, fact_type: x.type })), total: (banks.get(bank) ?? []).length });
      const doc = /^documents\/(.+)$/.exec(rest);
      if (doc && req.method === 'DELETE') { const store = banks.get(bank) ?? []; const id = decodeURIComponent(doc[1]!); banks.set(bank, store.filter(x => x.documentId !== id)); return send(200, { success: true }); }
      if (rest === 'reflect' && req.method === 'POST') {
        if (!o.modelEndpoint) return send(400, { detail: 'No LLM provider is configured for this server.' });
        const question = String(body?.query ?? ''), facts = rank(bank, question).slice(0, 8).map(r => r.memory.text);
        const prompt = `Answer the question using only these memories. Say you do not know if they do not cover it.\nMemories:\n${facts.map(f => `- ${f}`).join('\n') || '(none)'}\nQuestion: ${question}`;
        reflectPrompts.push({ bank, prompt });
        const answer = await ask(o.modelEndpoint, prompt).catch(() => null);
        if (answer === null) return send(502, { detail: 'The language model did not answer.' });
        return send(200, { text: answer });
      }
      controls.unhandled.push(`${req.method} ${path}`);
      return send(404, { detail: 'not found' });
    });
  });
  const rank = (bank: string, query: string) => {
    const q = words(query);
    return (banks.get(bank) ?? []).map(memory => ({ memory, score: [...words(memory.text)].filter(w => q.has(w)).length / Math.max(1, q.size) })).filter(r => r.score > 0).sort((a, b) => b.score - a.score);
  };
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, banks, requests, reflectPrompts, controls, close: () => { server.closeAllConnections(); server.close(); } };
}
export type FakeHindsight = Awaited<ReturnType<typeof fakeHindsight>>;

/** One streamed completion from an OpenAI-compatible route, read to the end. */
async function ask(endpoint: string, prompt: string): Promise<string> {
  const res = await fetch(`${endpoint}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'sim', stream: true, messages: [{ role: 'user', content: prompt }] }) });
  if (!res.ok) throw new Error(`model ${res.status}`);
  let text = '';
  for (const line of (await res.text()).split('\n')) {
    if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
    text += (JSON.parse(line.slice(6)) as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]?.delta?.content ?? '';
  }
  return text;
}
