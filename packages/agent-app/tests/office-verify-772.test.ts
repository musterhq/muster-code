// #1228: office_verify reopens a saved .docx or .xlsx and checks what a render cannot show: the file opens, formula
// cells keep their cached values, tracked changes and comments survive, and what changed against the pre-edit copy.
import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {realpathSync} from 'node:fs';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {OFFICE_TOOL_NAMES, officeMcpServerSource, officeNote, runOfficeTool, type OfficeToolDeps, type OfficeToolResult} from '../src/runtime/office-agent-tools.ts';

async function directory(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), 'muster-office-verify-'));
  t.after(() => rm(path, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  return realpathSync(path);
}
function deps(cwd: string): OfficeToolDeps {
  return {
    libraries: {ensure: async () => { throw new Error('not used'); }},
    render: async () => { throw new Error('not used'); },
    rendersDir: join(cwd, '.renders'), cwd: () => cwd, progress: () => {},
  };
}
const textOf = (result: OfficeToolResult) => result.content.map(part => part.type === 'text' ? part.text : '').join('\n');
const verify = (cwd: string, args: Record<string, unknown>) => runOfficeTool(deps(cwd), 'chat-1', 'office_verify', args);

/** A budget: C2..C12 are inputs, C13 sums them. `cached` decides whether C13 is saved with its value. */
async function budget(path: string, {cached, c7 = 700}: {cached: boolean; c7?: number}) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Budget');
  sheet.getCell('A1').value = 'Item'; sheet.getCell('C1').value = 'Amount';
  let total = 0;
  for (let row = 2; row <= 12; row++) {
    const amount = row === 7 ? c7 : row * 100; total += amount;
    sheet.getCell(`A${row}`).value = `Line ${row}`; sheet.getCell(`C${row}`).value = amount;
  }
  sheet.getCell('A13').value = 'Total';
  sheet.getCell('C13').value = cached ? {formula: 'SUM(C2:C12)', result: total} : {formula: 'SUM(C2:C12)'} as ExcelJS.CellFormulaValue;
  await workbook.xlsx.writeFile(path);
}

// Spec: MUS-SPEC-21-1228A (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1228a)
test('an xlsx saved without cached values fails, naming C13', async t => {
  const dir = await directory(t);
  await budget(join(dir, 'budget.before.xlsx'), {cached: true});
  await budget(join(dir, 'budget.xlsx'), {cached: false, c7: 4200});
  const result = await verify(dir, {path: 'budget.xlsx', before: 'budget.before.xlsx'});
  const text = textOf(result);
  assert.equal(result.isError, true, text);
  assert.match(text, /FAILED/);
  assert.match(text, /Budget!C13/);
  assert.match(text, /no cached value/i);
  assert.match(text, /Budget!C7: 700 → 4200/, 'the cell diff against the pre-edit copy is reported');
  assert.match(text, /Do not say the work is done/);
});

// Spec: MUS-SPEC-21-1228B (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1228b)
test('an xlsx whose formulas keep their cached values passes and lists the changed cells', async t => {
  const dir = await directory(t);
  await budget(join(dir, 'before.xlsx'), {cached: true});
  await budget(join(dir, 'after.xlsx'), {cached: true, c7: 4200});
  const result = await verify(dir, {path: join(dir, 'after.xlsx'), before: join(dir, 'before.xlsx')});
  const text = textOf(result);
  assert.ok(!result.isError, text);
  assert.match(text, /PASSED/);
  assert.match(text, /Budget!C7: 700 → 4200/);
  assert.match(text, /Budget!C13: =SUM\(C2:C12\) \(7700\) → =SUM\(C2:C12\) \(11200\)/);
  assert.match(text, /2 cells changed/);
  // Without a pre-edit copy (a new file) the checks still run and the diff is skipped.
  const alone = textOf(await verify(dir, {path: 'after.xlsx'}));
  assert.match(alone, /PASSED/); assert.match(alone, /No pre-edit copy/);
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
/** A .docx whose document.xml body is `body`, optionally with a comments part. */
async function docx(path: string, body: string, comments = 0) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`);
  if (comments) zip.file('word/comments.xml', `<?xml version="1.0" encoding="UTF-8"?><w:comments ${W}>${Array.from({length: comments}, (_, i) => `<w:comment w:id="${i}" w:author="Ana"><w:p><w:r><w:t>Note ${i}</w:t></w:r></w:p></w:comment>`).join('')}</w:comments>`);
  await writeFile(path, await zip.generateAsync({type: 'nodebuffer'}));
}
const para = (inner: string) => `<w:p>${inner}</w:p>`;
const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const TRACKED = para(`${run('Growth was ')}<w:ins w:id="1" w:author="Ana" w:date="2026-12-30T10:00:00Z">${run('strong')}</w:ins><w:del w:id="2" w:author="Ana" w:date="2026-12-30T10:00:00Z"><w:r><w:delText>flat</w:delText></w:r></w:del>${run('.')}`);

// Spec: MUS-SPEC-21-1228C (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1228c)
test('a docx whose tracked changes and comments are dropped fails, naming the lost text', async t => {
  const dir = await directory(t);
  await docx(join(dir, 'report.before.docx'), para(run('Intro')) + TRACKED, 1);
  // What a script that reads paragraph text and writes it back leaves: the inserted and deleted text are both gone.
  await docx(join(dir, 'report.docx'), para(run('Intro')) + para(run('Growth was .')));
  const result = await verify(dir, {path: 'report.docx', before: 'report.before.docx'});
  const text = textOf(result);
  assert.equal(result.isError, true, text);
  assert.match(text, /FAILED/);
  assert.match(text, /2 tracked changes from the pre-edit copy are gone/);
  assert.match(text, /inserted "strong" \(Ana\)/);
  assert.match(text, /deleted "flat" \(Ana\)/);
  assert.match(text, /1 comment from the pre-edit copy is gone/);
  assert.match(text, /¶2: "Growth was \[\+strong\+\]\[-flat-\]\." → "Growth was \."/, 'the paragraph diff shows what changed');
});

// Spec: MUS-SPEC-21-1228D (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1228d)
test('a docx edited around its tracked changes passes and reports the paragraph diff', async t => {
  const dir = await directory(t);
  await docx(join(dir, 'before.docx'), para(run('Draft')) + TRACKED, 1);
  await docx(join(dir, 'after.docx'), para(run('Final')) + TRACKED + para(run('A new closing line.')), 1);
  const result = await verify(dir, {path: 'after.docx', before: 'before.docx'});
  const text = textOf(result);
  assert.ok(!result.isError, text);
  assert.match(text, /PASSED/);
  assert.match(text, /Tracked changes: 2 in the pre-edit copy, 2 now/);
  assert.match(text, /¶1: "Draft" → "Final"/);
  assert.match(text, /\+ ¶3: "A new closing line\."/);
});

// Spec: MUS-SPEC-21-1228E (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1228e)
test('a saved file that does not open fails, and only docx and xlsx are checked', async t => {
  const dir = await directory(t);
  await budget(join(dir, 'ok.xlsx'), {cached: true});
  const bytes = await readFile(join(dir, 'ok.xlsx'));
  await writeFile(join(dir, 'cut.xlsx'), bytes.subarray(0, Math.floor(bytes.length / 2)));
  const cut = await verify(dir, {path: 'cut.xlsx'});
  assert.equal(cut.isError, true); assert.match(textOf(cut), /FAILED/); assert.match(textOf(cut), /does not open/);
  // Broken XML inside a valid zip.
  await docx(join(dir, 'broken.docx'), para('<w:r><w:t>Unclosed</w:r>'));
  const broken = await verify(dir, {path: 'broken.docx'});
  assert.equal(broken.isError, true); assert.match(textOf(broken), /word\/document\.xml/);
  const missing = await verify(dir, {path: 'nope.docx'});
  assert.equal(missing.isError, true); assert.match(textOf(missing), /does not open|no such file|not found/i);
  const pptx = await verify(dir, {path: 'deck.pptx'});
  assert.equal(pptx.isError, true); assert.match(textOf(pptx), /\.docx and \.xlsx/);
  assert.equal((await verify(dir, {})).isError, true);
});

// Spec: MUS-SPEC-21-1228F (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-1228f)
test('the muster_office server offers office_verify and the note and skills require it before saying done', async () => {
  assert.ok(OFFICE_TOOL_NAMES.has('office_verify'));
  assert.match(officeMcpServerSource(), /"name":"office_verify"/);
  assert.match(officeNote('/skills'), /office_verify/);
  for (const name of ['documents', 'spreadsheets']) {
    const skill = await readFile(join(import.meta.dirname, '..', 'resources', 'skills', name, 'SKILL.md'), 'utf8');
    assert.match(skill, /office_verify/, `${name} names office_verify`);
    assert.match(skill, /before you say (the work|it) is done/i, `${name} requires a passed check before "done"`);
    assert.match(skill, /tell the person/i, `${name} says to report flagged items`);
  }
});
