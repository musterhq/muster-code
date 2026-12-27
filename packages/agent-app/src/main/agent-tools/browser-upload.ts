/** browser_file_upload: which files the agent may put into a page's file input. Only files inside the chat's workspace folder
 *  (symlinks resolved, so a link inside the folder cannot point out of it), never credential files, bounded in count and size. */
import path from 'node:path';
import {MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES} from './browser-tools.ts';

export interface UploadFile { name: string; type: string; size: number; base64: string }
export interface UploadDeps {
  /** The chat's workspace folder; without one nothing can be uploaded. */
  root: string | undefined;
  paths: unknown;
  realpath(file: string): Promise<string>;
  stat(file: string): Promise<{isFile(): boolean; size: number}>;
  read(file: string): Promise<Uint8Array>;
}
const TYPES: Record<string, string> = {pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', html: 'text/html', xml: 'application/xml', zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', mp3: 'audio/mpeg', mp4: 'video/mp4'};
const mime = (file: string) => TYPES[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';
/** Credential and repository internals are not something a form should ever receive from an agent. */
const SECRET_NAME = /^(\.env(\..*)?|\.git|\.ssh|\.aws|\.gnupg|\.npmrc|id_rsa|id_ed25519|.*\.pem|.*\.key)$/i;

export async function loadUploads(deps: UploadDeps): Promise<{files: UploadFile[]} | {error: string}> {
  const {root, paths} = deps;
  if (!root) return {error: 'This chat has no workspace folder, so there are no files to upload.'};
  if (!Array.isArray(paths) || !paths.length) return {error: 'Give at least one file path (paths).'};
  if (paths.length > MAX_UPLOAD_FILES) return {error: `At most ${MAX_UPLOAD_FILES} files at a time.`};
  let realRoot: string;
  try { realRoot = await deps.realpath(root); } catch { return {error: 'The workspace folder is not available.'}; }
  const inside = (file: string) => file === realRoot || file.startsWith(realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep);
  const files: UploadFile[] = [];
  let total = 0;
  for (const raw of paths) {
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 4096 || raw.includes('\0')) return {error: 'A file path is not valid.'};
    const candidate = path.resolve(root, raw.trim());
    let real: string;
    try { real = await deps.realpath(candidate); } catch { return {error: `No such file in the workspace: ${raw.slice(0, 200)}`}; }
    if (!inside(real)) return {error: `Only files inside this chat's workspace folder can be uploaded: ${raw.slice(0, 200)} is outside it.`};
    if (path.relative(realRoot, real).split(path.sep).some(part => SECRET_NAME.test(part))) return {error: `${path.basename(real)} looks like a credential or repository file and is never uploaded.`};
    const info = await deps.stat(real).catch(() => undefined);
    if (!info?.isFile()) return {error: `${raw.slice(0, 200)} is not a file.`};
    total += info.size;
    if (total > MAX_UPLOAD_BYTES) return {error: `The files are over the ${MAX_UPLOAD_BYTES / 1024 / 1024} MB upload limit.`};
    const bytes = await deps.read(real);
    files.push({name: path.basename(candidate), type: mime(candidate), size: bytes.byteLength, base64: Buffer.from(bytes).toString('base64')});
  }
  return {files};
}
