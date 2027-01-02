/**
 * #1331 Issues screen: the comment box floating at the foot of the issue panel. ⌘/Ctrl+Enter posts. The draft is kept per
 * issue on this computer; it is cleared only once the host took the comment, so a failure keeps every word.
 *
 * Portions derived from T3 Code (apps/web/src/components/issue/IssueCommentComposer.tsx and the comment draft atoms of
 * packages/client-runtime/src/state/issues.ts at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License.
 * See THIRD_PARTY_NOTICES.md.
 */
import React, {useRef, useState} from 'react';
import {ArrowUp, Loader2} from 'lucide-react';
import type {IssueComment} from '../../../shared/domains/github-protocol';
import {invoke} from '../../bridge';
import {issueFailure} from './issueToasts';

export const ISSUE_DRAFTS_KEY = 'muster.issues.drafts.v1';
const DRAFTS_KEPT = 50;

type Drafts = Record<string, {body: string; at: number}>;
function readDrafts(): Drafts {
  try { const raw = JSON.parse(localStorage.getItem(ISSUE_DRAFTS_KEY) ?? '{}'); return raw && typeof raw === 'object' ? raw as Drafts : {}; } catch { return {}; }
}
export function readIssueDraft(key: string): string { return readDrafts()[key]?.body ?? ''; }
export function writeIssueDraft(key: string, body: string): void {
  try {
    const all = readDrafts();
    if (body) all[key] = {body, at: Date.now()}; else delete all[key];
    const kept = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, DRAFTS_KEPT);
    localStorage.setItem(ISSUE_DRAFTS_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch { /* storage full: the draft lives until the panel closes */ }
}

export function IssueCommentComposer({folderId, number, draftKey, blocked, onPosted}: {
  folderId: string;
  number: number;
  /** The issue's identity for its draft (host, repository and number). */
  draftKey: string;
  /** Why the viewer cannot comment here; null when they can. */
  blocked: string | null;
  onPosted: (comment: IssueComment) => void;
}) {
  const [body, setBodyState] = useState(() => readIssueDraft(draftKey));
  const [posting, setPosting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const setBody = (next: string) => { setBodyState(next); writeIssueDraft(draftKey, next); };
  const locked = blocked !== null || posting;
  const submit = async () => {
    const text = body.trim();
    if (locked || !text) return;
    setPosting(true);
    try {
      const comment = await invoke('github.issue.comment', {folderId, number, body: text});
      setBody('');
      onPosted(comment);
    } catch (cause) {
      issueFailure('The comment could not be posted', cause);
    } finally {
      setPosting(false);
      requestAnimationFrame(() => textareaRef.current?.focus({preventScroll: true}));
    }
  };
  return <div className="issue-composer-dock">
    <form className="issue-composer" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <textarea ref={textareaRef} rows={2} dir="auto" aria-label="Add a comment" placeholder={blocked ?? 'Leave a comment'} value={body} disabled={locked}
        onChange={event => setBody(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) { event.preventDefault(); if (!event.repeat) void submit(); }
        }}/>
      <div className="issue-composer-actions">
        <button type="submit" className="issue-composer-send" disabled={locked || !body.trim()} aria-label={posting ? 'Posting comment' : 'Comment'} title={posting ? 'Posting comment' : 'Comment'}>
          {posting ? <Loader2 size={15} className="is-spinning" aria-hidden="true"/> : <ArrowUp size={15} aria-hidden="true"/>}
        </button>
      </div>
    </form>
  </div>;
}
