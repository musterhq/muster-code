import { promises as fs } from 'node:fs';
import path from 'node:path';

/** A path in `dir` for `name` that does not exist yet: "report.pdf", then "report (1).pdf", "report (2).pdf"… A download never replaces a file the person already has. */
export async function uniqueDownloadPath(dir: string, name: string): Promise<string> {
  const base = path.basename(name) || 'file';
  const ext = path.extname(base), stem = ext ? base.slice(0, -ext.length) : base;
  for (let n = 0; n < 1000; n++) {
    const candidate = path.join(dir, n === 0 ? base : `${stem} (${n}).${ext.replace(/^\./, '')}`.replace(/\.$/, ''));
    try { await fs.access(candidate); } catch { return candidate; }
  }
  throw new Error('Too many files with this name in Downloads.');
}
