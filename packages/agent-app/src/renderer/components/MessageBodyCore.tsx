import React, {useEffect, useRef, useState} from 'react';
import ReactMarkdown, {type Components} from 'react-markdown';
import type {PluggableList} from 'unified';
import {Check, Code, Copy, WrapText, X} from 'lucide-react';
import remarkGfm from 'remark-gfm';
import {createIncrementalMarkdownPlugin} from '../markdown-incremental';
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

/** Shared reply parser and prose. Each surface supplies its own link, image and
 * code capabilities so managed chats never import the personal runtime. */
export function MessageBodyCore({text, components, leadingLabels, asDocument, before, after, rehypePlugins}: {
  text:string; components:Components; leadingLabels?:boolean; asDocument?:boolean;
  before?:PluggableList; after?:PluggableList; rehypePlugins?:PluggableList;
}) {
  const plugins=React.useMemo<PluggableList>(()=>[
    ...(before??[]), remarkGfm, createIncrementalMarkdownPlugin(), remarkRichFences,
    ...(leadingLabels?[remarkLeadingLabels]:[]), ...(after??[]), ...(asDocument?[]:[remarkProseBreaks]),
  ],[before,after,leadingLabels,asDocument]);
  return <ReactMarkdown remarkPlugins={plugins} rehypePlugins={rehypePlugins} skipHtml
    urlTransform={safeUrl} components={{...prose,...components}}>{text}</ReactMarkdown>;
}
