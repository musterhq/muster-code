import {cleanIpcError} from './resourceErrors.ts';
export type FilePresentation = 'markdown' | 'notebook' | 'mermaid' | 'json' | 'csv' | 'tsv' | 'image' | 'text' | 'document' | 'workbook' | 'html' | 'media' | 'model' | 'quicklook' | 'binary';

/** Turn host/bridge failures into actionable, non-leaky viewer copy. */
export function friendlyFileError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/ENOENT|no such file|cannot find the path|realpath/i.test(raw)) {
    return 'This workspace folder is no longer available. Reopen the folder, then retry this resource.';
  }
  if (/EACCES|EPERM|permission denied|not permitted/i.test(raw)) {
    return 'Muster could not read this resource with the current access. Reopen it with an allowed workspace.';
  }
  return cleanIpcError(raw) || 'The resource could not be opened.';
}

/** The error line and the sentence under it for a file that could not be read. A LibreOffice conversion failure is
 *  about the file, not the workspace: its first line is the error and what soffice wrote to stderr goes under it. */
export function fileErrorText(error: unknown): {message: string; detail: string} {
  const text = cleanIpcError(error instanceof Error ? error.message : String(error));
  if (/^LibreOffice\b/.test(text)) {
    const [message, ...stderr] = text.split('\n');
    return {message, detail: stderr.join(' · ') || 'Retry, or open the file in its own app.'};
  }
  return {message: friendlyFileError(error), detail: 'The saved tab is still open; retry after the workspace is available.'};
}

/** document-preview.ts prefixes this when no soffice binary exists; viewers fall back to Quick Look. */
export const LIBREOFFICE_MISSING = 'LibreOffice not installed';
export const isLibreOfficeMissing = (error: unknown) => (error instanceof Error ? error.message : String(error)).includes(LIBREOFFICE_MISSING);
/** files.read refuses NUL-bearing content with this prefix. */
export const isBinaryReadError = (error: unknown) => /Binary file \(no text preview\)/.test(error instanceof Error ? error.message : String(error));

const extensionOf = (path: string) => {
  const name = path.split('/').pop() ?? '';
  return name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
};
const set = (value: string) => new Set(value.split(' '));
const IMAGE = set('png jpg jpeg gif webp svg bmp avif');
const QUICK_LOOK = set('xlsb numbers key pages heic heif tif tiff');
const DOCUMENT = set('pdf doc docx ppt pptx xls odt odp ods');
const MODEL = set('glb gltf obj stl ply fbx');
const AUDIO = set('mp3 m4a aac wav ogg oga opus flac');
const VIDEO = set('mp4 m4v mov webm ogv');
const BINARY = set('zip gz tgz bz2 xz 7z rar tar dmg iso pkg exe dll so dylib bin o a class jar war wasm pyc woff woff2 ttf otf eot sqlite sqlite3 db psd sketch fig ai eps ico icns');

/** One dispatch point; viewers share navigation, scope, refresh and failure UI. */
export function filePresentation(path: string): FilePresentation {
  const extension = extensionOf(path);
  if (extension === 'xlsx' || extension === 'xlsm') return 'workbook';
  if (DOCUMENT.has(extension)) return 'document';
  if (QUICK_LOOK.has(extension)) return 'quicklook';
  if (extension === 'md' || extension === 'markdown' || extension === 'mdx') return 'markdown';
  if (extension === 'ipynb') return 'notebook';
  if (extension === 'mmd' || extension === 'mermaid') return 'mermaid';
  if (extension === 'json' || extension === 'geojson') return 'json';
  if (extension === 'csv' || extension === 'tsv') return extension;
  if (extension === 'html' || extension === 'htm') return 'html';
  if (IMAGE.has(extension)) return 'image';
  if (AUDIO.has(extension) || VIDEO.has(extension)) return 'media';
  if (MODEL.has(extension)) return 'model';
  if (BINARY.has(extension)) return 'binary';
  return 'text';
}

export type FileIconKind = 'folder' | 'markdown' | 'json' | 'typescript' | 'javascript' | 'css' | 'html' | 'image' | 'pdf' | 'sheet' | 'doc' | 'slides' | 'archive' | 'lock' | 'audio' | 'video' | 'model' | 'code' | 'text' | 'file';
/** Visual tone per icon; resolved to existing :root tokens in file-type-icon.css. */
export type FileIconTone = 'accent' | 'ok' | 'warn' | 'danger' | 'violet' | 'orange' | 'dim';
const ICONS: Array<[FileIconKind, FileIconTone, Set<string>]> = [
  ['markdown', 'accent', set('md mdx markdown')],
  ['json', 'warn', set('json jsonc json5 geojson')],
  ['typescript', 'accent', set('ts tsx mts cts')],
  ['javascript', 'warn', set('js jsx mjs cjs')],
  ['css', 'violet', set('css scss sass less styl')],
  ['html', 'orange', set('html htm xml svelte vue astro')],
  ['image', 'violet', set('png jpg jpeg gif webp svg bmp avif heic heif tif tiff ico icns')],
  ['pdf', 'danger', set('pdf')],
  ['sheet', 'ok', set('csv tsv xls xlsx xlsm xlsb ods numbers')],
  ['doc', 'accent', set('doc docx odt rtf pages')],
  ['slides', 'orange', set('ppt pptx odp key')],
  ['archive', 'dim', set('zip gz tgz bz2 xz 7z rar tar dmg iso pkg jar war')],
  ['audio', 'violet', AUDIO],
  ['video', 'violet', VIDEO],
  ['model', 'accent', MODEL],
  ['code', 'dim', set('py rb go rs java kt swift c h cc cpp hpp cs php scala sh bash zsh fish sql graphql yaml yml toml ini lua dart ex exs hs zig tf proto')],
  ['text', 'dim', set('txt rst log env')],
];
const LOCK_FILES = set('package-lock.json pnpm-lock.yaml yarn.lock bun.lockb cargo.lock gemfile.lock poetry.lock composer.lock uv.lock');

/** Per-extension icon identity shared by the file tree, search results and resource tabs. */
export function fileIcon(path: string): {kind: FileIconKind; tone: FileIconTone} {
  const name = (path.split('/').pop() ?? '').toLowerCase();
  if (LOCK_FILES.has(name) || name.endsWith('.lock')) return {kind: 'lock', tone: 'dim'};
  const extension = extensionOf(name);
  for (const [kind, tone, extensions] of ICONS) if (extensions.has(extension)) return {kind, tone};
  return {kind: 'file', tone: 'dim'};
}

/** Round 2 (item 9): the type family a file name belongs to, which picks its icon's muted hue. Code is split by
 *  language, the rest by what the file is for. Adapted from the reference app's file-tree icon mapping (its extension and
 *  file-name tables, MIT), folded into families Muster colours with its own tokens. */
export type FileFamily = 'ts' | 'js' | 'py' | 'rs' | 'go' | 'java' | 'ruby' | 'c' | 'swift' | 'php' | 'web' | 'style' | 'code'
  | 'config' | 'json' | 'docs' | 'image' | 'data' | 'shell' | 'lock' | 'archive' | 'pdf' | 'office' | 'media' | 'plain';
const FAMILIES: Array<[FileFamily, Set<string>]> = [
  ['ts', set('ts tsx mts cts')],
  ['js', set('js jsx mjs cjs')],
  ['py', set('py pyi pyw pyx ipynb')],
  ['rs', set('rs')],
  ['go', set('go')],
  ['java', set('java kt kts scala groovy gradle clj')],
  ['ruby', set('rb erb rake gemspec ex exs erl')],
  ['c', set('c h cc cpp cxx hpp hh m mm cs zig')],
  ['swift', set('swift dart lua')],
  ['php', set('php hs ml elm r jl')],
  ['web', set('html htm xml svelte vue astro')],
  ['style', set('css scss sass less styl')],
  ['json', set('json jsonc json5 geojson')],
  ['config', set('yaml yml toml ini cfg conf env properties tf tfvars hcl plist editorconfig')],
  ['docs', set('md mdx markdown rst txt adoc org tex')],
  ['image', set('png jpg jpeg gif webp svg bmp avif heic heif tif tiff ico icns')],
  ['data', set('csv tsv sql parquet jsonl ndjson sqlite sqlite3 db xls xlsx xlsm ods numbers')],
  ['shell', set('sh bash zsh fish ps1 bat cmd')],
  ['archive', set('zip gz tgz bz2 xz 7z rar tar dmg iso pkg jar war whl')],
  ['pdf', set('pdf')],
  ['office', set('doc docx odt rtf pages ppt pptx odp key')],
  ['media', set('mp3 m4a aac wav ogg oga opus flac mp4 m4v mov webm ogv glb gltf obj stl')],
  ['code', set('graphql gql proto wasm vim nix')],
];
const FAMILY_NAMES: Record<string, FileFamily> = {dockerfile: 'config', makefile: 'shell', justfile: 'shell', procfile: 'config', gemfile: 'ruby', rakefile: 'ruby', '.gitignore': 'config', '.gitattributes': 'config', '.npmrc': 'config', '.nvmrc': 'config', '.env': 'config', 'license': 'docs', 'readme': 'docs', 'changelog': 'docs'};
export function fileFamily(path: string): FileFamily {
  const name = (path.split('/').pop() ?? '').toLowerCase();
  if (LOCK_FILES.has(name) || name.endsWith('.lock')) return 'lock';
  if (FAMILY_NAMES[name]) return FAMILY_NAMES[name]!;
  if (name.startsWith('.env') || name.startsWith('dockerfile')) return 'config';
  const extension = extensionOf(name);
  for (const [family, extensions] of FAMILIES) if (extensions.has(extension)) return family;
  return 'plain';
}

/** Git reports numstat '-' for binary content; review.ts folds that to 0/0. Mark known binary types with no line counts. */
export function isBinaryChange(change: {path: string; adds?: number; dels?: number; binary?: boolean}): boolean {
  if (change.binary !== undefined) return change.binary;
  if (change.adds || change.dels) return false;
  const kind = filePresentation(change.path);
  return kind === 'image' && extensionOf(change.path) !== 'svg' || ['document', 'workbook', 'quicklook', 'media', 'binary'].includes(kind);
}

/** Breadcrumb collapse: keep the first directory, the parent and the filename; the rest fold into an ellipsis. */
export function breadcrumbSegments(path: string): {head: string[]; middle: string[]; tail: string[]} {
  const parts = path.split('/').filter(Boolean);
  if (parts.length <= 3) return {head: parts, middle: [], tail: []};
  return {head: parts.slice(0, 1), middle: parts.slice(1, -2), tail: parts.slice(-2)};
}

export function parseDelimited(text: string, separator: ',' | '\t'): {rows: string[][]; limited: boolean} {
  const rows: string[][] = [];
  let row: string[] = [], value = '', quoted = false, closed = false, cells = 0;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const cell = () => { row.push(value); cells++; value = ''; closed = false; if (row.length > 100) throw new Error('Preview supports up to 100 columns. Open source to inspect this file.'); };
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (quoted) {
      if (character === '"' && text[i+1] === '"') {value += '"'; i++;}
      else if (character === '"') {quoted = false; closed = true;}
      else value += character;
    } else if (character === separator) cell();
    else if (character === '\n' || character === '\r') {
      cell(); rows.push(row); row = [];
      if (character === '\r' && text[i+1] === '\n') i++;
      if ((rows.length >= 2000 || cells >= 20000) && i < text.length-1) return {rows, limited: true};
    } else if (character === '"' && value === '' && !closed) quoted = true;
    else {
      if (closed || character === '"') throw new Error('Malformed quoted field. Open source to inspect this file.');
      value += character;
    }
  }
  if (quoted) throw new Error('Unterminated quoted field. Open source to inspect this file.');
  if (value || row.length || closed) {cell(); rows.push(row);}
  return {rows, limited: false};
}

/** Conservative display typing for plain-text tables. Preserve identifiers such as 0017 as text. */
export function delimitedCellType(value:string):'text'|'number'|'date'|'boolean'|'error' {
  if (/^(?:true|false)$/i.test(value)) return 'boolean';
  if (/^#[A-Z0-9/?!]+!?$/i.test(value)) return 'error';
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value) && !Number.isNaN(Date.parse(value))) return 'date';
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value) && Number.isFinite(Number(value))) return 'number';
  return 'text';
}
