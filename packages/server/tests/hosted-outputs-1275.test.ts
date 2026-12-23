import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Client } from 'pg';
import type { Principal } from '../src/auth/accounts.ts';
import { OutputLinks } from '../src/net/output-link.ts';
import { serveOutput } from '../src/output-download.ts';
import { MAX_OUTPUT_BYTES, MAX_OUTPUT_FILES } from '../src/store/hosted-outputs.ts';
import { backupDatabase, restoreDatabase } from '../src/store/pg-backup.ts';
import { inProcess, scratch, skip, until, workspace } from './worker-harness.ts';

// A worker hands files in with its result and people open them from the ticket. Real PostgreSQL, a real worker gateway and the real download handler
// over HTTP; the worker's work is stubbed (no model runs), the bytes and every refusal are real.

const uuid = () => randomUUID();
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
type Claimed = { leaseId: string; revision: number; task: { id: string } };
type Meta = { id: string; name: string; size: number; sha256: string; contentType: string; state: string };

async function fixture(t: TestContext) {
  // What the desktop runtime answers for a project with no desktop tickets: the hosted project is the only thing listed.
  const known: { id: string; name: string }[] = [];
  const handlers: Record<string, (input: any) => unknown> = {
    'project.list': () => known.map(p => ({ id: p.id, name: p.name, goal: '', archived: false, primaryFolderId: null, folderIds: [] })),
    'project.members.list': () => ({ members: [], settings: undefined }),
    'paperclip.list': (input: { kind: string }) => ({ kind: input.kind, rows: [], note: '' }),
  };
  const w = await workspace(t, undefined, 'postgres', handlers);
  const projectId = await w.project('Quarterly close');
  known.push({ id: projectId, name: 'Quarterly close' });
  const { token, worker } = await w.createWorker('close-runner-1', [projectId], { maxActive: 2, synthetic: true });
  const owner = { id: worker.serviceUserId };
  // Download side: the same handler the server mounts, with the caller's identity chosen by a header (the real server resolves a cookie or token).
  const callers = new Map<string, Principal>();
  const downloads = http.createServer((req, res) => {
    const caller = callers.get(String(req.headers['x-caller'] ?? '')) ?? null;
    const id = /\/api\/outputs\/([^/?]+)/.exec(req.url ?? '')?.[1] ?? '';
    // The same rule the real route applies to ?link=…: spent by the attempt, the person re-read, the ticket's read rule still decides.
    const link = new URL(req.url ?? '/', 'http://local').searchParams.get('link');
    void (async () => {
      let reader = caller;
      if (link !== null) { const made = w.outputLinks.consume(link, id); const user = made ? await w.store.userById(made.user.id) : null; reader = made && user && user.status === 'active' ? { ...made, user } : null; }
      await serveOutput(w.store.hostedTasks?.files, w.audit, reader, id, res, link !== null);
    })();
  });
  await new Promise<void>(resolve => downloads.listen(0, '127.0.0.1', resolve));
  t.after(() => { downloads.closeAllConnections(); downloads.close(); });
  const base = `http://127.0.0.1:${(downloads.address() as AddressInfo).port}`;
  const as = (label: string, principal: Principal) => { callers.set(label, principal); return label; };
  const get = (caller: string | null, id: string) => fetch(`${base}/api/outputs/${id}`, { headers: caller ? { 'x-caller': caller } : {} });
  const getPath = (path: string) => fetch(`${base}${path}`);
  const ticket = async (title = 'Export variance report') => {
    const task = await w.add(projectId, w.adminSession, title, owner);
    const lease = (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed;
    assert.equal(lease.task.id, task.id);
    assert.equal((await w.worker(token, 'worker.ack', { projectId, id: task.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid() })).status, 200);
    const complete = () => w.worker(token, 'worker.complete', { projectId, id: task.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid(), entries: ['Update: report exported.'],
      usage: { provider: 'fake', model: 'fake-model-1', inputTokens: 10, outputTokens: 5, costUsd: 0.01, durationMs: 100, synthetic: true } });
    return { task, lease, complete };
  };
  const send = async (bearer: string, lease: { task: { id: string }; revision: number; leaseId: string }, name: string, bytes: Buffer, extra: Record<string, string> = {}, project = projectId) => {
    const query = new URLSearchParams({ projectId: project, taskId: lease.task.id, revision: String(lease.revision), leaseId: lease.leaseId, requestId: uuid(), name, sha256: sha(bytes), ...extra });
    const r = await fetch(`${w.gateway}/worker/v1/output?${query}`, { method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes) });
    return { status: r.status, body: await r.json() as { ok: boolean; value?: Meta; error?: string; code?: string } };
  };
  const rows = async (taskId: string) => (await w.db.query('SELECT name,state,length(content) AS bytes FROM hosted_task_outputs WHERE task_id=$1 ORDER BY name', [taskId])).rows;
  return { w, projectId, token, worker, owner, ticket, send, get, getPath, as, rows };
}

// Spec: MUS-SPEC-13-1275A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275a)
test('a worker attaches a file under its lease, a person downloads the same bytes, a replay stores nothing twice and the download is audited', async t => {
  if (skip(t)) return;
  const s = await fixture(t);
  const { task, lease, complete } = await s.ticket();
  const bytes = Buffer.from('item,ordered,received\nchair,50,46\n');
  const requestId = uuid();
  const first = await s.send(s.token, lease, 'variance.csv', bytes, { requestId });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.value!.sha256, sha(bytes));
  assert.equal(first.body.value!.size, bytes.length);
  assert.equal(first.body.value!.state, 'stored');
  assert.match(first.body.value!.contentType, /^text\/csv/);
  const again = await s.send(s.token, lease, 'variance.csv', bytes, { requestId });
  assert.equal(again.body.value!.id, first.body.value!.id, 'the same request is answered, not stored again');
  assert.equal((await s.rows(task.id)).length, 1);
  assert.equal((await complete()).status, 200);

  const admin = s.as('admin', s.w.adminSession);
  const res = await s.get(admin, first.body.value!.id);
  assert.equal(res.status, 200);
  const got = Buffer.from(await res.arrayBuffer());
  assert.equal(sha(got), sha(bytes), 'the bytes that were attached are the bytes that come back');
  assert.equal(res.headers.get('x-muster-sha256'), sha(bytes));
  assert.match(res.headers.get('content-disposition') ?? '', /^attachment; filename="variance\.csv"/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy') ?? '', /sandbox/);
  const audited = (await s.w.store.listAudit(50)).filter(a => a.action === 'output.downloaded' && a.target === `output:${first.body.value!.id}`);
  assert.equal(audited.length, 1, 'one download, one audit entry');
  assert.equal(audited[0]!.actor, `user:${s.w.admin.id}`);
  assert.equal(JSON.stringify(audited[0]!.detail).includes('chair,50,46'), false, 'the audit entry names the file, it does not copy it');

  // The ticket's Outputs row lists the file with its size and checksum, never its bytes.
  const listed = await s.w.call('paperclip.list', { kind: 'artifacts' }, s.w.adminSession) as { rows: { taskId?: string; files?: Meta[] }[] };
  const row = listed.rows.find(r => r.taskId === task.id);
  assert.deepEqual(row?.files?.map(f => [f.name, f.size, f.sha256, f.state]), [['variance.csv', bytes.length, sha(bytes), 'stored']]);
  assert.equal(JSON.stringify(row).includes('chair,50,46'), false);
});

// Spec: MUS-SPEC-13-1275B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275b)
test('only people who may open the ticket can download its files; a worker, a stranger and a signed-out caller get nothing', async t => {
  if (skip(t)) return;
  const s = await fixture(t);
  const { task, lease } = await s.ticket();
  const file = (await s.send(s.token, lease, 'notes.txt', Buffer.from('internal notes'))).body.value!;
  const vera = await s.w.person('vera', 'viewer'), eve = await s.w.person('eve', 'member'), carol = await s.w.person('carol', 'member');
  await s.w.grant(s.projectId, vera, 'viewer'); await s.w.grant(s.projectId, eve, 'editor');
  const label = async (name: string) => s.as(name, await s.w.session(name));

  assert.equal((await s.get(await label('vera'), file.id)).status, 200, 'a viewer of the project may read');
  assert.equal((await s.get(await label('eve'), file.id)).status, 200);
  const stranger = await s.get(await label('carol'), file.id);
  assert.equal(stranger.status, 404, 'a person with no access is told the file does not exist');
  assert.equal(((await stranger.json()) as { error: string }).error.includes('internal'), false);
  assert.equal((await s.get(null, file.id)).status, 401);
  assert.equal((await s.get(s.as('worker', { via: 'worker', worker: { id: s.worker.id }, user: s.w.adminSession.user } as Principal), file.id)).status, 401, 'a worker credential never reads files');
  assert.equal((await s.get(s.as('admin', s.w.adminSession), uuid())).status, 404);
  assert.equal((await s.get(s.as('admin', s.w.adminSession), 'not-an-id')).status, 404);

  // Another project's worker and another worker of this project cannot attach to this ticket.
  const otherProject = await s.w.project('Another project');
  const elsewhere = await s.w.createWorker('elsewhere-1', [otherProject]);
  assert.equal((await s.send(elsewhere.token, lease, 'x.txt', Buffer.from('x'))).status, 403);
  assert.equal((await s.send(elsewhere.token, lease, 'x.txt', Buffer.from('x'), {}, otherProject)).status, 403);
  const sibling = await s.w.createWorker('close-runner-2', [s.projectId]);
  assert.equal((await s.send(sibling.token, lease, 'x.txt', Buffer.from('x'))).status, 403, 'only the worker that holds the lease');
  assert.equal((await s.send('mw_' + 'a'.repeat(30), lease, 'x.txt', Buffer.from('x'))).status, 401);
  void carol;
});

// Spec: MUS-SPEC-13-1275C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275c)
test('files over 10 MB, a 26th file, a type that is not allowed, bytes that do not match the name and a damaged upload are refused', async t => {
  if (skip(t)) return;
  const s = await fixture(t);
  const { task, lease } = await s.ticket();
  const at = lease;
  const big = await s.send(s.token, at, 'big.txt', Buffer.alloc(MAX_OUTPUT_BYTES + 1, 97));
  assert.equal(big.status, 413); assert.equal(big.body.code, 'too-large');
  assert.equal((await s.send(s.token, at, 'edge.txt', Buffer.alloc(MAX_OUTPUT_BYTES, 97))).status, 200, 'exactly 10 MB is allowed');

  // A file the worker saw was too large is recorded as such, with no bytes, so the ticket can say so.
  const huge = await s.send(s.token, at, 'ledger.zip', Buffer.alloc(0), { tooLarge: '1', size: String(MAX_OUTPUT_BYTES * 2), sha256: 'b'.repeat(64) });
  assert.equal(huge.status, 200, JSON.stringify(huge.body)); assert.equal(huge.body.value!.state, 'too-large');
  assert.equal(((await s.rows(task.id)).find(r => r.name === 'ledger.zip')!).bytes, null, 'no bytes are kept');
  assert.equal((await s.get(s.as('admin', s.w.adminSession), huge.body.value!.id)).status, 410);

  assert.equal((await s.send(s.token, at, 'tool.exe', Buffer.from('MZ'))).status, 415);
  assert.equal((await s.send(s.token, at, 'noextension', Buffer.from('x'))).status, 415);
  assert.equal((await s.send(s.token, at, 'photo.png', Buffer.from('this is text'))).status, 415, 'a png must start like a png');
  assert.equal((await s.send(s.token, at, 'note.txt', Buffer.from([0x41, 0x00, 0x42]))).status, 415, 'text must be text');
  assert.equal((await s.send(s.token, at, 'sum.txt', Buffer.from('hello'), { sha256: 'c'.repeat(64) })).status, 422);
  for (const name of ['../escape.txt', '/abs.txt', '.hidden.txt', 'a//b.txt', 'a/b/c/d.txt', 'x\u0000.txt', 'trailing.txt.', '']) {
    assert.equal((await s.send(s.token, at, name, Buffer.from('x'))).status, 400, `name ${JSON.stringify(name)}`);
  }
  assert.equal((await s.send(s.token, at, 'folder/ok ünï.txt', Buffer.from('fine'))).status, 200, 'a short relative path of ordinary characters is fine');

  // The 25-file bound counts every record of the ticket (stored, too large). Replacing a name does not use a slot.
  const have = (await s.rows(task.id)).length;
  for (let n = have; n < MAX_OUTPUT_FILES; n++) assert.equal((await s.send(s.token, at, `part-${n}.txt`, Buffer.from(`part ${n}`))).status, 200);
  const extra = await s.send(s.token, at, 'one-too-many.txt', Buffer.from('x'));
  assert.equal(extra.status, 409); assert.equal(extra.body.code, 'too-many');
  assert.equal((await s.send(s.token, at, 'part-24.txt', Buffer.from('replaced'))).status, 200, 'a new version of an existing name replaces it');
  assert.equal((await s.rows(task.id)).length, MAX_OUTPUT_FILES);
});

// Spec: MUS-SPEC-13-1275D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275d)
test('a stale, replaced, expired or finished lease cannot attach a file', async t => {
  if (skip(t)) return;
  const s = await fixture(t);
  const { task, lease, complete } = await s.ticket();
  const at = lease;
  assert.equal((await s.send(s.token, { ...at, leaseId: uuid() }, 'a.txt', Buffer.from('a'))).status, 403, 'a lease id the server never issued');
  assert.equal((await s.send(s.token, { ...at, revision: lease.revision + 1 }, 'a.txt', Buffer.from('a'))).status, 403, 'a revision the ticket is not at');
  assert.equal((await s.send(s.token, at, 'a.txt', Buffer.from('a'))).status, 200);
  await s.w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE task_id=$1`, [task.id]);
  assert.equal((await s.send(s.token, at, 'late.txt', Buffer.from('late'))).status, 403, 'an expired lease');
  await s.w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()+interval '30 seconds' WHERE task_id=$1`, [task.id]);
  assert.equal((await complete()).status, 200);
  assert.equal((await s.send(s.token, at, 'after.txt', Buffer.from('after'))).status, 403, 'a finished lease');
  assert.deepEqual((await s.rows(task.id)).map(r => r.name), ['a.txt']);

  // A ticket nobody has accepted yet cannot receive files either.
  const waiting = await s.w.add(s.projectId, s.w.adminSession, 'Second ticket', s.owner);
  const claimed = (await s.w.worker(s.token, 'worker.claimNext', { requestId: uuid() })).body.value as Claimed;
  assert.equal(claimed.task.id, waiting.id);
  assert.equal((await s.send(s.token, claimed, 'early.txt', Buffer.from('early'))).status, 403, 'claimed but not accepted');
});

// Spec: MUS-SPEC-13-1275E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275e)
test('html and svg are stored but only ever served as a download, and an editor can remove a file while a viewer cannot', async t => {
  if (skip(t)) return;
  const s = await fixture(t);
  const { task, lease } = await s.ticket();
  const html = (await s.send(s.token, lease, 'report.html', Buffer.from('<script>alert(1)</script>'))).body.value!;
  const svg = (await s.send(s.token, lease, 'chart.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).body.value!;
  const admin = s.as('admin', s.w.adminSession);
  for (const file of [html, svg]) {
    const r = await s.get(admin, file.id);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/octet-stream', `${file.name} is never served as a page`);
    assert.match(r.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
  // The name in the header cannot break out of it.
  const odd = (await s.send(s.token, lease, 'Rapport "Q3" ü.txt', Buffer.from('x'))).body.value;
  assert.equal(odd, undefined, 'a quote in a name is refused up front');

  const vera = await s.w.person('vera', 'viewer'), eve = await s.w.person('eve', 'member');
  await s.w.grant(s.projectId, vera, 'viewer'); await s.w.grant(s.projectId, eve, 'editor');
  await assert.rejects(s.w.call('server.output.remove', { id: html.id }, await s.w.session('vera')), /not found/i);
  assert.equal((await s.get(s.as('vera', await s.w.session('vera')), html.id)).status, 200, 'still there');
  const removed = await s.w.call('server.output.remove', { id: html.id }, await s.w.session('eve')) as Meta;
  assert.equal(removed.state, 'removed');
  assert.equal((await s.get(admin, html.id)).status, 410);
  assert.equal((await s.rows(task.id)).find(r => r.name === 'report.html')!.bytes, null, 'the bytes are gone');
  assert.ok((await s.w.store.listAudit(50)).some(a => a.action === 'output.removed' && a.target === `output:${html.id}`), 'removal is audited');
  assert.equal((await s.send(s.token, lease, 'report.html', Buffer.from('<p>again</p>'))).status, 409, 'a removed file is not quietly put back');
});

// Spec: MUS-SPEC-13-1275F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275f)
test('the worker uploads what a command left in outputs/ at hand-in and names it in the evidence', async t => {
  if (skip(t)) return;
  const s = await fixture(t);
  const dir = scratch(t);
  const csv = Buffer.from('line,ordered,received\n1,12,12\n2,12,12\n3,13,11\n4,13,11\n');
  const task = await s.w.add(s.projectId, s.w.adminSession, 'Show the variance per line', s.owner);
  const executor = { async run(job: { workDir: string }) {
    await mkdir(join(job.workDir, 'outputs', 'detail'), { recursive: true });
    await writeFile(join(job.workDir, 'outputs', 'variance.csv'), csv);
    await writeFile(join(job.workDir, 'outputs', 'detail', 'per line ü.txt'), 'per line');
    await writeFile(join(job.workDir, 'outputs', 'run.exe'), 'MZ');
    const huge = Buffer.alloc(MAX_OUTPUT_BYTES + 1024, 98);
    await writeFile(join(job.workDir, 'outputs', 'ledger.zip'), Buffer.concat([Buffer.from([0x50, 0x4b]), huge]));
    await writeFile(join(job.workDir, 'not-an-output.csv'), 'ignored');
    return { ok: true, entries: ['Update: variance computed per line.'] };
  } };
  const { runtime } = inProcess(s.w, s.token, dir, { executor });
  await runtime.run();
  await until(async () => (await s.w.task(s.projectId, task.id)).state === 'review', 20_000, 'the ticket to reach review');

  const stored = await s.rows(task.id);
  assert.deepEqual(stored.map(r => [r.name, r.state]), [['detail/per line ü.txt', 'stored'], ['ledger.zip', 'too-large'], ['variance.csv', 'stored']]);
  const evidence = (await s.w.task(s.projectId, task.id)).evidence.join('\n');
  assert.match(evidence, /Files attached: .*variance\.csv \(1 KB, sha256 [0-9a-f]{12}\)/);
  assert.match(evidence, /Files not attached: .*ledger\.zip .*over 10 MB, not kept.*run\.exe/);
  assert.equal(evidence.includes('not-an-output'), false, 'only outputs/ is looked at');
  const id = (await s.w.db.query(`SELECT id FROM hosted_task_outputs WHERE task_id=$1 AND name='variance.csv'`, [task.id])).rows[0].id;
  const res = await s.get(s.as('admin', s.w.adminSession), id);
  assert.equal(sha(Buffer.from(await res.arrayBuffer())), sha(csv));
});

// Spec: MUS-SPEC-13-1275G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275g)
test('attached files are part of the PostgreSQL backup and come back byte for byte after a restore', async t => {
  if (skip(t)) return;
  const s = await fixture(t);
  const { task, lease, complete } = await s.ticket();
  const bytes = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7) % 256))]);
  const file = (await s.send(s.token, lease, 'summary.pdf', bytes)).body.value!;
  assert.equal((await complete()).status, 200);
  const dir = scratch(t, 'outputs-backup');
  const manifest = await backupDatabase(s.w.url, join(dir, 'b'));
  assert.equal(manifest.tables.hosted_task_outputs, 1, 'the table is in the manifest, so its rows are counted and checked');
  const c = new Client({ connectionString: s.w.url.replace(/\/[^/?]*\?/, '/postgres?') });
  await c.connect(); await c.query('CREATE DATABASE restored_outputs'); await c.end();
  const target = s.w.url.replace(/\/[^/?]*\?/, '/restored_outputs?');
  await restoreDatabase(target, join(dir, 'b'), { keepSessions: true });
  const r = new Client({ connectionString: target });
  await r.connect();
  try {
    const row = (await r.query('SELECT sha256,size,content FROM hosted_task_outputs WHERE id=$1', [file.id])).rows[0];
    assert.equal(sha(row.content), sha(bytes));
    assert.equal(row.sha256, sha(bytes));
    assert.equal(Number(row.size), bytes.length);
  } finally { await r.end(); }
});

// Spec: MUS-SPEC-13-1275I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275i)
test('a phone gets a single-use, 60-second link for one file it may read; the link works once, for that file only, and is audited as a link', async t => {
  if (skip(t)) return;
  const s = await fixture(t);
  const { lease } = await s.ticket();
  const bytes = Buffer.from('item,ordered,received\nchair,50,46\n');
  const file = (await s.send(s.token, lease, 'variance.csv', bytes)).body.value!;
  const other = (await s.send(s.token, lease, 'second.txt', Buffer.from('second'))).body.value!;
  const vera = await s.w.person('vera', 'viewer'), carol = await s.w.person('carol', 'member');
  await s.w.grant(s.projectId, vera, 'viewer');
  const veraSession = await s.w.session('vera'), carolSession = await s.w.session('carol');

  const made = await s.w.call('server.output.link', { id: file.id }, veraSession) as { path: string; expiresInSeconds: number; name: string; size: number; sha256: string };
  assert.equal(made.expiresInSeconds, 60);
  assert.deepEqual([made.name, made.size, made.sha256], ['variance.csv', bytes.length, sha(bytes)]);
  assert.match(made.path, new RegExp(`^/api/outputs/${file.id}\\?link=ol_[A-Za-z0-9_-]{43}$`));
  // No sign-in header at all: the link is the proof, for this one file.
  const wrongFile = await s.getPath(made.path.replace(file.id, other.id));
  assert.equal(wrongFile.status, 401, 'a link made for one file opens no other');
  assert.equal((await s.getPath(made.path)).status, 401, 'and a link spent on the wrong file is gone');
  const second = await s.w.call('server.output.link', { id: file.id }, veraSession) as { path: string };
  const opened = await s.getPath(second.path);
  assert.equal(opened.status, 200);
  assert.ok(Buffer.from(await opened.arrayBuffer()).equals(bytes));
  assert.match(opened.headers.get('content-disposition') ?? '', /^attachment; /);
  assert.equal(opened.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await s.getPath(second.path)).status, 401, 'a link works once');
  const linked = (await s.w.store.listAudit(50)).filter(a => a.action === 'output.downloaded' && a.target === `output:${file.id}` && (a.detail as Record<string, unknown>).via === 'link');
  assert.equal(linked.length, 1, 'the link download is audited once, as a link');

  // Nobody gets a link for a file they could not open, and a worker or a missing file gets none.
  await assert.rejects(s.w.call('server.output.link', { id: file.id }, carolSession), /not found/i);
  await assert.rejects(s.w.call('server.output.link', { id: uuid() }, veraSession), /not found/i);
  await assert.rejects(s.w.call('server.output.link', { id: file.id }, { via: 'worker', worker: { id: s.worker.id }, user: s.w.adminSession.user } as Principal), /signed-in person/i);
  // A removed file has no link, and a link made before the removal serves nothing.
  const late = await s.w.call('server.output.link', { id: file.id }, s.w.adminSession) as { path: string };
  await s.w.call('server.output.remove', { id: file.id }, s.w.adminSession);
  assert.equal((await s.getPath(late.path)).status, 410);
  await assert.rejects(s.w.call('server.output.link', { id: file.id }, s.w.adminSession), /removed/i);
  void carol;
});

// Spec: MUS-SPEC-13-1275J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275j)
test('a download link expires after a minute, is spent by any attempt, is limited per person and dies with its session or person', () => {
  let now = 1_000_000;
  const links = new OutputLinks({ now: () => now });
  const person = (id: string, via: Principal['via'] = 'session') => ({ via, user: { id }, session: { id: `s-${id}` } }) as unknown as Principal;
  const ann = person('ann'), file = randomUUID();
  const fresh = links.mint(ann, file)!;
  assert.equal(fresh.expiresInSeconds, 60);
  now += 59_999;
  assert.ok(links.consume(fresh.link, file), 'still good just before a minute');
  const late = links.mint(ann, file)!;
  now += 60_000;
  assert.equal(links.consume(late.link, file), null, 'expired at a minute');
  assert.equal(links.size, 0, 'an expired link is not kept');
  const wrong = links.mint(ann, file)!;
  assert.equal(links.consume(wrong.link, randomUUID()), null);
  assert.equal(links.consume(wrong.link, file), null, 'an attempt for the wrong file spends the link');
  assert.equal(links.consume('ol_short', file), null);
  assert.equal(links.consume(42, file), null);
  assert.equal(links.mint(person('w', 'worker'), file), null, 'a worker credential never gets a link');
  for (let i = 0; i < 20; i++) assert.ok(links.mint(ann, file));
  assert.equal(links.mint(ann, file), null, 'twenty at a time per person');
  assert.ok(links.mint(person('bob'), file), 'one person at the limit does not stop another');
  links.forget(p => p.user.id === 'ann');
  assert.equal(links.size, 1, 'only the revoked person\'s links are gone');
});
