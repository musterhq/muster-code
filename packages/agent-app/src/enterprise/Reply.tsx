import React from 'react';
import type {Components} from 'react-markdown';
import {MessageBodyCore, MarkdownCodeBlock, codeText} from '../renderer/components/MessageBodyCore';
import {MarkdownTableCore} from '../renderer/components/MarkdownTableCore';
import {inferMarkdownCodeLanguages} from '../renderer/components/codeLanguage';
import './Reply.css';

type Props = {text: string; hosts: readonly string[]; onOpen: (url: string) => void};

// Only user initiated copy actions can write. There is no personal preload in this window.
async function copyText(text: string) {
  await navigator.clipboard.writeText(text);
}

function permitted(raw: string | undefined, hosts: readonly string[]) {
  if (!raw) return;
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && !url.username && !url.password && hosts.includes(url.host)) return url.href;
  } catch {
    // Relative and local paths have no meaning in a managed conversation.
  }
}

function Code({children}: {children?: React.ReactNode}) {
  const child = Array.isArray(children) ? children[0] : children;
  if (!React.isValidElement<{className?: string; children?: React.ReactNode}>(child)) return <pre>{children}</pre>;
  const lang = /language-([\w+-]+)/.exec(child.props.className ?? '')?.[1];
  const text = codeText(child.props.children).replace(/\r?\n$/, '');
  return <MarkdownCodeBlock text={text} lang={lang} copyText={copyText}/>;
}

const LinkContext = React.createContext<Pick<Props, 'hosts' | 'onOpen'> | null>(null);

function WorkLink({href, children}: {href?: string; children?: React.ReactNode}) {
  const access = React.useContext(LinkContext);
  const url = access && permitted(href, access.hosts);
  return url ? <button type="button" className="md-resource-link" title={url} onClick={() => access.onOpen(url)}>{children}</button>
    : <span>{children}</span>;
}

const components: Components = {
  a: WorkLink,
  img: ({alt}) => <span className="md-unavailable-link">[Image: {alt || 'image'} — preview unavailable]</span>,
  table: ({node: _node, ...props}) => <MarkdownTableCore {...props} copyText={copyText}/>,
  pre: Code,
};

// Typing in the composer or refreshing access must not reparse every reply,
// reset a table's open menu or discard a code block's wrapping preference.
const ReplyBody = React.memo(function ReplyBody({text}: {text: string}) {
  return <div className="enterprise-reply timeline-row">
    <div className="msg-assistant"><div className="md-body">
      <MessageBodyCore text={inferMarkdownCodeLanguages(text)} components={components} leadingLabels/>
    </div></div>
  </div>;
});

export function Reply({text, hosts, onOpen}: Props) {
  return <LinkContext.Provider value={{hosts, onOpen}}><ReplyBody text={text}/></LinkContext.Provider>;
}
