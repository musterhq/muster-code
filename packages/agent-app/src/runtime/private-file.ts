/**
 * Atomic, private writes for files that hold secret material (keys, tokens, ciphertext stores).
 *
 * The data goes to a new temp file in the same folder, created with mode 0600 and O_EXCL (so a stale or planted temp file is
 * never reused with looser permissions), then fsynced, then renamed over the target. The final path is never opened for
 * writing and never chmodded afterwards, so it is never readable by others and never half written: a crash before the rename
 * leaves the old file as it was.
 */
import * as nodeFs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';

/** The file operations used, so a test can record their order or stop before the rename as a crash would. */
export type PrivateFileFs = Pick<typeof nodeFs, 'openSync' | 'writeSync' | 'fsyncSync' | 'closeSync' | 'renameSync' | 'linkSync' | 'unlinkSync'>;

export interface PrivateWriteOptions {
  /** Fail with EEXIST instead of replacing a file that is already there (like flag 'wx'), still without a partial file. */
  exclusive?: boolean;
  /** Permission bits for the new file; default 0600. Only owner bits are meant here (0700 for a launcher script). */
  mode?: number;
  fs?: Partial<PrivateFileFs>;
}

export function writePrivateFileAtomic(file: string, data: string | Uint8Array, options: PrivateWriteOptions = {}): void {
  const fs: PrivateFileFs = { ...nodeFs, ...options.fs };
  const dir = dirname(file);
  const temp = join(dir, `.${basename(file)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const fd = fs.openSync(temp, 'wx', options.mode ?? 0o600);
  let tempLeft = true;
  try {
    try {
      for (let at = 0; at < bytes.length;) at += fs.writeSync(fd, bytes, at, bytes.length - at);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    if (options.exclusive) {
      // link() refuses an existing target, so two processes creating the same key cannot overwrite each other.
      let linked = true;
      try { fs.linkSync(temp, file); } catch (error) {
        // A filesystem without hard links (FAT, some network shares): check, then rename. Not race-free, but never partial.
        if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EOPNOTSUPP'].includes((error as NodeJS.ErrnoException).code ?? '') || nodeFs.existsSync(file)) throw error;
        linked = false;
      }
      if (linked) fs.unlinkSync(temp); else fs.renameSync(temp, file);
    } else {
      fs.renameSync(temp, file);
    }
    tempLeft = false;
  } finally {
    if (tempLeft) try { fs.unlinkSync(temp); } catch { /* already gone */ }
  }
  syncDirectory(dir);
}

/** Makes the rename itself durable. Windows cannot open a folder for fsync; it journals the rename instead. */
function syncDirectory(dir: string): void {
  if (process.platform === 'win32') return;
  let fd: number | undefined;
  try { fd = nodeFs.openSync(dir, 'r'); nodeFs.fsyncSync(fd); } catch { /* some filesystems refuse a directory fsync */ } finally { if (fd !== undefined) try { nodeFs.closeSync(fd); } catch { /* ignore */ } }
}
