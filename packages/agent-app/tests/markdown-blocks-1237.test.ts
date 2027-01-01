// #1237: the splitter that lets a streaming reply parse only its unfinished blocks. These are parser-level checks of a
// tricky pure function; what the user sees is covered by the DOM suite markdown-blocks-1237-dom.tsx.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import {unified} from 'unified';
import type {Root} from 'mdast';
import {createMarkdownSplitter} from '../src/renderer/markdown-blocks.ts';
import {REMARK_MATH_OPTIONS} from '../src/shared/markdown-math.ts';

// The reply renderer's syntax: maths (when the reply may hold it) before GFM.
const processor = unified().use(remarkParse).use(remarkMath, REMARK_MATH_OPTIONS).use(remarkGfm);
const full = (source: string) => (processor.parse(source) as Root).children;

/** Documents that stress block boundaries: lists that continue after a blank line, ordered lists, fences with blank
 * lines, tables, quotes, setext headings, indented code, maths and HTML. */
const DOCUMENTS = [
  '# Plan\n\nFirst paragraph\nwith a soft break.\n\n- one\n- two\n\n- loose three\n\n  continued item\n\n1. first\n\n2. second\n\n3) other list\n\nAfter the lists.\n',
  'Intro\n\n```ts\nconst a = 1;\n\n\nconst b = 2;\n```\n\n~~~\nplain\n~~~\nText right after a fence.\n\n````md\n```inner```\n````\n',
  '| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n\nTitle\n=====\n\nSub\n---\n\n> quoted\n> more\n\n> second quote\n\n***\n\n    indented code\n\n    still code\n\npara\n',
  'Maths $x$ inline.\n\n$$\na^2\n\nb^2\n$$\n\n<div>\n\nhtml block\n\n</div>\n\n- a\n  - nested\n\n    deep\n\nend\n',
  '## Heading\nparagraph directly after\n# Another\n---\n* * *\n- item\n# Heading after list\n\nlast',
];

for (const [index, document] of DOCUMENTS.entries()) {
    test(`streamed document ${index + 1} splits into the same nodes, with the same positions, as a one-shot parse`, () => {
    const split = createMarkdownSplitter(source => processor.parse(source) as Root);
    for (let end = 0; end <= document.length; end++) {
      const prefix = document.slice(0, end);
      const segments = split(prefix);
      assert.ok(segments, `no fallback for ${JSON.stringify(prefix)}`);
      assert.deepEqual(segments.flatMap(segment => segment.children), full(prefix), `prefix ${end}: ${JSON.stringify(prefix)}`);
    }
  });
}

// Spec: MUS-SPEC-20-1237D (docs/spec/clauses/20-performance.md#mus-spec-20-1237d)
test('random documents streamed in random steps always split like a one-shot parse', () => {
  const LINES = ['text', 'more words', '', '', '- item', '* star', '1. one', '2. two', '3) three', '  indented', '    code', '```js', '```', '~~~',
    '> quote', '# heading', '---', '===', '***', '| a | b |', '| --- | --- |', '$$', 'x $y$ z', '<div>', '</div>', '-', '2', '[^1] note', '\t tab', '  - nested', '> - quoted item', '+ plus', '<!-- note -->', '  ```', '|x|', '   $$', '1.', '    '];
  let seed = 1237;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 40; round++) {
    const document = Array.from({length: 4 + random(14)}, () => LINES[random(LINES.length)]).join('\n') + (random(2) ? '\n' : '');
    const split = createMarkdownSplitter(source => processor.parse(source) as Root);
    for (let end = 0; end <= document.length; end += 1 + random(4)) {
      const prefix = document.slice(0, end);
      const segments = split(prefix);
      if (segments) assert.deepEqual(segments.flatMap(segment => segment.children), full(prefix), `round ${round}: ${JSON.stringify(prefix)}`);
    }
  }
});

test('finished segments keep their identity and only unfinished text is parsed again', () => {
  let parsed = 0;
  const split = createMarkdownSplitter(source => { parsed += source.length; return processor.parse(source) as Root; });
  const paragraph = (n: number) => `Paragraph ${n} ${'word '.repeat(40)}end.\n\n`;
  let text = '';
  const seen = new Map<number, unknown>();
  for (let n = 0; n < 50; n++) {
    text += paragraph(n);
    const segments = split(text)!;
    for (const segment of segments.filter(item => item.finished)) {
      if (seen.has(segment.key)) assert.equal(seen.get(segment.key), segment, 'a finished segment is the same object on every update');
      seen.set(segment.key, segment);
    }
  }
  assert.ok(seen.size >= 48, `${seen.size} finished paragraphs`);
  assert.ok(parsed < text.length * 2.5, `${parsed} characters parsed for ${text.length}`);
});

test('definitions, carriage returns and replacements fall back to a correct parse', () => {
  const split = createMarkdownSplitter(source => processor.parse(source) as Root);
  assert.ok(split('See [the docs][d].\n\nMore text.\n\n'));
  assert.equal(split('See [the docs][d].\n\nMore text.\n\n[d]: https://example.test\n'), null, 'a definition renders the whole document');
  assert.equal(split('See [the docs][d].\n\nMore text.\n\n[d]: https://example.test\n\nAfter.'), null, 'and stays whole while the reply grows');
  const fresh = createMarkdownSplitter(source => processor.parse(source) as Root);
  assert.equal(fresh('one\r\n\r\ntwo'), null);
  const replaced = createMarkdownSplitter(source => processor.parse(source) as Root);
  replaced('First reply.\n\n- a\n- b\n\nTail');
  const segments = replaced('Another reply.\n\nTail')!;
  assert.deepEqual(segments.flatMap(segment => segment.children), full('Another reply.\n\nTail'));
});
