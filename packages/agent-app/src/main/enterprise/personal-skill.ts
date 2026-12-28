import {dialog, type BrowserWindow, type OpenDialogReturnValue} from 'electron';
import {constants} from 'node:fs';
import {lstat, open} from 'node:fs/promises';
import {basename, dirname, isAbsolute, normalize} from 'node:path';
import {redactSecrets} from '../../runtime/secret-redaction.ts';

const MAX_BYTES = 48 * 1024;
const MAX_CHARS = 3500;
const unsafeText = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b\u202a-\u202e\u2066-\u2069\ufeff]/;
class SelectionError extends Error {}

/** Read the selected regular file through a single, bounded, read-only handle.
 * No plugin manifests, adjacent files or directories are enumerated. */
async function readSelection(path: string) {
  const name = basename(path);
  if (!isAbsolute(path) || normalize(path) !== path || /^[\\/]{2}/.test(path) ||
      !/^[^.].*\.md$/i.test(name) || /[:\\\r\n\t]/.test(name) || unsafeText.test(name))
    throw new SelectionError('Choose one local Markdown file ending in .md.');
  // Refuse links in the selected path as well as a link at the final component.
  for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
    const parent = await lstat(dir);
    if (!parent.isDirectory() || parent.isSymbolicLink()) throw new SelectionError('Choose the original file outside any linked folders.');
  }
  const before = await lstat(path, {bigint: true});
  if (!before.isFile() || before.isSymbolicLink()) throw new SelectionError('Choose the original Markdown file, not a link or folder.');
  if (before.size > MAX_BYTES) throw new SelectionError('Choose a Markdown file of 48 KB or less.');
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const unchanged = async () => {
      const now = await file.stat({bigint: true});
      if (!now.isFile() || now.dev !== before.dev || now.ino !== before.ino || now.size !== before.size ||
          now.mtimeNs !== before.mtimeNs || now.ctimeNs !== before.ctimeNs)
        throw new SelectionError('The selected file changed. Choose it again.');
    };
    await unchanged();
    const bytes = Buffer.alloc(Number(before.size));
    for (let offset = 0; offset < bytes.length;) {
      const {bytesRead} = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new SelectionError('The selected file changed. Choose it again.');
      offset += bytesRead;
    }
    await unchanged();
    let content: string;
    try { content = new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
    catch { throw new SelectionError('Choose a Markdown file saved as UTF-8 text.'); }
    if (!content.trim() || unsafeText.test(content)) throw new SelectionError('Choose a nonempty Markdown file containing plain text.');
    if (content.length > MAX_CHARS) throw new SelectionError('Choose instructions with at most 3,500 characters.');
    if (redactSecrets(name) !== name || redactSecrets(content) !== content ||
        /^(?:credentials?|passwords?|secrets?|id_rsa|id_ed25519)\.md$/i.test(name))
      throw new SelectionError('The selection may contain credentials. Choose a file without secrets.');
    return {name, content};
  } finally { await file.close(); }
}

/** A managed chat may review one user-selected instruction file. Selecting a
 * plugin skill grants no access to its scripts, tools or account settings. */
export async function choosePersonalSkill(
  win: BrowserWindow,
  kind: 'skill' | 'plugin',
  permitted: () => Promise<boolean>,
): Promise<{name:string; content:string} | null> {
  async function checkAccess() {
    try {
      if (!win.isDestroyed() && await permitted() && !win.isDestroyed()) return;
    } catch { /* Never forward account or connection details. */ }
    throw new SelectionError('Skill access is unavailable. Check your workspace and try again.');
  }
  if (kind !== 'skill' && kind !== 'plugin') throw new SelectionError('Choose a skill or plugin skill.');
  await checkAccess();
  let choice: OpenDialogReturnValue;
  try {
    choice = await dialog.showOpenDialog(win, {
      title: kind === 'plugin' ? 'Choose a plugin’s skill file' : 'Choose a personal skill',
      message: 'Choose one Markdown file to review in your work chat. Only its text will be added.',
      buttonLabel: 'Review',
      properties: ['openFile', 'showHiddenFiles', 'noResolveAliases', 'dontAddToRecent'],
      filters: [{name: 'Markdown instructions', extensions: ['md']}],
    });
  } catch {
    throw new SelectionError('The file picker couldn’t open. Try again.');
  }
  if (choice.canceled || !choice.filePaths.length) return null;
  if (choice.filePaths.length !== 1) throw new SelectionError('Choose one Markdown file at a time.');
  await checkAccess();
  const selected = await readSelection(choice.filePaths[0]).catch(error => {
    if (error instanceof SelectionError) throw error;
    throw new SelectionError('The selected file couldn’t be read. Choose a local Markdown file you can open.');
  });
  await checkAccess();
  return selected;
}
