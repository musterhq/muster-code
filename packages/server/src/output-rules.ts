/**
 * What a file handed in by a worker may be: the limits, the names and types allowed, and the check of a file's first bytes against its name.
 * Pure and dependency-free, so the worker (before it uploads) and the server (before it stores) apply exactly the same rules.
 */
import { createHash } from 'node:crypto';

export class OutputRefusal extends Error { constructor(message: string, readonly status = 400, readonly code = 'bad-input') { super(message); this.name = 'OutputRefusal'; } }
const fail = (message: string, status = 400, code = 'bad-input'): never => { throw new OutputRefusal(message, status, code); };
export const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
export const MAX_OUTPUT_FILES = 25;

export interface Kind { type: string; check?: (head: Buffer) => boolean; text?: boolean; download?: boolean }
const starts = (...signature: number[]) => (head: Buffer) => signature.every((byte, i) => head[i] === byte);
const ZIP = starts(0x50, 0x4b);
/** Extensions that may be stored, the type each is served as, and what its first bytes must look like. Anything else is refused. */
export const KINDS: Record<string, Kind> = {
  txt: { type: 'text/plain; charset=utf-8', text: true }, md: { type: 'text/markdown; charset=utf-8', text: true }, log: { type: 'text/plain; charset=utf-8', text: true },
  csv: { type: 'text/csv; charset=utf-8', text: true }, tsv: { type: 'text/tab-separated-values; charset=utf-8', text: true }, json: { type: 'application/json', text: true },
  patch: { type: 'text/plain; charset=utf-8', text: true }, diff: { type: 'text/plain; charset=utf-8', text: true },
  pdf: { type: 'application/pdf', check: starts(0x25, 0x50, 0x44, 0x46) },
  png: { type: 'image/png', check: starts(0x89, 0x50, 0x4e, 0x47) }, jpg: { type: 'image/jpeg', check: starts(0xff, 0xd8, 0xff) }, jpeg: { type: 'image/jpeg', check: starts(0xff, 0xd8, 0xff) },
  gif: { type: 'image/gif', check: starts(0x47, 0x49, 0x46, 0x38) }, webp: { type: 'image/webp', check: head => head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP' },
  xlsx: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', check: ZIP }, docx: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', check: ZIP },
  pptx: { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', check: ZIP }, zip: { type: 'application/zip', check: ZIP },
  // Active content: stored so a person can have it, but never served for a browser to render.
  html: { type: 'text/html; charset=utf-8', text: true, download: true }, htm: { type: 'text/html; charset=utf-8', text: true, download: true }, svg: { type: 'image/svg+xml', text: true, download: true },
};
export const extensionOf = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

/** A file's name is a short relative path of ordinary characters; nothing that can climb out of a folder or hide as a dot-file. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 200 || value !== value.normalize('NFC')) return fail('Invalid file name.');
  const parts = value.split('/');
  if (parts.length > 3 || parts.some(part => !part || part.length > 100 || part.startsWith('.') || part === '..' || !/^[\p{L}\p{N}][\p{L}\p{N} _.,()+@-]*$/u.test(part) || part.endsWith('.') || part.endsWith(' ')))
    return fail('Invalid file name.');
  return value;
}

/** The type a name alone allows (a file too large to read is judged by its name only). */
export function typeOfName(name: string): string {
  const kind = KINDS[extensionOf(name)];
  if (!kind || !name.includes('.')) return fail(`Files of this type cannot be attached (.${extensionOf(name) || 'none'}).`, 415, 'unsupported-type');
  return kind.type;
}

/** The type a file will be served as, decided from its name and confirmed from its bytes. A file whose bytes disagree with its name is refused. */
export function sniff(name: string, bytes: Buffer): { contentType: string; download: boolean } {
  const kind = KINDS[extensionOf(name)];
  if (!kind || !name.includes('.')) return fail(`Files of this type cannot be attached (.${extensionOf(name) || 'none'}).`, 415, 'unsupported-type');
  const head = bytes.subarray(0, 16);
  if (kind.check && !kind.check(head)) return fail('The file does not match its name.', 415, 'unsupported-type');
  if (kind.text && bytes.subarray(0, 8192).includes(0)) return fail('The file does not match its name.', 415, 'unsupported-type');
  return { contentType: kind.type, download: Boolean(kind.download) };
}

export const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
