/**
 * Link pull request (#1331 part 4): a URL, 123 or #123, with a debounced live preview ("{author} wants to merge into
 * {base}") before the link is made.
 *
 * Ported from T3 Code (https://github.com/pingdotgg/t3code, commit 62a7f1bc), MIT License, Copyright (c) 2026 T3 Tools Inc.:
 * `apps/web/src/components/pullRequest/LinkPullRequestDialog.tsx` (LinkPullRequestDialogHost, LinkPullRequestPreview,
 * LinkPullRequestDialog, the validation copy and the single in-flight submit). Adapted to Muster's runtime links and
 * tokens. Full licence text: licenses/t3code-MIT.txt.
 */
import React, {useEffect, useId, useRef, useState, useSyncExternalStore} from 'react';
import {Dialog} from '@base-ui/react/dialog';
import {Link2, X} from 'lucide-react';
import {resolveLinkPullRequestInput, type ChatLinkTarget} from '../../../shared/chat-links';
import type {GitHubPullRequest} from '../../../shared/domains/github-protocol';
import {invoke} from '../../bridge';
import {folderForLink, linkChat, projectForFolders} from '../../chatLinks';
import {cleanIpcError} from '../resourceErrors';
import {PrStateIcon} from '../GitStatus';
import {useChatFolderIds} from './linkShared';
import './links.css';

// Hosted once in the app so it survives the menu or palette that opened it closing.
let dialogChatId: string | null = null;
const dialogListeners = new Set<() => void>();
const setDialogChat = (chatId: string | null) => { dialogChatId = chatId; dialogListeners.forEach(listener => listener()); };
export function openLinkPullRequestDialog(chatId: string): void { if (dialogChatId !== chatId) setDialogChat(chatId); }
export function closeLinkPullRequestDialog(): void { setDialogChat(null); }

export function LinkPullRequestDialogHost(): React.ReactElement | null {
  const chatId = useSyncExternalStore(listener => { dialogListeners.add(listener); return () => { dialogListeners.delete(listener); }; }, () => dialogChatId);
  if (chatId === null) return null;
  return <LinkPullRequestDialog key={chatId} chatId={chatId} onClose={() => { if (dialogChatId === chatId) setDialogChat(null); }}/>;
}

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setSettled(value), ms); return () => clearTimeout(timer); }, [value, ms]);
  return settled;
}

type ResolvedLink = ChatLinkTarget & {url: string};
const PR_STATE_LABEL = {open: 'Open', closed: 'Closed', merged: 'Merged'} as const;

/** The pull request an input resolves to: its title, author and state once the host answers, and the bare
 *  host/repo #N line while it loads or when no folder of this chat can read it. */
function LinkPullRequestPreview({link, folderIds}: {link: ResolvedLink; folderIds: readonly string[]}): React.ReactElement {
  // Typing a URL resolves a new number per keystroke; only ask the host once it settles.
  const settledUrl = useDebounced(link.url, 300);
  const [preview, setPreview] = useState<{url: string; pr: GitHubPullRequest} | null>(null);
  useEffect(() => {
    if (settledUrl !== link.url) return;
    let live = true;
    void folderForLink(link, folderIds).then(folderId => folderId ? invoke('github.pr.get', {folderId, number: link.number}) : null)
      .then(pr => { if (live && pr) setPreview({url: link.url, pr}); }, () => undefined);
    return () => { live = false; };
  }, [settledUrl, folderIds.join('\n')]);
  const identity = <p className="link-preview-identity"><span className="link-preview-repo">{`${link.host}/${link.repo}`}</span><span className="link-preview-number">#{link.number}</span></p>;
  const pr = preview?.url === link.url ? preview.pr : null;
  if (!pr) return <div className="link-preview is-bare" data-testid="link-preview">{identity}</div>;
  const state = pr.draft && pr.state === 'open' ? 'Draft' : PR_STATE_LABEL[pr.state];
  return <div className="link-preview" data-testid="link-preview">
    <PrStateIcon state={pr.state} draft={pr.draft} size={16}/>
    <div className="link-preview-body">
      <p className="link-preview-title">{pr.title}</p>
      {identity}
      <p className="link-preview-merge">{pr.author || 'ghost'} wants to merge into {pr.baseRef}</p>
    </div>
    <span className="link-preview-state">{state}</span>
  </div>;
}

function LinkPullRequestDialog({chatId, onClose}: {chatId: string; onClose: () => void}): React.ReactElement {
  const inputRef = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const validationId = useId();
  const folderIds = useChatFolderIds(chatId);
  const [reference, setReference] = useState('');
  const [dirty, setDirty] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [projects, setProjects] = useState<{host: string; repo: string}[] | null>(null);
  useEffect(() => { let live = true; void projectForFolders(folderIds).then(found => { if (live) setProjects(found); }); return () => { live = false; }; }, [folderIds.join('\n')]);

  const resolved = projects === null ? null : resolveLinkPullRequestInput({
    reference,
    project: projects[0] ?? null,
    hasProject: target => projects.some(project => project.host === target.host && project.repo.toLowerCase() === target.repo.toLowerCase()),
  });

  const submit = async () => {
    if (submitting.current) return;
    setDirty(true);
    if (resolved === null || 'error' in resolved) return;
    submitting.current = true;
    setSubmitError(null);
    setPending(true);
    try {
      await linkChat(chatId, {kind: 'pr', host: resolved.link.host, repo: resolved.link.repo, number: resolved.link.number}, 'user');
      submitting.current = false;
      onClose();
    } catch (cause) {
      submitting.current = false;
      setPending(false);
      setSubmitError(cleanIpcError(cause) || 'Could not link the pull request.');
    }
  };

  const validation = !dirty ? null
    : reference.trim().length === 0 ? 'Paste a pull request URL or enter 123 / #123.'
    : projects === null ? null
    : resolved === null ? 'Use a pull request URL, 123, or #123.'
    : 'error' in resolved ? resolved.error : null;

  return <Dialog.Root open onOpenChange={next => { if (!next && !pending) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="link-dialog-backdrop"/>
      <Dialog.Popup className="link-dialog" initialFocus={inputRef} data-testid="link-pull-request-dialog">
        <header className="link-dialog-header">
          <Dialog.Title className="link-dialog-title">Link pull request</Dialog.Title>
          <Dialog.Description className="link-dialog-description">Paste a pull request URL or enter 123 / #123.</Dialog.Description>
          <Dialog.Close className="icon-button link-dialog-close" aria-label="Close" disabled={pending}><X size={14}/></Dialog.Close>
        </header>
        <div className="link-dialog-panel">
          <div>
            <label className="link-input" data-invalid={validation !== null || undefined}>
              <Link2 size={14} aria-hidden="true"/>
              <input ref={inputRef} type="text" aria-label="Pull request URL or number" aria-invalid={validation !== null || undefined} aria-describedby={validation !== null ? validationId : undefined}
                placeholder="Pull request URL or #42" value={reference} readOnly={pending} spellCheck={false} autoComplete="off"
                onChange={event => { setDirty(true); setReference(event.target.value); setSubmitError(null); }}
                onKeyDown={event => {
                  if (event.key !== 'Enter' || event.repeat || event.nativeEvent.isComposing || event.keyCode === 229) return;
                  event.preventDefault();
                  void submit();
                }}/>
            </label>
            <p id={validationId} aria-live="polite" aria-atomic="true" className={validation === null ? 'sr-only' : 'link-dialog-error'}>{validation}</p>
          </div>
          {resolved !== null && 'link' in resolved && <LinkPullRequestPreview link={resolved.link} folderIds={folderIds}/>}
          {validation === null && submitError && <p role="alert" className="link-dialog-error">{submitError}</p>}
        </div>
        <footer className="link-dialog-footer">
          <button type="button" className="links-button" onClick={onClose} disabled={pending}>Cancel</button>
          <button type="button" className="links-button is-primary" onClick={() => void submit()} disabled={pending || resolved === null || 'error' in resolved}>{pending ? 'Linking...' : 'Link'}</button>
        </footer>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
