/**
 * #1228: office_verify. An agent edits .docx and .xlsx files with scripts and used to check them only by looking at a
 * render. Some losses never show in a render: a save that drops the cached values of formula cells (previews and other
 * readers then show them empty), or a rewrite of a paragraph's text that drops its tracked changes and comments.
 * This reopens the saved file and checks:
 *
 *  - it opens: a readable zip whose main parts are there and whose XML parts are well formed;
 *  - xlsx: every formula cell has a cached value, naming each cell that has none;
 *  - docx: every tracked change (insertion, deletion, move) and comment of the pre-edit copy is still there;
 *  - with a pre-edit copy: which cells or paragraphs changed.
 *
 * No dependencies: node:zlib reads the zip and a small scanner reads the XML, with size limits so a hostile file
 * cannot exhaust memory.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';

const LIMITS = { fileBytes: 64 * 1024 * 1024, entries: 20_000, partBytes: 64 * 1024 * 1024, totalBytes: 160 * 1024 * 1024 };
const MAX_LISTED = 40;
const SNIPPET = 120;

export type OfficeVerifyKind = 'docx' | 'xlsx';
export interface OfficeVerifyReport {
  file: string;
  kind: OfficeVerifyKind;
  /** What fails the check; empty when it passed. */
  problems: string[];
  /** What was checked, one line each. */
  checked: string[];
  /** What changed against the pre-edit copy; undefined without one. */
  changes?: string[];
  before?: string;
}

export function officeVerifyKind(file: string): OfficeVerifyKind | null {
  const ext = path.extname(file).toLowerCase();
  return ext === '.docx' || ext === '.docm' ? 'docx' : ext === '.xlsx' || ext === '.xlsm' ? 'xlsx' : null;
}

class NotOpening extends Error {}

/** The entries of a zip, inflated, within LIMITS. Throws NotOpening with the reason when it is not a readable zip. */
export function readZip(data: Buffer): Map<string, Buffer> {
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i--) if (data.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new NotOpening('it is not a complete zip (no end of central directory; the file may be cut short)');
  const count = data.readUInt16LE(end + 10), size = data.readUInt32LE(end + 12), start = data.readUInt32LE(end + 16);
  if (count === 0xffff || start === 0xffffffff) throw new NotOpening('it is a ZIP64 archive, which is too large to check');
  if (count > LIMITS.entries) throw new NotOpening(`it has more than ${LIMITS.entries} parts`);
  if (start + size > end) throw new NotOpening('its zip directory is damaged');
  const entries = new Map<string, Buffer>();
  let pos = start, total = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || data.readUInt32LE(pos) !== 0x02014b50) throw new NotOpening('its zip directory is damaged');
    const flags = data.readUInt16LE(pos + 8), method = data.readUInt16LE(pos + 10);
    const packedSize = data.readUInt32LE(pos + 20), inflated = data.readUInt32LE(pos + 24);
    const nameLength = data.readUInt16LE(pos + 28), extra = data.readUInt16LE(pos + 30), comment = data.readUInt16LE(pos + 32), local = data.readUInt32LE(pos + 42);
    const name = data.subarray(pos + 46, pos + 46 + nameLength).toString('utf8');
    pos += 46 + nameLength + extra + comment;
    if (flags & 1) throw new NotOpening(`${name} is encrypted`);
    if (inflated > LIMITS.partBytes || (total += inflated) > LIMITS.totalBytes) throw new NotOpening('it is too large to check');
    if (local + 30 > start || data.readUInt32LE(local) !== 0x04034b50) throw new NotOpening(`${name} is damaged`);
    const offset = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    if (offset + packedSize > start) throw new NotOpening(`${name} is damaged`);
    if (method !== 0 && method !== 8) throw new NotOpening(`${name} uses an unknown compression`);
    if (name.endsWith('/')) continue;
    const packed = data.subarray(offset, offset + packedSize);
    let bytes: Buffer;
    try { bytes = method === 0 ? Buffer.from(packed) : inflateRawSync(packed, { maxOutputLength: Math.max(1, inflated) }); } catch { throw new NotOpening(`${name} does not decompress`); }
    if (bytes.length !== inflated) throw new NotOpening(`${name} is damaged (size does not match)`);
    entries.set(name, bytes);
  }
  return entries;
}

// ---- XML ----------------------------------------------------------------------------------------------------------

const TOKEN = /<(?:!--[\s\S]*?-->|!\[CDATA\[[\s\S]*?\]\]>|\?[\s\S]*?\?>|!DOCTYPE[^>]*>|(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>)/y;

/** Null when `xml` is well formed (balanced, one root, no stray markup); otherwise why not. */
export function xmlProblem(xml: string): string | null {
  const stack: string[] = [];
  let i = 0, roots = 0;
  while ((i = xml.indexOf('<', i)) >= 0) {
    TOKEN.lastIndex = i;
    const match = TOKEN.exec(xml);
    if (!match) return `bad markup at character ${i}`;
    i = TOKEN.lastIndex;
    const [, close, name, , selfClose] = match;
    if (!name) continue;
    if (close) {
      const open = stack.pop();
      if (open !== name) return open ? `<${open}> is closed by </${name}>` : `</${name}> closes nothing`;
    } else if (!selfClose) {
      if (!stack.length) roots++;
      stack.push(name);
    } else if (!stack.length) roots++;
  }
  if (stack.length) return `<${stack[stack.length - 1]}> is never closed`;
  if (roots !== 1) return roots ? 'it has more than one root element' : 'it has no root element';
  return null;
}

const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => {
  const lower = entity.toLowerCase();
  if (lower[0] === '#') { const code = lower[1] === 'x' ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10); return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : ''; }
  return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[lower] ?? '';
});
function attrs(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of source.matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[match[1]!] = decode(match[2] ?? match[3] ?? '');
  return out;
}
/** Every tag in order, with the text before it. */
function* tags(xml: string): Generator<{ close: boolean; name: string; attrs: string; selfClose: boolean; text: string }> {
  let i = 0, last = 0;
  while ((i = xml.indexOf('<', i)) >= 0) {
    TOKEN.lastIndex = i;
    const match = TOKEN.exec(xml);
    if (!match) return;
    const text = xml.slice(last, i);
    i = last = TOKEN.lastIndex;
    if (!match[2]) continue;
    yield { close: !!match[1], name: match[2], attrs: match[3] ?? '', selfClose: !!match[4], text };
  }
}
const snippet = (text: string) => { const flat = text.replace(/\s+/g, ' ').trim(); return flat.length > SNIPPET ? `${flat.slice(0, SNIPPET - 1)}…` : flat; };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
function listed(lines: string[]): string[] {
  return lines.length > MAX_LISTED ? [...lines.slice(0, MAX_LISTED), `…and ${lines.length - MAX_LISTED} more`] : lines;
}

/** Checks that each named XML part exists and is well formed; returns the problems. */
function partProblems(entries: Map<string, Buffer>, required: string[]): string[] {
  const problems: string[] = [];
  for (const name of required) if (!entries.has(name)) problems.push(`The file does not open: ${name} is missing.`);
  for (const [name, bytes] of entries) {
    if (!/\.(xml|rels)$/i.test(name)) continue;
    const why = xmlProblem(bytes.toString('utf8'));
    if (why) problems.push(`The file does not open cleanly: ${name} is not well-formed XML (${why}).`);
  }
  return problems;
}

// ---- xlsx ---------------------------------------------------------------------------------------------------------

interface Cell { formula?: string; value?: string; cached: boolean }
interface Workbook { sheets: { name: string; cells: Map<string, Cell> }[] }

function resolveTarget(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  return path.posix.normalize(path.posix.join('xl', target));
}
function readWorkbook(entries: Map<string, Buffer>): Workbook {
  // Element prefixes dropped (`<x:c>` reads as `<c>`): some writers prefix the spreadsheet namespace.
  const xml = (name: string) => (entries.get(name)?.toString('utf8') ?? '').replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, '<$1');
  const rels = new Map<string, string>();
  for (const match of xml('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*)\/?>/g)) { const a = attrs(match[1]!); if (a.Id && a.Target) rels.set(a.Id, resolveTarget(a.Target)); }
  const shared: string[] = [];
  for (const match of xml('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) {
    const body = (match[1] ?? '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    shared.push([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => decode(t[1]!)).join(''));
  }
  const sheets: Workbook['sheets'] = [];
  for (const match of xml('xl/workbook.xml').matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const a = attrs(match[1]!);
    const target = rels.get(a['r:id'] ?? Object.entries(a).find(([key]) => /:id$/.test(key))?.[1] ?? '');
    const cells = new Map<string, Cell>();
    const source = target ? xml(target) : '';
    for (const c of source.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ca = attrs(c[1]!), body = c[2] ?? '';
      if (!ca.r) continue;
      const f = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(body);
      const v = /<v\b[^>]*?(?:\/>|>([\s\S]*?)<\/v>)/.exec(body);
      const raw = v ? decode(v[1] ?? '') : undefined;
      let value: string | undefined;
      if (ca.t === 'inlineStr') value = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => decode(t[1]!)).join('');
      else if (raw !== undefined) value = ca.t === 's' ? shared[Number(raw)] ?? '' : ca.t === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE') : raw;
      const cell: Cell = { cached: raw !== undefined && (raw !== '' || ca.t === 'str') };
      if (f) { const fa = attrs(f[1]!); cell.formula = f[2] ? decode(f[2]) : fa.t === 'shared' ? `(shared formula ${fa.si ?? '?'})` : '(formula)'; }
      if (value !== undefined) cell.value = value;
      if (cell.formula || (value !== undefined && value !== '')) cells.set(ca.r, cell);
    }
    sheets.push({ name: a.name ?? `Sheet${sheets.length + 1}`, cells });
  }
  return { sheets };
}
const ref = (sheet: string, cell: string) => `${/^[A-Za-z_][\w.]*$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`}!${cell}`;
const show = (cell: Cell | undefined) => !cell ? '(empty)' : cell.formula ? `=${cell.formula} (${cell.cached ? snippet(cell.value ?? '') : 'no cached value'})` : snippet(cell.value ?? '');
const cellOrder = (a: string, b: string) => {
  const parse = (r: string) => { const m = /^([A-Z]+)(\d+)$/.exec(r); if (!m) return [0, 0]; let col = 0; for (const ch of m[1]!) col = col * 26 + ch.charCodeAt(0) - 64; return [Number(m[2]), col]; };
  const [ra, ca] = parse(a), [rb, cb] = parse(b);
  return ra! - rb! || ca! - cb!;
};

function verifyXlsx(after: Map<string, Buffer>, before: Map<string, Buffer> | undefined, report: OfficeVerifyReport): void {
  const workbook = readWorkbook(after);
  if (!workbook.sheets.length) { report.problems.push('The file does not open: the workbook lists no sheets.'); return; }
  const missing: string[] = [];
  let formulas = 0;
  for (const sheet of workbook.sheets) for (const [address, cell] of [...sheet.cells].sort(([a], [b]) => cellOrder(a, b))) {
    if (!cell.formula) continue;
    formulas++;
    if (!cell.cached) missing.push(ref(sheet.name, address));
  }
  report.checked.push(`Opens: yes (${plural(workbook.sheets.length, 'sheet')}: ${workbook.sheets.map(s => s.name).join(', ')}).`);
  report.checked.push(`Formulas: ${plural(formulas, 'formula cell')}, ${missing.length ? `${missing.length} with no cached value` : 'all with cached values'}.`);
  if (missing.length) report.problems.push(`${plural(missing.length, 'formula cell has', 'formula cells have')} no cached value, so previews and other readers show ${missing.length === 1 ? 'it' : 'them'} empty: ${listed(missing).join(', ')}. Give each its result (\`{ formula, result }\` in exceljs), or tell the person which cells have no saved value.`);
  if (!before) return;
  const old = readWorkbook(before);
  const changes: string[] = [];
  let changed = 0, added = 0, removed = 0;
  const oldNames = new Set(old.sheets.map(s => s.name)), newNames = new Set(workbook.sheets.map(s => s.name));
  for (const name of oldNames) if (!newNames.has(name)) changes.push(`Sheet ${name} was removed.`);
  for (const name of newNames) if (!oldNames.has(name)) changes.push(`Sheet ${name} was added.`);
  for (const sheet of workbook.sheets) {
    const previous = old.sheets.find(s => s.name === sheet.name)?.cells ?? new Map<string, Cell>();
    const addresses = [...new Set([...previous.keys(), ...sheet.cells.keys()])].sort(cellOrder);
    for (const address of addresses) {
      const a = previous.get(address), b = sheet.cells.get(address);
      if (a && b && a.formula === b.formula && a.value === b.value && a.cached === b.cached) continue;
      if (!a) added++; else if (!b) removed++; else changed++;
      changes.push(`${ref(sheet.name, address)}: ${show(a)} → ${show(b)}`);
    }
  }
  const counts = [changed && plural(changed, 'cell') + ' changed', added && plural(added, 'cell') + ' filled', removed && plural(removed, 'cell') + ' emptied'].filter(Boolean);
  report.changes = counts.length || changes.length ? [`${counts.join(', ') || 'Sheets changed'}:`, ...listed(changes)] : ['No cell content changed.'];
}

// ---- docx ---------------------------------------------------------------------------------------------------------

interface Revision { type: 'inserted' | 'deleted' | 'moved from' | 'moved to' | 'formatting changed'; author: string; text: string }
interface DocText { paragraphs: string[]; revisions: Revision[]; comments: number }

const REVISION_TAGS: Record<string, Revision['type']> = { 'w:ins': 'inserted', 'w:del': 'deleted', 'w:moveFrom': 'moved from', 'w:moveTo': 'moved to', 'w:rPrChange': 'formatting changed', 'w:pPrChange': 'formatting changed' };
const TEXT_PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;

function readDocument(entries: Map<string, Buffer>): DocText {
  const paragraphs: string[] = [], revisions: Revision[] = [];
  const names = [...entries.keys()].filter(name => TEXT_PARTS.test(name)).sort((a, b) => (a === 'word/document.xml' ? -1 : b === 'word/document.xml' ? 1 : a.localeCompare(b)));
  for (const name of names) {
    const open: { revision: Revision; mark: string }[] = [];
    let paragraph = '', inText = false, inProps = 0;
    const append = (text: string) => {
      paragraph += text;
      for (const entry of open) entry.revision.text += text;
    };
    for (const tag of tags(entries.get(name)!.toString('utf8'))) {
      if (inText && tag.text) append(decode(tag.text));
      const type = REVISION_TAGS[tag.name];
      if (type) {
        if (tag.close) {
          const entry = open.pop();
          if (entry) { if (entry.mark) paragraph += entry.mark === '+' ? '+]' : '-]'; revisions.push(entry.revision); }
        } else {
          const a = attrs(tag.attrs);
          const revision: Revision = { type, author: a['w:author'] ?? '', text: '' };
          if (tag.selfClose || inProps) { if (tag.selfClose) revisions.push(revision); else open.push({ revision, mark: '' }); }
          else {
            const mark = type === 'inserted' || type === 'moved to' ? '+' : type === 'deleted' || type === 'moved from' ? '-' : '';
            if (mark) paragraph += mark === '+' ? '[+' : '[-';
            open.push({ revision, mark });
          }
        }
        continue;
      }
      if (tag.name === 'w:rPr' || tag.name === 'w:pPr') { if (!tag.selfClose) inProps += tag.close ? -1 : 1; continue; }
      if (tag.name === 'w:t' || tag.name === 'w:delText' || tag.name === 'w:instrText') { inText = !tag.close && !tag.selfClose && tag.name !== 'w:instrText'; continue; }
      if (!tag.close && (tag.name === 'w:tab' || tag.name === 'w:br' || tag.name === 'w:cr')) { append(tag.name === 'w:tab' ? '\t' : ' '); continue; }
      if (tag.close && tag.name === 'w:p') { paragraphs.push(paragraph.replace(/\[\+\+\]|\[--\]/g, '')); paragraph = ''; }
    }
  }
  const comments = (entries.get('word/comments.xml')?.toString('utf8').match(/<w:comment\b/g) ?? []).length;
  return { paragraphs, revisions, comments };
}
const revisionKey = (r: Revision) => `${r.type}\u0000${r.author}\u0000${r.text}`;
const describe = (r: Revision) => `${r.type}${r.text ? ` "${snippet(r.text)}"` : r.type === 'formatting changed' ? '' : ' (a paragraph mark)'}${r.author ? ` (${r.author})` : ''}`;

/** Lines that differ between two paragraph lists, skipping empty paragraphs; ¶ numbers count every paragraph. */
function paragraphDiff(allA: string[], allB: string[]): string[] {
  const keep = (list: string[]) => list.flatMap((text, index) => text.trim() ? [{ text, n: index + 1 }] : []);
  const ka = keep(allA), kb = keep(allB);
  return lcsDiff(ka.map(p => p.text), kb.map(p => p.text), i => ka[i]!.n, j => kb[j]!.n);
}
/** An LCS over the part between the common start and end; `na`/`nb` give a line's ¶ number. */
function lcsDiff(a: string[], b: string[], na: (i: number) => number, nb: (j: number) => number): string[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const x = a.slice(start, endA), y = b.slice(start, endB);
  const ops: { op: '-' | '+' | '~'; i: number; j: number }[] = [];
  if (x.length * y.length <= 4_000_000) {
    const table = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) table[i]![j] = x[i] === y[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { i++; j++; }
      else if (j < y.length && (i >= x.length || table[i]![j + 1]! > table[i + 1]![j]!)) ops.push({ op: '+', i, j: j++ });
      else ops.push({ op: '-', i: i++, j });
    }
  } else {
    for (let i = 0; i < x.length; i++) ops.push({ op: '-', i, j: 0 });
    for (let j = 0; j < y.length; j++) ops.push({ op: '+', i: x.length, j });
  }
  // A removal next to an addition at the same place reads as one changed paragraph.
  const lines: string[] = [];
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k]!, next = ops[k + 1];
    if (op.op === '-' && next?.op === '+' && next.i === op.i + 1) {
      lines.push(`¶${nb(start + next.j)}: "${snippet(x[op.i]!)}" → "${snippet(y[next.j]!)}"`); k++;
    } else if (op.op === '-') lines.push(`- ¶${na(start + op.i)} (pre-edit copy): "${snippet(x[op.i]!)}"`);
    else lines.push(`+ ¶${nb(start + op.j)}: "${snippet(y[op.j]!)}"`);
  }
  return lines;
}

function verifyDocx(after: Map<string, Buffer>, before: Map<string, Buffer> | undefined, report: OfficeVerifyReport): void {
  const now = readDocument(after);
  report.checked.push(`Opens: yes (${plural(now.paragraphs.length, 'paragraph')}).`);
  if (!before) {
    report.checked.push(`Tracked changes: ${now.revisions.length}. Comments: ${now.comments}.`);
    return;
  }
  const old = readDocument(before);
  const left = new Map<string, number>();
  for (const r of now.revisions) left.set(revisionKey(r), (left.get(revisionKey(r)) ?? 0) + 1);
  const lost: Revision[] = [];
  for (const r of old.revisions) { const n = left.get(revisionKey(r)) ?? 0; if (n) left.set(revisionKey(r), n - 1); else lost.push(r); }
  const added = now.revisions.length - (old.revisions.length - lost.length);
  report.checked.push(`Tracked changes: ${old.revisions.length} in the pre-edit copy, ${now.revisions.length} now${added > 0 ? ` (${added} new)` : ''}.`);
  report.checked.push(`Comments: ${old.comments} in the pre-edit copy, ${now.comments} now.`);
  if (lost.length) report.problems.push(`${plural(lost.length, 'tracked change')} from the pre-edit copy ${lost.length === 1 ? 'is' : 'are'} gone: ${listed(lost.map(describe)).join('; ')}. Edit around tracked changes (keep their w:ins and w:del runs), or, if the person asked you to accept or reject them, say so.`);
  if (now.comments < old.comments) report.problems.push(`${plural(old.comments - now.comments, 'comment')} from the pre-edit copy ${old.comments - now.comments === 1 ? 'is' : 'are'} gone. Keep word/comments.xml and the comment ranges, or, if the person asked you to remove comments, say so.`);
  const diff = paragraphDiff(old.paragraphs, now.paragraphs);
  report.changes = diff.length ? [`${plural(diff.length, 'paragraph change')} ([+inserted+] and [-deleted-] are tracked changes):`, ...listed(diff)] : ['No text changed.'];
}

// ---- entry --------------------------------------------------------------------------------------------------------

async function open(file: string): Promise<Map<string, Buffer>> {
  let stat;
  try { stat = await fs.stat(file); } catch (error) { throw new NotOpening((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'no such file' : String((error as Error).message)); }
  if (!stat.isFile()) throw new NotOpening('it is not a file');
  if (stat.size > LIMITS.fileBytes) throw new NotOpening('it is too large to check');
  return readZip(await fs.readFile(file));
}

/** Reopens `file` (a .docx or .xlsx) and checks it, comparing with `before` (a pre-edit copy) when given. */
export async function verifyOfficeFile(file: string, before?: string): Promise<OfficeVerifyReport> {
  const kind = officeVerifyKind(file);
  if (!kind) throw new Error('office_verify checks .docx and .xlsx files. Render other files with office_render.');
  const report: OfficeVerifyReport = { file, kind, problems: [], checked: [], ...(before ? { before } : {}) };
  let after: Map<string, Buffer>;
  try { after = await open(file); } catch (error) {
    if (!(error instanceof NotOpening)) throw error;
    report.problems.push(`The file does not open: ${error.message}.`);
    return report;
  }
  const main = kind === 'xlsx' ? ['[Content_Types].xml', 'xl/workbook.xml'] : ['[Content_Types].xml', 'word/document.xml'];
  report.problems.push(...partProblems(after, main));
  if (report.problems.length) return report;
  let old: Map<string, Buffer> | undefined;
  if (before) {
    if (officeVerifyKind(before) !== kind) throw new Error(`The pre-edit copy must be a .${kind} too.`);
    try { old = await open(before); } catch (error) {
      if (!(error instanceof NotOpening)) throw error;
      throw new Error(`The pre-edit copy ${before} does not open: ${error.message}.`);
    }
  }
  if (kind === 'xlsx') verifyXlsx(after, old, report); else verifyDocx(after, old, report);
  return report;
}

export function formatOfficeVerifyReport(report: OfficeVerifyReport): string {
  const name = path.basename(report.file);
  const passed = !report.problems.length;
  const lines = [passed ? `office_verify PASSED: ${name} reopened and checked.` : `office_verify FAILED: ${name} (${plural(report.problems.length, 'problem')}).`];
  if (!passed) lines.push('', 'Problems:', ...report.problems.map(p => `- ${p}`));
  if (report.checked.length) lines.push('', 'Checked:', ...report.checked.map(c => `- ${c}`));
  lines.push('');
  if (report.changes) lines.push(`Changes against the pre-edit copy (${report.before}):`, ...report.changes);
  else lines.push('No pre-edit copy was given, so changes were not listed. Copy a file before you edit it and pass the copy as before.');
  lines.push('', passed
    ? 'In your reply, tell the person what changed. This check does not cover layout: look at a render for that.'
    : 'Do not say the work is done. Fix the problems, save and verify again; if one cannot be fixed, tell the person exactly which cells or paragraphs are affected and why.');
  return lines.join('\n');
}
