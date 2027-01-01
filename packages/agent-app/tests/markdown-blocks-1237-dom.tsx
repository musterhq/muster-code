/** #1237: a streaming reply parses only the blocks still being written, and finished blocks are not rendered again.
 *  Real MessageBodyCore and MessageBody in linkedom, with a stand-in highlight worker that colours every line.
 *  Run via scripts/test-renderer.mjs. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check.ts';
const require = createRequire(import.meta.url), {parseHTML} = require('linkedom');
const {window} = parseHTML('<html><body><div id="root"></div><div id="reference"></div></body></html>');

class FakeHighlightWorker {
  onmessage?: (event: {data: unknown}) => void;
  onerror?: () => void;
  postMessage({id, source}: {id: number; source: string}) {
    setTimeout(() => this.onmessage?.({data: {id, rows: source.split('\n').map(line => line ? [{content: line, color: '#abcdef'}] : [])}}), 0);
  }
  terminate() {}
}
Object.assign(globalThis, {window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, MutationObserver: window.MutationObserver, Worker: FakeHighlightWorker});
window.muster = {invoke: async () => undefined, subscribe: () => () => {}};

const React = await import('react');
const {createRoot} = await import('react-dom/client');
const {flushSync} = await import('react-dom');
const {default: ReactMarkdown} = await import('react-markdown');
const {default: remarkGfm} = await import('remark-gfm');
const {MessageBodyCore, MarkdownCodeBlock, codeText, safeUrl} = await import('../src/renderer/components/MessageBodyCore');
const {MessageBody} = await import('../src/renderer/components/MessageBody');
const {remarkRichFences} = await import('../src/renderer/markdown-rich-fences');
const {remarkProseBreaks} = await import('../src/renderer/markdown-breaks');
type Components = import('react-markdown').Components;
type PluggableList = import('unified').PluggableList;

// The reply from the performance finding (repro/markdown-prose.mjs): 60-word paragraphs, a heading and a short list
// every fourth paragraph, about 8,000 words in all. Two TypeScript fences near the start: the old parser reused work
// only up to the last closed fence, so the prose after them was parsed again on every update.
const WORDS = 'the change keeps the old path working while the new one is tested on real data first'.split(' ');
function reply(targetWords: number): string {
  let text = '', index = 0;
  while (text.split(/\s+/).length < targetWords) {
    text += `${Array.from({length: 60}, (_, k) => WORDS[(index + k) % WORDS.length]).join(' ')}.\n\n`;
    if (index % 4 === 3) text += `## Step ${index}\n\n- one point\n- another point\n\n`;
    if (index === 1 || index === 3) text += `\`\`\`ts\nconst total${index} = items.reduce((sum, item) => sum + item.size, 0);\nexport function size() { return total${index}; }\n\`\`\`\n\n`;
    index++;
  }
  return text;
}
const REPLY = reply(8000);
/** One streamed update is about 400 characters, one 33 ms patch of a fast model. */
const STEP = 400;
const steps = (text: string) => { const out: string[] = []; for (let end = STEP; end < text.length + STEP; end += STEP) out.push(text.slice(0, Math.min(end, text.length))); return out; };

let parsed = 0, paragraphs = 0;
/** Counts every character the reply's Markdown parser reads, whichever path calls it. */
const countParses: import('unified').Plugin<[], import('mdast').Root> = function () {
  const original = this.parser!;
  this.parser = (document, file) => { parsed += document.length; return original(document, file) as import('mdast').Root; };
};
const before: PluggableList = [countParses];

function Pre({children}: {children?: React.ReactNode}) {
  const child = Array.isArray(children) ? children[0] : children;
  if (!React.isValidElement<{className?: string; children?: React.ReactNode}>(child)) return <pre>{children}</pre>;
  const lang = /language-([\w+-]+)/.exec(child.props.className ?? '')?.[1];
  return <MarkdownCodeBlock text={codeText(child.props.children).replace(/\r?\n$/, '')} lang={lang} copyText={async () => {}}/>;
}
const components: Components = {
  pre: Pre,
  p: ({node: _node, ...props}) => { paragraphs++; return <p dir="auto" {...props}/>; },
};
// One ReactMarkdown over the whole text with the reply's plugins and prose map: the one-shot reference.
const referenceComponents: Components = {
  pre: Pre,
  p: ({node: _node, ...props}) => <p dir="auto" {...props}/>,
  ul: ({node: _node, ...props}) => <ul dir="auto" {...props}/>,
  ol: ({node: _node, ...props}) => <ol dir="auto" {...props}/>,
  li: ({node: _node, ...props}) => <li dir="auto" {...props}/>,
  blockquote: ({node: _node, ...props}) => <blockquote dir="auto" {...props}/>,
};

const host = document.getElementById('root')!, referenceHost = document.getElementById('reference')!;
const root = createRoot(host), reference = createRoot(referenceHost);
const show = (text: string) => flushSync(() => root.render(<MessageBodyCore text={text} components={components} before={before}/>));

// Spec: MUS-SPEC-20-1237A (docs/spec/clauses/20-performance.md#mus-spec-20-1237a)
await check('streaming an 8,000-word reply parses at most three times its length', async () => {
  const updates = steps(REPLY);
  parsed = 0; paragraphs = 0;
  for (const text of updates) show(text);
  const final = REPLY.split(/\n\n+/).filter(block => block.split(' ').length >= 60).length;
  process.stdout.write(`# ${REPLY.length} characters, ${updates.length} updates: ${parsed} characters parsed (${(parsed / REPLY.length).toFixed(2)}x), ${paragraphs} paragraph renders for ${final} paragraphs\n`);
  assert.ok(parsed <= REPLY.length * 3, `${parsed} characters parsed for a ${REPLY.length}-character reply`);
  // A paragraph renders while it is being written and once more when it is finished, never again after that.
  assert.ok(paragraphs <= final * 3, `${paragraphs} paragraph renders for ${final} paragraphs`);
});

// Spec: MUS-SPEC-20-1237B (docs/spec/clauses/20-performance.md#mus-spec-20-1237b)
await check('a streamed reply renders exactly like a one-shot parse, code colours included', async () => {
  flushSync(() => reference.render(<ReactMarkdown remarkPlugins={[remarkGfm, remarkRichFences, remarkProseBreaks]} skipHtml urlTransform={safeUrl} components={referenceComponents}>{REPLY}</ReactMarkdown>));
  await delay(300);
  assert.ok(host.querySelectorAll('code span[style]').length >= 4, 'the streamed fences are coloured');
  assert.equal(host.innerHTML, referenceHost.innerHTML);
  // Lists that continue after a blank line, a table that grows, quotes, a late definition and a carriage return,
  // character by character: each step matches a fresh one-shot render.
  const tricky = '# Title\n\n- one\n\n- two\n\n  more\n\n1. a\n2. b\n\n| k | v |\n| - | - |\n| 1 | 2 |\n\n> quote\n\n```js\nlet x = 1;\n\nx++;\n```\nafter fence\n\n## Title\n\nSee [docs][d].\n\n[d]: https://example.test\n\nEnd\r\nline';
  for (let end = 0; end <= tricky.length; end++) {
    const text = tricky.slice(0, end);
    show(text);
    flushSync(() => reference.render(<ReactMarkdown remarkPlugins={[remarkGfm, remarkRichFences, remarkProseBreaks]} skipHtml urlTransform={safeUrl} components={referenceComponents}>{text}</ReactMarkdown>));
    assert.equal(host.innerHTML, referenceHost.innerHTML, `step ${end}: ${JSON.stringify(text)}`);
  }
});
root.unmount(); reference.unmount();

const replyRoot = createRoot(host);
const showReply = (text: string) => flushSync(() => replyRoot.render(<MessageBody text={text}/>));

// Spec: MUS-SPEC-20-1237C (docs/spec/clauses/20-performance.md#mus-spec-20-1237c)
await check('code blocks keep their element and colours while the rest of the reply streams', async () => {
  const fence = '```ts\nconst answer = 42;\n```\n\n';
  showReply(`Intro paragraph.\n\n${fence}`);
  await delay(300);
  const code = host.querySelector('.md-code code')!;
  assert.ok(code.querySelector('span[style]'), 'the closed fence is coloured');
  let text = `Intro paragraph.\n\n${fence}`;
  for (let index = 0; index < 40; index++) {
    text += index % 10 === 9 ? `## Part ${index}\n\n` : `More words ${index} `;
    showReply(text);
    await delay(5);
    assert.equal(host.querySelector('.md-code code'), code, `update ${index}: the code element is the same node`);
    assert.ok(code.querySelector('span[style]'), `update ${index}: its colours never drop back to plain text`);
  }
});

await check('repeated headings keep unique anchors across finished blocks', async () => {
  showReply('');
  let text = '';
  for (const part of ['## Notes\n\n', 'First.\n\n', '## Notes\n\n', 'Second.\n\n', '## Notes\n\n', 'Third.']) { text += part; showReply(text); }
  assert.deepEqual([...host.querySelectorAll('h2')].map(heading => heading.id), ['muster-heading-notes', 'muster-heading-notes-2', 'muster-heading-notes-3']);
});
replyRoot.unmount();
console.log('PASS: streaming replies parse only unfinished blocks and render like a one-shot parse');
