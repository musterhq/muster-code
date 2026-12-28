/** Read only the XML parts and embedded raster images needed by the work pane.
 * Never extract paths to disk, evaluate formulas, load external relationships or
 * hand Office markup to the live DOM. Bound both claimed and actual output. */
const MB = 1024 * 1024;
const decoder = new TextDecoder('utf-8', {fatal: true});
function invalid(): never { throw Error('Invalid or oversized Office document'); }

type Entry = {at: number; packed: number; size: number; method: number};
function archive(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  let end = bytes.length - 22;
  while (end >= 0 && end >= bytes.length - 65557 && u32(end) !== 0x06054b50) end--;
  if (end < 0 || u32(end) !== 0x06054b50 || u32(end+4) || end+22+u16(end+20) !== bytes.length) invalid();
  const count = u16(end+10), start = u32(end+16);
  if (count > 2048 || start + u32(end+12) !== end) invalid();
  const entries = new Map<string, Entry>();
  let cursor = start, total = 0;
  for (let i=0; i<count; i++) {
    if (u32(cursor) !== 0x02014b50 || u16(cursor+8) & 1) invalid();
    const packed = u32(cursor+20), size = u32(cursor+24), pos = u32(cursor+42);
    const length = u16(cursor+28), method = u16(cursor+10);
    if (length > 512 || size > 12*MB || (total += size) > 40*MB || u32(pos) !== 0x04034b50) invalid();
    const name = decoder.decode(bytes.subarray(cursor+46, cursor+46+length));
    const at = pos+30+u16(pos+26)+u16(pos+28);
    if (entries.has(name) || at+packed > start || /(^|\/)\.\.(\/|$)|[\\:\0]/.test(name) ||
        (method !== 0 && method !== 8) || (method === 0 && packed !== size)) invalid();
    entries.set(name, {at, packed, size, method});
    cursor += 46+length+u16(cursor+30)+u16(cursor+32);
  }
  if (cursor !== end) invalid();

  let remaining = 24*MB;
  async function read(path: string) {
    signal.throwIfAborted();
    const item = entries.get(path);
    if (!item || (remaining -= item.size) < 0) invalid();
    const data = bytes.subarray(item.at, item.at+item.packed);
    if (!item.method) return data;
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'), {signal});
    const reader = stream.getReader(), output = new Uint8Array(item.size);
    let offset = 0;
    try {
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        if (offset + value.byteLength > output.length) invalid();
        output.set(value, offset);
        offset += value.byteLength;
      }
    } finally { await reader.cancel().catch(() => {}); }
    if (offset !== output.length) invalid();
    return output;
  }
  async function xml(path: string) {
    const source = decoder.decode(await read(path));
    if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source) || (source.match(/</g)?.length ?? 0) > 300000) invalid();
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (doc.querySelector('parsererror')) invalid();
    // Cap nesting before interpreting descendant lists or reading text.
    const stack: {el:Element; depth:number}[] = [{el:doc.documentElement,depth:0}];
    while (stack.length) {
      const {el,depth}=stack.pop()!;
      if (depth>64) invalid();
      for(const child of el.children) stack.push({el:child,depth:depth+1});
    }
    return doc;
  }
  async function relations(part: string) {
    const base = part.slice(0, part.lastIndexOf('/')+1);
    const path = base+'_rels/'+part.slice(base.length)+'.rels';
    const paths = new Map<string, string>();
    if (!entries.has(path)) return paths;
    for (const rel of all(await xml(path), 'Relationship')) {
      const target = rel.getAttribute('Target') ?? '';
      if (!target || rel.getAttribute('TargetMode') === 'External' || /[:\\?#%]/.test(target) || target.startsWith('//')) continue;
      const resolved = new URL(target, 'https://package.invalid/'+part).pathname.slice(1);
      if (entries.has(resolved)) paths.set(rel.getAttribute('Id') ?? '', resolved);
    }
    return paths;
  }
  return {entries, read, xml, relations};
}
const all = (root: Document | Element, tag: string) => Array.from(root.getElementsByTagNameNS('*', tag));
const attr = (node: Element | undefined, name: string) => node?.getAttribute('r:'+name) || node?.getAttribute('w:'+name) || node?.getAttribute(name) || '';
const content = (node: Element) => all(node, 't').map(t => t.textContent).join('');
export type Sheet = {name: string; rows: string[][]; limited: boolean};
export type Block = {kind:'heading'|'text'; text:string} | {kind:'table'; rows:string[][]} | {kind:'image'; src:string};
export type OfficeContent = {kind:'book'; sheets:Sheet[]} | {kind:'word'|'deck'; pages:Block[][]};

export async function readOffice(bytes: Uint8Array<ArrayBuffer>, kind: string, signal: AbortSignal): Promise<OfficeContent> {
  const zip = archive(bytes, signal);
  if (kind === 'xlsx') {
    const part = 'xl/workbook.xml';
    const links = await zip.relations(part);
    const shared = zip.entries.has('xl/sharedStrings.xml') ? all(await zip.xml('xl/sharedStrings.xml'), 'si').map(content) : [];
    const sheets: Sheet[] = [];
    let cells = 0;
    for (const sheet of all(await zip.xml(part), 'sheet')) {
      if (sheet.getAttribute('state')?.toLowerCase().includes('hidden')) continue;
      const path = links.get(attr(sheet,'id'));
      if (!path?.startsWith('xl/worksheets/') || sheets.length >= 100) invalid();
      const rows: string[][] = [];
      let limited = false;
      for (const row of all(await zip.xml(path), 'row')) {
        const number = Number(row.getAttribute('r') ?? rows.length+1);
        if (!Number.isSafeInteger(number) || number <= 0) invalid();
        if (number > 10000) { limited=true; break; }
        const values: string[] = [];
        for (const cell of all(row,'c')) {
          if (++cells > 100000) invalid();
          const address = cell.getAttribute('r')?.match(/^([A-Z]{1,3})\d+$/)?.[1];
          const column = address ? [...address].reduce((n,c) => n*26+c.charCodeAt(0)-64,0)-1 : values.length;
          if (column >= 256) { limited=true; continue; }
          const type = cell.getAttribute('t'), value = all(cell,'v')[0]?.textContent;
          const formula = all(cell,'f')[0]?.textContent;
          values[column] = type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? content(cell)
            : type === 'b' ? value === '1' ? 'TRUE' : 'FALSE' : value ?? (formula ? '='+formula : '');
        }
        rows[number-1] = values;
      }
      sheets.push({name:attr(sheet,'name'), rows, limited});
    }
    if (!sheets.length) invalid();
    return {kind:'book', sheets};
  }

  let images = 0, blocks = 0;
  async function page(part: string) {
    const doc = await zip.xml(part);
    const links = await zip.relations(part);
    const result: Block[] = [];
    const root = all(doc,kind === 'docx' ? 'body' : 'spTree')[0];
    if (!root) invalid();
    for (const el of Array.from(root.getElementsByTagName('*'))) {
      if (!['p','tbl','blip'].includes(el.localName)) continue;
      if (++blocks > 20000) invalid();
      if (el.localName === 'blip') {
        const path = links.get(attr(el,'embed'));
        if (!path || !/^(?:ppt|word)\/media\/[^/]+\.(?:jpeg|jpg|png|webp)$/i.test(path) || ++images > 64) continue;
        const data = await zip.read(path);
        const mime = path.split('.').at(-1)!.toLowerCase().replace(/^jpg$/,'jpeg');
        let raw = '';
        for (let i=0; i<data.length; i+=8192) raw += String.fromCharCode(...data.subarray(i,i+8192));
        result.push({kind:'image',src:'data:image/'+mime+';base64,'+btoa(raw)});
      } else if (el.localName === 'tbl') {
        const rows = Array.from(el.children).filter(child=>child.localName==='tr')
          .map(row=>Array.from(row.children).filter(child=>child.localName==='tc').map(content));
        result.push({kind:'table',rows});
      } else {
        if (all(el,'t').length === 0) continue;
        let parent = el.parentElement;
        while (parent && parent.localName !== 'tc') parent = parent.parentElement;
        if (parent) continue;
        const text = content(el);
        const heading = /^(heading|title)/i.test(attr(all(el,'pStyle')[0],'val')) || (kind==='pptx' && !result.length);
        result.push({kind:heading?'heading':'text',text});
      }
    }
    return result;
  }
  if (kind==='docx') return {kind:'word', pages:[await page('word/document.xml')]};
  const part='ppt/presentation.xml', links=await zip.relations(part);
  const pages:Block[][]=[];
  for (const slide of all(await zip.xml(part),'sldId')) {
    const path=links.get(attr(slide,'id'));
    if (!path?.startsWith('ppt/slides/') || pages.length>=500) invalid();
    pages.push(await page(path));
  }
  if (!pages.length) invalid();
  return {kind:'deck',pages};
}
