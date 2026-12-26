export interface PatchFile {
  /** The path after the change; the old path for a deleted file. */ path: string;
  /** What happened besides the lines: "New file", "Deleted", "Renamed from …", "Copied from …", "Mode 100644 → 100755". */ facts: string[];
  /** The hunks alone, ready for InlineDiff; empty when no text changed. */ hunks: string;
  adds: number; dels: number; binary: boolean;
  /** Text in front of this file's change that belongs to no change, such as a commit message. */ note: string;
}
export interface PatchFiles { files: PatchFile[]; /** Text after the last change. */ note: string }

const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

/** A path as a patch writes it: C-quoted by git when it holds unusual bytes, followed by a tab and a date in a plain `diff -u`. */
function patchPath(raw: string): string {
  if (!raw.startsWith('"')) return raw.replace(/\t.*$/, '').trimEnd();
  const bytes: number[] = [], text = new TextEncoder(), named: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11 };
  for (let i = 1; i < raw.length && raw[i] !== '"'; i++) {
    if (raw[i] !== '\\') { const char = String.fromCodePoint(raw.codePointAt(i)!); bytes.push(...text.encode(char)); i += char.length - 1; continue; }
    const octal = /^[0-3][0-7]{2}/.exec(raw.slice(i + 1));
    if (octal) { bytes.push(parseInt(octal[0], 8)); i += 3; } else { i++; bytes.push(named[raw[i]] ?? raw.charCodeAt(i)); }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
const withoutSide = (path: string) => path.replace(/^[ab]\//, '');

/** The path in `diff --git a/x b/x`. Both halves are the same file here: a rename also says so on its own lines, which are used instead. */
function gitPath(rest: string): string {
  if (rest.startsWith('"')) return withoutSide(patchPath(rest));
  const half = (rest.length - 1) / 2, first = rest.slice(0, half), second = rest.slice(half + 1);
  return Number.isInteger(half) && rest[half] === ' ' && withoutSide(first) === withoutSide(second) ? withoutSide(second) : withoutSide(rest.split(' b/').at(-1)!);
}

/**
 * A patch cut into one entry per file, in order. Hunks are read by the line counts in their headers, so a removed line that looks like `--- x` or
 * `diff --git` stays source. Text that is not part of a change is kept as a note, never dropped. Null when this is not a patch, or its counts do not
 * add up: then the file is shown as it is instead of as a diff that might leave something out. `cut` says the text itself was cut short.
 */
export function patchFiles(text: string, cut = false): PatchFiles | null {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const files: PatchFile[] = [];
  let file: PatchFile | undefined, note: string[] = [], hunks: string[] = [], oldMode = '';
  const close = () => { if (file) file.hunks = hunks.join('\n'); hunks = []; };
  const open = (path: string) => { close(); oldMode = ''; file = { path, facts: [], hunks: '', adds: 0, dels: 0, binary: false, note: note.join('\n').trim() }; note = []; files.push(file); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    if (line.startsWith('diff --git ')) { open(gitPath(line.slice(11))); continue; }
    if (/^--- /.test(line) && /^\+\+\+ /.test(lines[i + 1] ?? '')) {
      const before = patchPath(line.slice(4)), after = patchPath(lines[++i].replace(/\r$/, '').slice(4));
      // Without a git header each `---`/`+++` pair starts a file of its own.
      if (!file || hunks.length) { open(''); if (before === '/dev/null') file!.facts.push('New file'); if (after === '/dev/null') file!.facts.push('Deleted'); }
      file!.path = withoutSide(after === '/dev/null' ? before : after); continue;
    }
    const hunk = HUNK.exec(line);
    if (hunk) {
      if (!file) return null;
      hunks.push(line);
      for (let before = Number(hunk[1] ?? 1), after = Number(hunk[2] ?? 1); before > 0 || after > 0;) {
        if (++i >= lines.length) { if (!cut) return null; break; }
        const mark = lines[i][0];
        if (mark === '\\') { hunks.push(lines[i]); continue; }
        if (mark === '-') { before--; file.dels++; } else if (mark === '+') { after--; file.adds++; }
        else if (mark === ' ' || mark === undefined || lines[i] === '\r') { before--; after--; } else if (cut && i === lines.length - 1) break; else return null;
        if (before < 0 || after < 0) return null;
        hunks.push(lines[i]);
      }
      if (lines[i + 1]?.startsWith('\\')) hunks.push(lines[++i]);
      continue;
    }
    if (file && !hunks.length) {
      const fact = /^(new file|deleted file|old|new) mode (\d+)$/.exec(line), moved = /^(rename|copy) (from|to) (.+)$/.exec(line);
      if (fact) {
        if (fact[1] === 'new file') file.facts.push(fact[2] === '100644' ? 'New file' : `New file, mode ${fact[2]}`);
        else if (fact[1] === 'deleted file') file.facts.push('Deleted');
        else if (fact[1] === 'old') oldMode = fact[2]; else file.facts.push(`Mode ${oldMode} → ${fact[2]}`);
        continue;
      }
      if (moved) { if (moved[2] === 'to') file.path = patchPath(moved[3]); else file.facts.push(`${moved[1] === 'copy' ? 'Copied' : 'Renamed'} from ${patchPath(moved[3])}`); continue; }
      if (/^(?:index |similarity index |dissimilarity index )/.test(line)) continue;
      if (/^Binary files .* differ$/.test(line)) { file.binary = true; continue; }
      if (line === 'GIT binary patch') { file.binary = true; while (i + 1 < lines.length && !lines[i + 1].startsWith('diff --git ')) i++; continue; }
    }
    // The signature `git format-patch` ends each patch with.
    if (/^-- ?$/.test(line) && /^\d+\.\d[\w.() -]*$/.test((lines[i + 1] ?? '').trim())) { i++; continue; }
    note.push(line);
  }
  close();
  return files.length ? { files, note: note.join('\n').trim() } : null;
}
