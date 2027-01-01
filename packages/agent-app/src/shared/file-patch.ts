import {computeHunks, splitLines, type ReviewHunk} from './review-hunks.ts';

/**
 * The one way Muster writes a file change as a unified patch when it has the texts itself (tools it runs, adapters
 * that only report content). Every count surface parses these patches with the same parser, so a patch that is
 * exact here makes the tool row, the turn pill, the Summary and the inline diff agree with Git.
 */

const NO_NEWLINE = '\\ No newline at end of file';

/** A whole file as a unified patch: every line added (or removed). A final newline is a terminator, not a line. */
export function contentPatch(content: string, kind: 'add' | 'delete'): string {
  const lines = content.split(/\r?\n/);
  const newline = lines.at(-1) === '';
  if (newline) lines.pop();
  if (!lines.length) return '';
  const mark = kind === 'add' ? '+' : '-';
  const header = kind === 'add' ? `@@ -0,0 +1,${lines.length} @@` : `@@ -1,${lines.length} +0,0 @@`;
  return [header, ...lines.map(line => mark + line), ...(newline ? [] : [NO_NEWLINE])].join('\n');
}

const CONTEXT = 3;

/** One patch line per text line; the last line of a side that has no terminator is followed by the Git marker. */
function body(mark: string, lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    out.push(mark + line.replace(/\r?\n$/, ''));
    if (!line.endsWith('\n')) out.push(NO_NEWLINE);
  }
  return out;
}

/**
 * `before` → `after` as a unified patch with three lines of context, built from the same line hunks the review host
 * and the editor review use, so the recorded patch and the live review never disagree about which lines changed.
 * Unchanged lines are context, never additions. When the shared line diff gives up, the patch replaces every line:
 * less precise, still complete and still true.
 */
export function unifiedPatch(before: string, after: string): string {
  if (before === after) return '';
  if (!before) return contentPatch(after, 'add');
  if (!after) return contentPatch(before, 'delete');
  const a = splitLines(before), b = splitLines(after);
  const hunks: readonly Pick<ReviewHunk, 'oldStart' | 'oldLines' | 'newStart' | 'newLines'>[] =
    computeHunks(before, after) ?? [{oldStart: 1, oldLines: a.length, newStart: 1, newLines: b.length}];
  const out: string[] = [];
  for (let index = 0; index < hunks.length;) {
    // Changes closer than twice the context share one hunk, as `diff -u` prints them.
    let last = index;
    while (last + 1 < hunks.length && hunks[last + 1].oldStart - (hunks[last].oldStart + hunks[last].oldLines) <= CONTEXT * 2) last++;
    const first = hunks[index];
    const lead = Math.min(CONTEXT, first.oldStart - 1);
    const oldFrom = first.oldStart - lead, newFrom = first.newStart - lead;
    const lines: string[] = body(' ', a.slice(oldFrom - 1, first.oldStart - 1));
    for (let at = index; at <= last; at++) {
      const hunk = hunks[at];
      lines.push(...body('-', a.slice(hunk.oldStart - 1, hunk.oldStart - 1 + hunk.oldLines)), ...body('+', b.slice(hunk.newStart - 1, hunk.newStart - 1 + hunk.newLines)));
      const end = hunk.oldStart - 1 + hunk.oldLines;
      const until = at < last ? hunks[at + 1].oldStart - 1 : Math.min(a.length, end + CONTEXT);
      lines.push(...body(' ', a.slice(end, until)));
    }
    const tail = hunks[last];
    const trailing = Math.min(a.length, tail.oldStart - 1 + tail.oldLines + CONTEXT) - (tail.oldStart - 1 + tail.oldLines);
    const oldCount = tail.oldStart - 1 + tail.oldLines + trailing - (oldFrom - 1);
    const newCount = tail.newStart - 1 + tail.newLines + trailing - (newFrom - 1);
    // `diff -u` names the line before an empty side (0 when it is the top of the file).
    const range = (from: number, count: number) => `${count ? from : from - 1},${count}`;
    out.push(`@@ -${range(oldFrom, oldCount)} +${range(newFrom, newCount)} @@`, ...lines);
    index = last + 1;
  }
  return out.join('\n');
}
