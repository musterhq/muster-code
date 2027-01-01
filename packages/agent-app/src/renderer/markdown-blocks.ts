/** Splits a streaming reply into finished blocks and the blocks still being written (#1237).
 *
 * A reply only grows while it streams. Once a later top-level block has started, an earlier one is usually final:
 * CommonMark reads block structure line by line, so nothing appended can change it. The splitter keeps those finished
 * nodes and parses only the text after them on the next update. Each finished segment keeps its object identity, so
 * the renderer can skip it entirely.
 *
 * When is a block final? A later block must exist and:
 * - a blank line separates them. A list also needs the later block's first line to be complete, because a half-written
 *   "2" can still become "2. item" and continue the list;
 * - or, with no blank line, the block is closed by its own last line: a heading, a thematic break or a closed fence.
 *   A paragraph, table, quote or list without a blank line after it can still absorb the next line.
 *
 * A line that opens with $$ holds everything after it open: the maths syntax only makes a block of it once the closing
 * $$ arrives, and that block can reach back over blank lines.
 *
 * Definitions are document-wide (a later `[ref]: url` turns earlier text into a link), and a CR can become half of a
 * CRLF, so a document with either is rendered whole (`null`). Nodes carry document positions, as a one-shot parse
 * would give them, because the streaming fade, maths copy and plans read source offsets. */
import type {Root, RootContent} from 'mdast';
import {hasDefinitions, shiftPositions} from './markdown-incremental.ts';

export interface MarkdownSegment {
  /** Source offset of the first node: the React key, stable from the first update that shows the node. */
  key: number;
  /** Pristine top-level nodes with document positions. Remark transforms mutate trees, so renders take a copy. */
  children: RootContent[];
  /** No later text can change these nodes. */
  finished: boolean;
}

export type MarkdownSplit = MarkdownSegment[] | null;

const FENCED = /^[ \t]*(?:`{3,}|~{3,}|\${2,})/;

function closedByLastLine(node: RootContent, text: string, start: number): boolean {
  if (node.type === 'heading' || node.type === 'thematicBreak') return true;
  // A fence or a $$ block followed by another block has met its closing line. Indented code has no closing line.
  return (node.type === 'code' || (node.type as string) === 'math') && FENCED.test(text.slice(start, start + 16));
}

function finishedBefore(node: RootContent, next: RootContent, text: string): boolean {
  const start = node.position?.start.offset, end = node.position?.end.offset, following = next.position?.start.offset;
  if (start === undefined || end === undefined || following === undefined) return false;
  // A line opening with $$ only becomes a maths block once its closing $$ arrives, and then takes in every block up to
  // it, blank lines included. Until then, nothing from that line on is final.
  if (node.type !== 'code' && (node.type as string) !== 'math' && /(?:^|\n) {0,3}\$\$/.test(text.slice(start, end))) return false;
  const gap = text.slice(end, following);
  if (/\S/.test(gap)) return false;
  const fenced = closedByLastLine(node, text, start);
  // Indented code keeps the blank lines after it, and the parser then reads the next line differently from the start
  // of a document ("- " after it is a paragraph, not an empty list item), so it is never cut after. Nor is raw HTML.
  if (node.type === 'html' || (node.type === 'code' && !fenced)) return false;
  if (/\n[ \t]*\n/.test(gap)) return node.type !== 'list' || text.indexOf('\n', following) !== -1;
  return fenced;
}

/** `parse` must be the same parser, with the same syntax plugins, that renders the reply. `group` renders the nodes
 * that are already final at the first update as one segment (opening a finished reply); later ones get a segment each,
 * so a node keeps its key, and its DOM, when it changes from open to finished. */
export function createMarkdownSplitter(parse: (source: string) => Root, {group = true}: {group?: boolean} = {}): (text: string) => MarkdownSplit {
  let prefix = '';
  let line = 1;
  let finished: MarkdownSegment[] = [];
  let started = false;
  let whole: string | undefined;

  return (text) => {
    if (text.includes('\r') || text.includes('\uFEFF')) return null;
    if (whole !== undefined && text.startsWith(whole)) return null;
    whole = undefined;
    if (!text.startsWith(prefix)) {
      // An edit or a replacement, not growth: start again.
      prefix = ''; line = 1; finished = []; started = false;
    }
    const offset = prefix.length;
    const root = parse(text.slice(offset));
    if (hasDefinitions(root)) {
      // Stay whole for the rest of this reply: switching back and forth would remount its blocks.
      whole = text;
      return null;
    }
    const nodes = root.children;
    for (const node of nodes) shiftPositions(node, offset, line - 1);
    let count = 0;
    while (count < nodes.length - 1 && finishedBefore(nodes[count]!, nodes[count + 1]!, text)) count++;
    if (count) {
      const done = nodes.slice(0, count);
      if (!started && group) finished.push({key: done[0]!.position!.start.offset!, children: done, finished: true});
      else for (const node of done) finished.push({key: node.position!.start.offset!, children: [node], finished: true});
      const next = nodes[count]!.position!.start;
      const boundary = text.lastIndexOf('\n', next.offset! - 1) + 1;
      prefix = text.slice(0, boundary);
      line = next.line;
    }
    started = true;
    const open = nodes.slice(count).map((node): MarkdownSegment => ({key: node.position?.start.offset ?? -1, children: [node], finished: false}));
    return open.length ? [...finished, ...open] : finished.slice();
  };
}
