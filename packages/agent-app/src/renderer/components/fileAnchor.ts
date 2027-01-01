// Anchors for file comments (#1231). A comment used to be only a 0..1 box on a page element, so after the file
// changed it stayed at the same place and landed on other text. It now also keeps what it was made on:
// - text: the selected passage plus a little text before and after it (the W3C TextQuoteSelector shape);
// - cell: the sheet and cell, plus the row's label and the column's heading.
// The comment is placed by finding that again. When it cannot be found the comment is "detached": the caller
// shows it in the list with its quote and never drops it.

export type Box = {left: number; top: number; width: number; height: number};
export type TextAnchor = {kind: 'text'; exact: string; prefix: string; suffix: string; page?: number; start?: number};
export type CellAnchor = {kind: 'cell'; sheet: string; cell: string; end?: string; row: string; rowKey: number; column: string; value: string};
export type Anchor = TextAnchor | CellAnchor;
export type Pin = {surface: string; which: number; label: string; rect: Box; quote: string; body: string; id: number; anchor?: Anchor; revision?: string};
export type QuoteMatch = {page: number; start: number; end: number; exact: boolean; score: number};
export type CellMatch = {r: number; c: number; cell: string; end?: string; moved: boolean};

const CONTEXT = 32, MAX_QUOTE = 500;

/** Text without whitespace, with the index of each kept character in the original. Layout whitespace (line
 * breaks between text-layer items, spaces a selection adds or drops) never decides a match. */
function squeeze(value: string) {
  let text = '';
  const map: number[] = [];
  for (let i = 0; i < value.length; i++) if (!/\s/.test(value[i])) {text += value[i]; map.push(i);}
  return {text, map};
}
function commonTail(a: string, b: string) {let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n;}
function commonHead(a: string, b: string) {let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n;}

/** The anchor for text[start, end) on a page (1-based), trimmed of surrounding whitespace. */
export function quoteAnchor(text: string, start: number, end: number, page?: number): TextAnchor {
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  end = Math.min(end, start + MAX_QUOTE);
  const anchor: TextAnchor = {kind: 'text', exact: text.slice(start, end), prefix: text.slice(Math.max(0, start - CONTEXT), start), suffix: text.slice(end, end + CONTEXT), start};
  if (page) anchor.page = page;
  return anchor;
}

/** Edit distance of the whole needle against the best-matching stretch of hay (free start and end in hay). */
function align(needle: string, hay: string) {
  const m = needle.length, n = hay.length;
  let prev = new Array<number>(n + 1).fill(0), from = Array.from({length: n + 1}, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = new Array<number>(n + 1), start = new Array<number>(n + 1);
    cur[0] = i; start[0] = 0;
    for (let j = 1; j <= n; j++) {
      const sub = prev[j - 1] + (needle[i - 1] === hay[j - 1] ? 0 : 1), skipNeedle = prev[j] + 1, skipHay = cur[j - 1] + 1;
      if (sub <= skipNeedle && sub <= skipHay) {cur[j] = sub; start[j] = from[j - 1];}
      else if (skipNeedle <= skipHay) {cur[j] = skipNeedle; start[j] = from[j];}
      else {cur[j] = skipHay; start[j] = start[j - 1];}
    }
    prev = cur; from = start;
  }
  let best = 0;
  for (let j = 1; j <= n; j++) if (prev[j] < prev[best]) best = j;
  return {distance: prev[best], start: from[best], end: best};
}

/** Finds an anchor's passage in the pages' text. Exact matches win, told apart by the text around them and then by
 * nearness to where the comment was made; otherwise a passage of 8+ characters may match approximately (at least
 * 70% the same). Returns null when the passage is gone. */
export function findQuote(pages: readonly string[], anchor: TextAnchor): QuoteMatch | null {
  const quote = squeeze(anchor.exact).text, prefix = squeeze(anchor.prefix).text, suffix = squeeze(anchor.suffix).text;
  if (!quote) return null;
  const near = (page: number, at: number) => (page === anchor.page ? .05 : 0) - Math.abs(at - (anchor.start ?? at)) / 1e7 - Math.abs(page - (anchor.page ?? page)) / 1e4;
  const context = (text: string, start: number, end: number) =>
    (prefix ? commonTail(text.slice(Math.max(0, start - prefix.length), start), prefix) / prefix.length : 0) +
    (suffix ? commonHead(text.slice(end, end + suffix.length), suffix) / suffix.length : 0);
  const squeezed = pages.map(squeeze);
  let best: QuoteMatch | null = null;
  const offer = (page: number, start: number, end: number, exact: boolean, score: number) => {
    const {map} = squeezed[page];
    if (!best || score > best.score) best = {page: page + 1, start: map[start], end: map[end - 1] + 1, exact, score};
  };
  squeezed.forEach(({text, map}, page) => {
    for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1))
      offer(page, at, at + quote.length, true, 2 + context(text, at, at + quote.length) + near(page + 1, map[at]));
  });
  if (best || quote.length < 8) return best;
  const k = quote.length < 16 ? 4 : 6, step = Math.max(1, Math.floor((quote.length - k) / 40)), slack = Math.ceil(quote.length * .3) + 3;
  squeezed.forEach(({text, map}, page) => {
    const votes = new Map<number, number>();
    for (let q = 0; q + k <= quote.length; q += step) {
      const seed = quote.slice(q, q + k);
      for (let at = text.indexOf(seed), hits = 0; at >= 0 && hits < 200; at = text.indexOf(seed, at + 1), hits++) {
        const bucket = Math.floor((at - q) / 4);
        votes.set(bucket, (votes.get(bucket) ?? 0) + 1);
      }
    }
    const top = [...votes].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1]).slice(0, 8);
    for (const [bucket] of top) {
      const from = Math.max(0, bucket * 4 - slack), to = Math.min(text.length, bucket * 4 + quote.length + slack);
      const found = align(quote, text.slice(from, to));
      const similarity = 1 - found.distance / quote.length;
      if (similarity < .7 || found.end <= found.start) continue;
      const start = from + found.start, end = from + found.end;
      offer(page, start, end, false, similarity + .3 * context(text, start, end) + near(page + 1, map[start]));
    }
  });
  return best;
}

export function columnLetters(c: number) {let name = ''; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name; return name;}
function parseCell(ref: string) {
  const match = /^([A-Z]{1,3})(\d{1,7})$/.exec(ref);
  if (!match) return null;
  let c = 0;
  for (const ch of match[1]) c = c * 26 + ch.charCodeAt(0) - 64;
  return {r: Number(match[2]) - 1, c: c - 1};
}
const tidy = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const firstFilled = (row: readonly string[] | undefined) => row ? row.findIndex(value => tidy(value) !== '') : -1;
function heading(rows: readonly (readonly string[])[], c: number, below: number) {
  for (let r = 0; r < below; r++) if (tidy(rows[r]?.[c])) return tidy(rows[r][c]);
  return '';
}

/** The anchor for the cell at (r, c), or the range to `end`, on a sheet. */
export function cellAnchor(rows: readonly (readonly string[])[], r: number, c: number, sheet: string, end?: {r: number; c: number}): CellAnchor {
  const top = Math.min(r, end?.r ?? r), left = Math.min(c, end?.c ?? c), bottom = Math.max(r, end?.r ?? r), right = Math.max(c, end?.c ?? c);
  const rowKey = firstFilled(rows[top]);
  const anchor: CellAnchor = {kind: 'cell', sheet, cell: columnLetters(left) + (top + 1), row: rowKey < 0 ? '' : tidy(rows[top][rowKey]), rowKey, column: heading(rows, left, top), value: tidy(rows[top]?.[left]).slice(0, MAX_QUOTE)};
  if (bottom !== top || right !== left) anchor.end = columnLetters(right) + (bottom + 1);
  return anchor;
}

const nearest = (candidates: number[], to: number) => candidates.reduce((best, n) => Math.abs(n - to) < Math.abs(best - to) ? n : best);

/** Finds an anchored cell after rows or columns moved: the row by its label, the column by its heading. Returns
 * null when the row's label is gone. */
export function findCell(rows: readonly (readonly string[])[], anchor: CellAnchor): CellMatch | null {
  const origin = parseCell(anchor.cell);
  if (!origin) return null;
  let r = origin.r;
  if (anchor.row) {
    let rowsFound = rows.flatMap((row, i) => tidy(row?.[anchor.rowKey]) === anchor.row ? [i] : []);
    if (!rowsFound.length) rowsFound = rows.flatMap((row, i) => {const key = firstFilled(row); return key >= 0 && tidy(row[key]) === anchor.row ? [i] : [];});
    if (!rowsFound.length) return null;
    r = nearest(rowsFound, origin.r);
  } else if (r >= rows.length) return null;
  let c = origin.c;
  if (anchor.column) {
    const width = rows.reduce((n, row) => Math.max(n, row?.length ?? 0), 0);
    const columnsFound = Array.from({length: width}, (_, i) => i).filter(i => heading(rows, i, r) === anchor.column);
    if (columnsFound.length) c = nearest(columnsFound, origin.c);
  }
  const cell = columnLetters(c) + (r + 1);
  const match: CellMatch = {r, c, cell, moved: cell !== anchor.cell};
  const last = anchor.end ? parseCell(anchor.end) : null;
  if (last) match.end = columnLetters(last.c + c - origin.c) + (last.r + r - origin.r + 1);
  return match;
}

/** "Budget!C10 (was C7)": where an anchored cell comment is now, and where it was made when that differs. */
export function cellLabel(anchor: CellAnchor, found: CellMatch) {
  const span = (a: string, b?: string) => b ? a + ':' + b : a;
  return anchor.sheet + '!' + span(found.cell, found.end) + (found.moved ? ' (was ' + span(anchor.cell, anchor.end) + ')' : '');
}

const text = (value: unknown, max: number, min = 0) => typeof value === 'string' && value.length >= min && value.length <= max;
const count = (value: unknown, min: number) => Number.isInteger(value) && (value as number) >= min;
function validAnchor(value: unknown): value is Anchor {
  if (!value || typeof value !== 'object') return false;
  const a = value as Record<string, unknown>;
  if (a.kind === 'text') return text(a.exact, 2000, 1) && text(a.prefix, 200) && text(a.suffix, 200) && (a.page === undefined || count(a.page, 1)) && (a.start === undefined || count(a.start, 0));
  if (a.kind === 'cell') return text(a.sheet, 256) && typeof a.cell === 'string' && !!parseCell(a.cell) && (a.end === undefined || typeof a.end === 'string' && !!parseCell(a.end)) &&
    text(a.row, 2000) && Number.isInteger(a.rowKey) && (a.rowKey as number) >= -1 && text(a.column, 2000) && text(a.value, 2000);
  return false;
}

/** Comments as stored, including those saved before anchors existed (no anchor: placed by their box, as before).
 * A malformed anchor is dropped; the comment is kept. */
export function readPins(raw: readonly unknown[]): Pin[] {
  return raw.map(item => {
    const p = item as Record<string, unknown>;
    const pin: Pin = {surface: String(p.surface ?? ''), which: Number(p.which), label: String(p.label ?? ''), rect: p.rect as Box, quote: typeof p.quote === 'string' ? p.quote : '', body: String(p.body ?? ''), id: Number(p.id)};
    if (validAnchor(p.anchor)) pin.anchor = p.anchor;
    if (text(p.revision, 300, 1)) pin.revision = p.revision as string;
    return pin;
  });
}

/** What a work account stores: the comment and its box only. No passage, cell value or heading leaves the device. */
export function remotePins(pins: readonly Pin[]) {
  return pins.map(({surface, which, label, rect, body, id}) => ({surface, which, label, rect, body, id}));
}

/** The text a comment refers to, for the list and for the chat. */
export function pinQuote(pin: Pin) {
  if (pin.anchor?.kind === 'text') return pin.anchor.exact;
  if (pin.anchor?.kind === 'cell') return pin.anchor.value;
  return pin.quote;
}

/** The text of every page of the document a PDF preview shows, keyed by its scroll surface. Pages paint (and get a
 * text layer) only near the viewport, so a comment on another page is looked up here. `complete` is false when the
 * document is longer than the pages read. */
export const documentText = new WeakMap<Element, {pages: readonly string[]; complete: boolean}>();
/** Every row of the sheet a workbook grid shows, keyed by its table: the grid renders one page of rows at a time. */
export const sheetRows = new WeakMap<Element, readonly (readonly string[])[]>();
