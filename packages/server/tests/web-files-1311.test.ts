import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
// @ts-expect-error the app package owns this library and its types
import ExcelJS from '../../agent-app/node_modules/exceljs/excel.js';
import { leadServer, type Who } from './lead-harness.ts';
import { skip } from './worker-harness.ts';

const SHIM = readFileSync(fileURLToPath(new URL('../web/shim.js', import.meta.url)), 'utf8');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

/** The page's own bridge script, unchanged, with one person's session. The page around it (location, a link that saves a file) is a stand-in; the requests are real. */
function page(url: string, who: Who, secure = true) {
  const saved: { name: string; bytes: Buffer }[] = [], blobs = new Map<string, Blob>(), gone: string[] = [];
  const window: Record<string, any> = { ...(secure ? { crypto: globalThis.crypto } : {}), dispatchEvent() {}, addEventListener() {} };
  const context = vm.createContext({
    window, crypto: window.crypto, console, setTimeout, Blob, TextDecoder, Uint8Array, Event,
    location: { protocol: 'http:', host: new URL(url).host, pathname: '/', search: '', replace: (to: string) => gone.push(to) },
    localStorage: { getItem: () => null, setItem() {} }, WebSocket: class {},
    URL: { createObjectURL: (blob: Blob) => { const key = `blob:${blobs.size}`; blobs.set(key, blob); return key; }, revokeObjectURL() {} },
    document: { body: { appendChild() {} }, getElementById: () => null, createElement: () => { const a: any = { remove() {}, click() { void blobs.get(a.href)!.arrayBuffer().then(b => saved.push({ name: a.download, bytes: Buffer.from(b) })); } }; return a; } },
    FileReader: class { result = ''; onload?: () => void; readAsDataURL(blob: Blob) { void blob.arrayBuffer().then(b => { this.result = `data:${blob.type};base64,${Buffer.from(b).toString('base64')}`; this.onload?.(); }); } },
    fetch: (path: string, init: RequestInit = {}) => fetch(`${url}${path}`, { ...init, headers: { ...init.headers as Record<string, string>, origin: url, cookie: who.cookie } }),
  });
  vm.runInContext(SHIM, context);
  return { invoke: (command: string, input: object): Promise<any> => window.muster.invoke(command, input), saved, gone };
}

// Spec: MUS-SPEC-13-1311W (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311w)
test('In the web app a person who decides on a ticket opens, saves and removes the files it was handed in with, and nobody else gets them', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), projectId = await b.project('Shop'), coder = await b.worker(projectId, 'coder');
  await b.ok(b.owner, 'project.tasks.add', { projectId, title: 'Correct the refund', acceptance: '', dependencies: [], owner: { kind: 'user', id: coder.id }, requestId: 'add-1' });
  const patch = 'diff --git a/naïve.ts b/naïve.ts\n--- a/naïve.ts\n+++ b/naïve.ts\n@@ -1 +1 @@\n-a\n+b\n', long = 'x'.repeat(2 * 1024 * 1024 + 5);
  await b.runWorker(coder, job => {
    const out = join(job.workDir, 'outputs'); mkdirSync(out, { recursive: true });
    for (const [name, bytes] of [['fix.patch', patch], ['long.log', long], ['screen.png', PNG], ['report.pdf', '%PDF-1.4\n%%EOF\n']] as const) writeFileSync(join(out, name), bytes);
    return { ok: true, entries: ['Update: ready.'], usage: { provider: 'fake', model: 'fake-model', inputTokens: 1, outputTokens: 1, costUsd: 0.01, durationMs: 1, synthetic: true } };
  });
  const rows = (await b.db.query('SELECT id,name,sha256 FROM hosted_task_outputs ORDER BY name')).rows as { id: string; name: string; sha256: string }[];
  const file = (name: string) => { const row = rows.find(r => r.name === name)!; return { id: row.id, sha256: row.sha256 }; };
  const reviewer = await b.person('reviewer', projectId, 'editor'), reader = await b.person('reader', projectId, 'viewer'), stranger = await b.person('stranger');

  for (const secure of [true, false]) {
    const web = page(b.url, reviewer, secure), opened = await web.invoke('paperclip.file.fetch', file('fix.patch'));
    assert.deepEqual([opened.kind, opened.name, opened.size], ['cached', 'fix.patch', Buffer.byteLength(patch)]);
    const shown = await web.invoke('paperclip.output.preview', { path: opened.path });
    assert.deepEqual([shown.kind, shown.text, shown.truncated], ['text', patch, false], `the patch is readable (secure page: ${secure})`);
    // A file that is not the one the ticket showed is never opened, with or without the browser's own checksum.
    await assert.rejects(web.invoke('paperclip.file.fetch', { ...file('fix.patch'), sha256: sha('something else') }), /checksum mismatch/);
  }
  const web = page(b.url, reviewer), preview = async (name: string) => web.invoke('paperclip.output.preview', { path: (await web.invoke('paperclip.file.fetch', file(name))).path });
  const log = await preview('long.log'); assert.deepEqual([log.kind, log.text.length, log.truncated], ['text', 2 * 1024 * 1024, true]);
  assert.equal((await preview('screen.png')).dataUrl, `data:image/png;base64,${PNG.toString('base64')}`);
  const saved = await web.invoke('paperclip.file.save', file('screen.png')); assert.deepEqual([saved.saved, saved.fileName], [true, 'screen.png']);
  await new Promise(done => setTimeout(done, 20));
  assert.deepEqual(web.saved.map(x => [x.name, sha(x.bytes)]), [['screen.png', sha(PNG)]]);

  await assert.rejects(page(b.url, stranger).invoke('paperclip.file.fetch', file('fix.patch')), /not found/i);
  const looking = page(b.url, reader); assert.equal((await looking.invoke('paperclip.file.fetch', file('fix.patch'))).name, 'fix.patch');
  await assert.rejects(looking.invoke('paperclip.file.remove', { id: file('fix.patch').id }));
  const ended = page(b.url, { cookie: 'x=y', csrf: '' }); await assert.rejects(ended.invoke('paperclip.file.fetch', file('fix.patch')), /Signed out/); assert.match(ended.gone[0]!, /^\/login/);
  await web.invoke('paperclip.file.remove', { id: file('fix.patch').id });
  await assert.rejects(web.invoke('paperclip.file.fetch', file('fix.patch')), /removed/i);
  // Every copy that left the server is in the audit log under the person who took it.
  const trail = (await b.db.query("SELECT actor,count(*)::int n FROM audit WHERE action='output.downloaded' GROUP BY actor")).rows as { actor: string; n: number }[];
  assert.deepEqual(new Map(trail.map(r => [r.actor, r.n])).get(`user:${reader.id}`), 1);
  assert.equal(trail.some(r => r.actor === `user:${stranger.id}`), false);
});

// Spec: MUS-SPEC-13-1311Y (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311y)
test('In the web app a spreadsheet and a PDF an agent handed in are readable in place by the people of the project and by nobody else', async t => {
  if (skip(t)) return;
  const b = await leadServer(t), projectId = await b.project('Payables'), clerk = await b.worker(projectId, 'clerk');
  await b.ok(b.owner, 'project.tasks.add', { projectId, title: 'Read INV-900', acceptance: '', dependencies: [], owner: { kind: 'user', id: clerk.id }, requestId: 'add-1' });
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('INV-900'); sheet.addRow(['Received', 46]); sheet.getCell('A2').value = 'Total'; sheet.getCell('B2').value = { formula: 'B1*100', result: 4600 };
  const xlsx = Buffer.from(await book.xlsx.writeBuffer() as ArrayBuffer), pdf = Buffer.from('%PDF-1.4\n%%EOF\n'), broken = Buffer.from('PK\u0003\u0004 not a workbook');
  await b.runWorker(clerk, job => {
    const out = join(job.workDir, 'outputs'); mkdirSync(out, { recursive: true });
    for (const [name, bytes] of [['invoice.xlsx', xlsx], ['invoice.pdf', pdf], ['broken.xlsx', broken], ['letter.docx', Buffer.concat([broken, Buffer.from('letter')])]] as const) writeFileSync(join(out, name), bytes);
    return { ok: true, entries: ['Update: ready.'], usage: { provider: 'fake', model: 'fake-model', inputTokens: 1, outputTokens: 1, costUsd: 0.01, durationMs: 1, synthetic: true } };
  });
  const rows = (await b.db.query('SELECT id,name,sha256 FROM hosted_task_outputs')).rows as { id: string; name: string; sha256: string }[], id = (name: string) => rows.find(r => r.name === name)!.id;
  const reader = await b.person('reader', projectId, 'viewer'), stranger = await b.person('stranger'), web = page(b.url, reader);
  const preview = async (name: string) => web.invoke('paperclip.output.preview', { path: (await web.invoke('paperclip.file.fetch', { id: id(name) })).path });

  const table = await preview('invoice.xlsx');
  assert.equal(table.kind, 'workbook', table.reason); assert.equal(table.workbook.revision, sha(xlsx));
  assert.deepEqual([table.workbook.sheets[0].name, table.workbook.sheets[0].rows, table.workbook.sheets[0].formulas.B2], ['INV-900', [['Received', '46'], ['Total', '4600']], 'B1*100']);
  const pages = await preview('invoice.pdf'); assert.equal(pages.kind, 'document'); assert.deepEqual(Buffer.from(pages.document.base64, 'base64'), pdf); assert.equal(pages.document.revision, sha(pdf));
  const bad = await preview('broken.xlsx'); assert.equal(bad.kind, 'binary'); assert.match(bad.reason, /Invalid XLSX/);
  assert.deepEqual([(await preview('letter.docx')).kind, (await preview('letter.docx')).reason], ['binary', undefined]);

  // The rows are behind the same rule as the file itself, and leave the same trail.
  await assert.rejects(page(b.url, stranger).invoke('server.output.workbook', { id: id('invoice.xlsx') }), /not found/i);
  await assert.rejects(web.invoke('server.output.workbook', { id: id('invoice.pdf') }), /not a spreadsheet/);
  const trail = (await b.db.query("SELECT actor,target FROM audit WHERE action='output.previewed'")).rows as { actor: string; target: string }[];
  assert.deepEqual(new Set(trail.map(r => r.target)), new Set([`output:${id('invoice.xlsx')}`, `output:${id('broken.xlsx')}`])); assert.ok(trail.every(r => r.actor === `user:${reader.id}`));
});
