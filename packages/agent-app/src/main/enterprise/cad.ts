import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

export async function openLocalDrawing(file: string) {
  const name = path.basename(file);
  if (!/\.(dwg|dxf)$/i.test(name) || (await stat(file)).size > 12_000_000) throw Error('Drawing unavailable');
  return drawingSource(name, await readFile(file));
}

/** DXF text for the CAD pane, from a chosen file or a record attachment. DXF is read as is; DWG goes through the
 * operator's converter (MUSTER_DWG2DXF), and without one it is refused. */
export async function drawingSource(name: string, bytes: Buffer) {
  if (!/\.(dwg|dxf)$/i.test(name)) throw Error('Drawing unavailable');
  if (bytes.length > 12_000_000) throw Error('Drawing too large');
  if (/\.dxf$/i.test(name)) return { name, source: bytes.toString('utf8') };
  const converter = process.env.MUSTER_DWG2DXF || '/opt/homebrew/bin/dwg2dxf';
  if (!path.isAbsolute(converter) || !/^AC10\d\d$/.test(bytes.subarray(0, 6).toString('ascii')))
    throw Error('DWG unavailable');
  const folder = await mkdtemp(path.join(tmpdir(), 'muster-plan-'));
  try {
    await writeFile(path.join(folder, 'source.dwg'), bytes, { mode: 0o600 });
    await promisify(execFile)(converter, ['-o', 'preview.dxf', 'source.dwg'], {
      cwd: folder,
      timeout: 20000,
      maxBuffer: 256000,
      windowsHide: true,
      env: { HOME: folder, TMPDIR: folder, PATH: '/usr/bin:/bin', SystemRoot: process.env.SystemRoot },
    });
    const out = path.join(folder, 'preview.dxf');
    if ((await stat(out)).size > 12_000_000) throw Error('Drawing too large');
    return { name, source: await readFile(out, 'utf8') };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
