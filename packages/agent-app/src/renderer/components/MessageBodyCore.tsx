import React, {useEffect, useRef, useState} from 'react';
import ReactMarkdown, {type Components} from 'react-markdown';
import type {PluggableList, Plugin} from 'unified';
import {Check, Code, Copy, WrapText, X} from 'lucide-react';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import {unified} from 'unified';
import type {Root} from 'mdast';
import {createIncrementalMarkdownPlugin} from '../markdown-incremental';
import {createMarkdownSplitter, type MarkdownSegment} from '../markdown-blocks';
import {remarkLeadingLabels} from '../markdown-labels';
import {remarkProseBreaks} from '../markdown-breaks';
import {remarkRichFences} from '../markdown-rich-fences';
import {HighlightedCode} from './HighlightedCode';
import './message-body.css';

type WriteText = (value: string) => Promise<void>;

const HAS_PROTOCOL = /^[a-z][a-z0-9+.-]*:/i;
const SAFE_PROTOCOL = /^(https?|mailto):/i;

/** Allow http(s)/mailto and relative refs; drop javascript:, data:, etc. */
export function safeUrl(url: string): string | null {
  const value = url.trim();
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  if (HAS_PROTOCOL.test(value) && !/^[^:]+:\d+(?::\d+)?$/.test(value)) return SAFE_PROTOCOL.test(value) ? value : null;
  return value;
}

type CopyState = 'idle' | 'copied' | 'error';

export function MarkdownCopyButton({
  copyText,
  getText,
  label,
}: {
  copyText: WriteText;
  getText: () => string;
  label: string;
}): React.ReactElement {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onClick = () => {
    copyText(getText()).then(
      () => setState('copied'),
      () => setState('error'),
    );
    if (timer.current) clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setState('idle');
    }, 1500);
  };

  return (
    <button
      type="button"
      className="md-copy"
      data-state={state}
      aria-label={state === 'error' ? `${label} failed` : state === 'copied' ? `${label} copied` : label}
      title={label}
      onClick={onClick}
    >
      {state === 'copied' ? <Check size={13} /> : state === 'error' ? <X size={13} /> : <Copy size={13} />}
    </button>
  );
}

/** Flatten a fenced code block's children to the literal source text. */
export function codeText(children: React.ReactNode): string {
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(codeText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(children)) {
    return codeText(children.props.children);
  }
  return '';
}

const LANGUAGE_NAMES: Record<string, string> = {
  text: 'Plain text', txt: 'Plain text', plaintext: 'Plain text', plain: 'Plain text',
  ts: 'TypeScript', typescript: 'TypeScript', tsx: 'TSX', js: 'JavaScript', javascript: 'JavaScript', jsx: 'JSX', mjs: 'JavaScript', cjs: 'JavaScript',
  sh: 'Shell', shell: 'Shell', bash: 'Bash', zsh: 'Zsh', console: 'Terminal', shellsession: 'Terminal', ps1: 'PowerShell', powershell: 'PowerShell',
  py: 'Python', python: 'Python', rb: 'Ruby', ruby: 'Ruby', go: 'Go', rs: 'Rust', rust: 'Rust', java: 'Java', kt: 'Kotlin', kotlin: 'Kotlin', swift: 'Swift',
  c: 'C', h: 'C', cpp: 'C++', 'c++': 'C++', cs: 'C#', csharp: 'C#', php: 'PHP', sql: 'SQL', json: 'JSON', jsonc: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML',
  ini: 'INI', xml: 'XML', html: 'HTML', css: 'CSS', scss: 'SCSS', md: 'Markdown', markdown: 'Markdown', diff: 'Diff', patch: 'Diff', dockerfile: 'Dockerfile',
  graphql: 'GraphQL', proto: 'Protocol Buffers', lua: 'Lua', r: 'R', scala: 'Scala', dart: 'Dart', elixir: 'Elixir', ex: 'Elixir', vue: 'Vue', svelte: 'Svelte', make: 'Makefile', makefile: 'Makefile',
};
/** The fence's language as people say it ("Plain text", "TypeScript"), not its short tag. */
export function languageLabel(lang?: string): string {
  if (!lang) return 'Plain text';
  const key = lang.toLowerCase();
  return LANGUAGE_NAMES[key] ?? (lang.length <= 4 ? lang.toUpperCase() : lang[0]!.toUpperCase() + lang.slice(1));
}


export function MarkdownCodeBlock({text, lang, copyText, children}: {
  text:string; lang?:string; copyText:WriteText; children?:React.ReactNode;
}) {
  const [wrap, setWrap] = useState(false);
  return (
      <div className="md-code" data-language={lang ?? 'text'}>
        {children}
        <div className="md-code-head">
          <span className="md-code-lang"><Code size={13} aria-hidden="true" />{languageLabel(lang)}</span>
          <span className="md-code-actions">
            <button type="button" className="md-copy md-code-wrap" aria-pressed={wrap} aria-label={wrap ? 'Stop wrapping lines' : 'Wrap long lines'} title={wrap ? 'Stop wrapping lines' : 'Wrap long lines'} onClick={() => setWrap(value => !value)}><WrapText size={13} aria-hidden="true" /></button>
            <MarkdownCopyButton copyText={copyText} getText={() => text} label="Copy code" />
          </span>
        </div>
        <pre className={`md-code-body${wrap ? ' is-wrapped' : ''}`}><HighlightedCode source={text} language={lang ?? 'text'}/></pre>
      </div>
  );
}

const prose: Components = {
  // Right-to-left prose: each block takes its direction (and list-marker side) from its own first strong character.
  p: ({node: _node, ...props}) => <p dir="auto" {...props}/>,
  ul: ({node: _node, ...props}) => <ul dir="auto" {...props}/>,
  ol: ({node: _node, ...props}) => <ol dir="auto" {...props}/>,
  li: ({node: _node, ...props}) => <li dir="auto" {...props}/>,
  blockquote: ({node: _node, ...props}) => <blockquote dir="auto" {...props}/>,
};

/** Heading names seen so far in each segment of one reply, in document order, so a repeated heading still gets a
 * unique anchor when the segments before it are not rendered again. */
class OccurrenceRegistry {
  private readonly slots = new Map<number, string[]>();
  begin(slot: number): void { this.slots.set(slot, []); }
  retain(slots: ReadonlySet<number>): void { for (const slot of this.slots.keys()) if (!slots.has(slot)) this.slots.delete(slot); }
  next(slot: number, name: string): number {
    let count = 0;
    for (const [key, names] of this.slots) if (key < slot) for (const seen of names) if (seen === name) count++;
    let own = this.slots.get(slot);
    if (!own) this.slots.set(slot, own = []);
    for (const seen of own) if (seen === name) count++;
    own.push(name);
    return count;
  }
}
const OccurrenceScope = React.createContext<{registry: OccurrenceRegistry; slot: number} | null>(null);

/** How many earlier headings of this reply have the same `name`: 0 for the first. Call it once per rendered heading. */
export function useHeadingOccurrence(name: string): number {
  const scope = React.useContext(OccurrenceScope);
  return scope ? scope.registry.next(scope.slot, name) : 0;
}

/** Hands a segment's already parsed nodes to the processor as its document. Later parses on the same processor
 * (synthetic text from a transform) still use the real parser. */
function segmentDocument(segment: MarkdownSegment): Plugin<[], Root> {
  return function () {
    const original = this.parser;
    let parsed = false;
    this.parser = (document, file) => {
      if (parsed && original) return original(document, file) as Root;
      parsed = true;
      return {type: 'root', children: structuredClone(segment.children)} satisfies Root;
    };
  };
}

interface SegmentProps {
  segment: MarkdownSegment; text: string; plugins: PluggableList; rehypePlugins?: PluggableList;
  components: Components; registry: OccurrenceRegistry;
}

/** One segment of a reply. A finished segment never renders again while the reply grows: `text` changes on every
 * update but the segment only reads offsets inside itself, so it is left out of the comparison. */
const MarkdownSegmentView = React.memo(function MarkdownSegmentView({segment, text, plugins, rehypePlugins, components, registry}: SegmentProps) {
  registry.begin(segment.key);
  const scope = React.useMemo(() => ({registry, slot: segment.key}), [registry, segment.key]);
  const remarkPlugins = React.useMemo<PluggableList>(() => [...plugins, segmentDocument(segment)], [plugins, segment]);
  return <OccurrenceScope.Provider value={scope}>
    <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} skipHtml urlTransform={safeUrl} components={components}>{text}</ReactMarkdown>
  </OccurrenceScope.Provider>;
}, (previous, next) => previous.segment === next.segment && previous.plugins === next.plugins && previous.rehypePlugins === next.rehypePlugins
  && previous.components === next.components && previous.registry === next.registry);

/** Shared reply parser and prose. Each surface supplies its own link, image and
 * code capabilities so managed chats never import the personal runtime.
 *
 * #1237: the reply is split into finished blocks and the blocks still being written (markdown-blocks.ts). Only the
 * text after the finished blocks is parsed on each update, and finished blocks are not rendered again. The output is
 * the same as one ReactMarkdown over the whole text: segments are joined by the newline the root would put there. */
export function MessageBodyCore({text, components, leadingLabels, asDocument, before, after, rehypePlugins}: {
  text:string; components:Components; leadingLabels?:boolean; asDocument?:boolean;
  before?:PluggableList; after?:PluggableList; rehypePlugins?:PluggableList;
}) {
  const plugins=React.useMemo<PluggableList>(()=>[
    ...(before??[]), remarkGfm, remarkRichFences,
    ...(leadingLabels?[remarkLeadingLabels]:[]), ...(after??[]), ...(asDocument?[]:[remarkProseBreaks]),
  ],[before,after,leadingLabels,asDocument]);
  const merged=React.useMemo<Components>(()=>({...prose,...components}),[components]);
  const registry=React.useRef<OccurrenceRegistry>(null);
  registry.current??=new OccurrenceRegistry();
  const mounted=React.useRef(false);
  // A reply that opens finished renders its final blocks as one segment; after that each block gets its own.
  const splitter=React.useMemo(()=>{
    const processor=unified().use(remarkParse).use(plugins);
    return createMarkdownSplitter(source=>processor.parse(source) as Root, {group: !mounted.current});
  },[plugins]);
  // The whole-document path (definitions, CR): the code-fence prefix cache still saves part of the parse.
  const wholePlugins=React.useMemo<PluggableList>(()=>[...plugins, createIncrementalMarkdownPlugin()],[plugins]);
  const segments=React.useMemo(()=>splitter(text),[splitter,text]);
  useEffect(()=>{mounted.current=true;},[]);
  if(!segments){
    registry.current.retain(new Set([0]));
    registry.current.begin(0);
    return <OccurrenceScope.Provider value={wholeScope(registry.current)}>
      <ReactMarkdown remarkPlugins={wholePlugins} rehypePlugins={rehypePlugins} skipHtml
        urlTransform={safeUrl} components={merged}>{text}</ReactMarkdown>
    </OccurrenceScope.Provider>;
  }
  registry.current.retain(new Set(segments.map(segment=>segment.key)));
  return <>{segments.map((segment,index)=><React.Fragment key={segment.key}>
    {index>0&&'\n'}
    <MarkdownSegmentView segment={segment} text={text} plugins={plugins} rehypePlugins={rehypePlugins} components={merged} registry={registry.current!}/>
  </React.Fragment>)}</>;
}

const wholeScopes=new WeakMap<OccurrenceRegistry,{registry:OccurrenceRegistry;slot:number}>();
function wholeScope(registry:OccurrenceRegistry){
  let scope=wholeScopes.get(registry);
  if(!scope) wholeScopes.set(registry,scope={registry,slot:0});
  return scope;
}
