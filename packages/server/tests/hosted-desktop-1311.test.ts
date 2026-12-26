/**
 * The desktop app on a hosted ticket that waits for review: its real shared-server client signed in as the app does (approved on the server's own page) to a real
 * MusterServer on a real temporary PostgreSQL cluster, with a worker on the real gateway. SIMULATED: the lead's replies and the worker's result.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MusterServerBackend } from '../../agent-app/src/runtime/server/muster-server-backend.ts';
import { requestedProject, requestedTicket } from '../../agent-app/src/renderer/webHost.ts';
import { block, leadServer, uuid, type LeadServer, type Who } from './lead-harness.ts';

const refused = (message: RegExp) => (error: { message: string }) => { assert.match(error.message, message); return true; };
/** Signs the desktop client in: it asks, `who` approves in the browser, and it collects its token. */
async function desktop(b: LeadServer, who: Who) {
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${b.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    assert.ok(res.ok, `${path}: ${res.status}`); return res.json() as Promise<any>;
  };
  const asked = await post('/api/connect/challenges', { clientName: 'Test desktop' });
  await post(`/api/connect/challenges/${asked.id}/approve`, {}, { origin: b.url, cookie: who.cookie, 'x-muster-csrf': who.csrf });
  const { token } = await post(`/api/connect/challenges/${asked.id}/poll`, { secret: asked.secret });
  const d = new MusterServerBackend({ baseUrl: b.url, token } as never);
  await d.read({ id: 'server' } as never);
  const open = (id: string) => d.taskDetail(id, { agents: new Map() } as never) as Promise<any>;
  return { d, open, stage: async (id: string) => (await open(id)).cards.find((c: any) => c.kind === 'stage')?.stage };
}

// Spec: MUS-SPEC-13-1311O (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311o)
test('the desktop app shows what waits for review and links to the ticket, but its sign-in cannot decide', async t => {
  const b = await leadServer(t), projectId = await b.project('Close'), w = await b.worker(projectId, 'reader-a');
  const chat = await b.lead(projectId);
  await b.ask(b.owner, chat, 'Read it', () => `Plan.\n${block([{ op: 'create', title: 'Read the order', acceptance: 'Source PO-118.' }])}`);
  await b.ok(b.owner, 'project.coordinator.apply', { projectId, key: (await b.pending(projectId)).key });
  await b.runWorker(w, () => ({ ok: true, entries: ['Finding: PO-118 | ordered quantity = 50'] } as never));
  const [ticket] = await b.tickets(projectId); assert.equal(ticket!.state, 'review');

  const mine = await desktop(b, b.owner), page = await mine.open(ticket!.id), stage = await mine.stage(ticket!.id);
  assert.match(JSON.stringify(page.comments), /ordered quantity/, 'the evidence is read in the app');
  assert.equal(stage.status, 'awaiting');
  assert.deepEqual([stage.locked, stage.elsewhere], [undefined, undefined], 'the app does not repeat the server page’s own words');
  const link = `/?project=${projectId}&ticket=${ticket!.id}`;
  assert.equal(stage.decideAt.url, `${b.url}${link}`); assert.ok(stage.decideAt.server);
  // The web page reads the same link back, and ignores a ticket that is not an id.
  const readBack = (search: string) => { (globalThis as Record<string, unknown>).window = { muster: { host: 'web' }, location: { search } }; try { return [requestedProject(), requestedTicket()]; } finally { delete (globalThis as Record<string, unknown>).window; } };
  assert.deepEqual(readBack(new URL(stage.decideAt.url).search), [projectId, ticket!.id]);
  assert.deepEqual(readBack(`?project=${projectId}&ticket=../settings`), [projectId, null]);
  // Agents run on the same computer, so holding the app's sign-in never decides.
  const decide = { projectId, id: ticket!.id, decision: 'approve', revision: ticket!.revision, note: 'Fine.' };
  await assert.rejects(mine.d.rpc('project.tasks.decide', decide), refused(/requires a human session/));
  assert.equal((await b.tickets(projectId))[0]!.state, 'review');

  // Someone who may only look reads why, and gets no link that leads nowhere.
  const viewer = await b.person('vera', projectId, 'viewer'), hers = await (await desktop(b, viewer)).stage(ticket!.id);
  assert.match(hers.locked, /view-only/); assert.equal(hers.decideAt, undefined);

  // The one who did the work is told so, in the app too.
  const lea = await b.person('lea', projectId, 'editor');
  const own = await b.ok(lea, 'project.tasks.add', { projectId, title: 'Call the supplier', acceptance: 'Say what they said.', dependencies: [], owner: { kind: 'user', id: (await b.server.store.userByName('lea'))!.id }, requestId: uuid() });
  let at = { projectId, id: own.id, revision: own.revision };
  const step = async (action: string, more = {}) => { const r = await b.ok(lea, 'project.tasks.dispatch', { ...at, ...more, action, requestId: uuid() }); at = { ...at, revision: r.task?.revision ?? r.revision ?? at.revision }; return r; };
  const { leaseId } = await step('claim'); await step('ack', { leaseId }); await step('complete', { leaseId, entries: ['They will send four more.'] });
  const theirs = await (await desktop(b, lea)).stage(own.id);
  assert.match(theirs.locked, /You did this work/); assert.equal(theirs.decideAt, undefined);

  // The link survives signing in, and only an address inside this server is kept.
  const out = await fetch(`${b.url}${link}`, { redirect: 'manual' });
  assert.equal(out.status, 302); assert.equal(out.headers.get('location'), `/login?next=${encodeURIComponent(link)}`);
  assert.equal((await fetch(`${b.url}/`, { redirect: 'manual' })).headers.get('location'), '/login');

  // Decided in the browser, the app shows who approved it and offers nothing more.
  await b.ok(b.owner, 'project.tasks.decide', decide);
  const after = await mine.stage(ticket!.id);
  assert.equal(after.status, 'approved'); assert.equal(after.decideAt, undefined); assert.equal(after.feedback, 'Fine.');
});
