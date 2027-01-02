/**
 * #1331 Issues screen: small pieces the issue panel shares: a person with their avatar, the description and comment
 * markdown (Muster's pull request renderer: GitHub-flavoured, no raw HTML, links open in the in-app browser) and the
 * read-only reaction bar.
 *
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/pullRequestPresentation.tsx and PullRequestReactions.tsx
 * at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type {IssueReaction, PullRequestActor} from '../../../shared/domains/github-protocol';
import {openBrowserTab} from '../../store';
import {MarkdownTable} from '../MarkdownTable';
import {safeUrl} from '../MessageBody';
import {PullRequestActorAvatar} from '../pulls/pullRequestPresentation';
import {REACTION_EMOJI} from './issuePresentation';

export function IssueActor({actor}: {actor: PullRequestActor | null}) {
  const login = actor?.login ?? 'ghost';
  return <span className="issue-actor" title={actor?.name && actor.name !== login ? `${actor.name} (@${login})` : login}>
    <PullRequestActorAvatar actor={actor}/><span className="issue-actor-name">{login}</span>
  </span>;
}

const safeLink = (url: string) => safeUrl(url) ?? '';
export function IssueMarkdown({text}: {text: string}) {
  return <div className="md-body issue-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={safeLink}
    components={{table: ({node: _node, ...props}) => <MarkdownTable {...props}/>, a: ({href, children}) => <a href={href} onClick={event => { event.preventDefault(); if (href) openBrowserTab(href); }}>{children}</a>}}>{text}</ReactMarkdown></div>;
}

/** Who reacted how, as the host counts it; the viewer's own reactions are marked. Reading only. */
export function IssueReactions({reactions}: {reactions: ReadonlyArray<IssueReaction>}) {
  if (reactions.length === 0) return null;
  return <ul className="issue-reactions" aria-label="Reactions">
    {reactions.map(reaction => <li key={reaction.content} className="issue-reaction" data-mine={reaction.viewerHasReacted || undefined}
      title={`${reaction.count} ${reaction.content.toLowerCase().replace('_', ' ')}${reaction.viewerHasReacted ? ', including you' : ''}`}>
      <span aria-hidden="true">{REACTION_EMOJI[reaction.content] ?? reaction.content}</span><span>{reaction.count}</span>
    </li>)}
  </ul>;
}
