/**
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/PullRequestDetailCrumbs.tsx, PullRequestTitleEditor.tsx,
 * PullRequestDetailLayout.tsx, PullRequestBaseBranch.tsx and PullRequestCopyableCode.tsx at 62a7f1bc),
 * Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331: the pull request header: `owner/repo #N ↗` (swapped for `#N title` once the title scrolls away), the title
 * with inline rename (Enter saves, Esc cancels, IME-safe), author and update time, the checkout command, `base ← head`
 * with a warning on the base when the branch is behind, and the size of the change.
 */
import React, {useEffect, useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {Popover} from '@base-ui/react/popover';
import {ArrowLeft, Check, Copy, ExternalLink, FileDiff, GitMerge, Pencil, TriangleAlert} from 'lucide-react';
import type {GitHubPullRequest, GitHubUpdateMethod} from '../../../shared/domains/github-protocol';
import type {ForgeTerms} from '../../../shared/forge';
import {invoke} from '../../bridge';
import {openBrowserTab} from '../../store';
import {Tip} from '../Tooltip';
import {GitCounts} from '../GitStatus';
import {cleanIpcError} from '../resourceErrors';
import {when} from './PullRequestSections';

const plural = (count: number, one: string, other = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : other}`;

/** The avatar the host sent, else the author's initial. */
export function PullRequestAvatar({author, url, size = 16}: {author: string; url?: string | undefined; size?: number}): React.ReactElement {
  const [broken, setBroken] = useState(false);
  return url && !broken
    ? <img className="prd-avatar" src={url} alt="" width={size} height={size} onError={() => setBroken(true)} referrerPolicy="no-referrer"/>
    : <span className="prd-avatar is-initial" aria-hidden="true" style={{width: size, height: size}}>{author.slice(0, 1).toUpperCase()}</span>;
}

/** Click to copy a value (the checkout command, the branch name); the tooltip says it was copied. */
export function PullRequestCopyableCode({value, copyLabel, copiedLabel, className = ''}: {value: string; copyLabel: string; copiedLabel: string; className?: string}): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return <Tip label={copied ? copiedLabel : copyLabel}>
    <button type="button" className={`prd-copyable ${className}`} aria-label={copied ? copiedLabel : copyLabel}
      onClick={() => void invoke('clipboard.write', {text: value}).then(() => { setCopied(true); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 1600); }, () => undefined)}>
      <code dir="ltr">{value}</code>{copied ? <Check size={12} aria-hidden="true"/> : <Copy size={12} aria-hidden="true" className="prd-copyable-icon"/>}
    </button>
  </Tip>;
}

/** The base branch, with a warning when the pull request has fallen behind it; the update lives in its hover. */
export function PullRequestBaseBranch({baseBranch, behindBy, methods, pending, onUpdate}: {
  baseBranch: string; behindBy: number | null | undefined; methods: ReadonlyArray<GitHubUpdateMethod>; pending: boolean;
  onUpdate: (method: GitHubUpdateMethod) => void;
}): React.ReactElement {
  if (!behindBy) return <Tip label={baseBranch}><span className="prd-branch"><code dir="ltr">{baseBranch}</code></span></Tip>;
  const summary = `This branch is out-of-date with ${baseBranch} by ${plural(behindBy, 'commit')}.`;
  return <Popover.Root>
    <Popover.Trigger openOnHover delay={0} closeDelay={120} className="prd-branch is-behind" aria-label={summary} data-testid="pr-base-behind">
      <code dir="ltr">{baseBranch}</code><TriangleAlert size={13} aria-hidden="true"/>
    </Popover.Trigger>
    <Popover.Portal><Popover.Positioner side="bottom" align="start" sideOffset={6} className="ui-menu-positioner">
      <Popover.Popup className="prd-popover is-compact">
        <p className="prd-popover-text">{summary}</p>
        <p className="prd-popover-muted">Changes can be cleanly merged.</p>
        {methods.length > 0 && <span className="prd-popover-actions">
          {methods.map(method => <button key={method} type="button" className="prd-button is-outline is-small" disabled={pending} onClick={() => onUpdate(method)}>
            <GitMerge size={12} aria-hidden="true"/>{method === 'rebase' ? 'Update with rebase' : 'Update branch'}
          </button>)}
        </span>}
      </Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>;
}

/** The repository and number above the title, swapped for the number and title once the reader has scrolled the
 *  title away. Both rows stay mounted so the swap can cross-fade; the hidden one is inert. */
export function PullRequestDetailCrumbs({pr, repository, repositoryUrl, condensed, terms}: {
  pr: Pick<GitHubPullRequest, 'url' | 'number' | 'title' | 'state' | 'draft'>; repository: string; repositoryUrl: string | undefined; condensed: boolean; terms: ForgeTerms;
}): React.ReactElement {
  const tone = pr.state === 'open' && pr.draft ? 'draft' : pr.state;
  const numberLink = (focusable: boolean) => <Tip label={`Open on ${terms.label}`}>
    <button type="button" className={`prd-number pr-state is-${tone}`} {...(focusable ? {} : {tabIndex: -1})}
      onClick={() => openBrowserTab(pr.url)} aria-label={`Open ${terms.noun} ${terms.sigil}${pr.number} on ${terms.label}`}>
      {terms.sigil}{pr.number}<ExternalLink size={10} aria-hidden="true"/>
    </button>
  </Tip>;
  return <div className="prd-crumbs">
    <div className="prd-crumbs-row" data-shown={!condensed} aria-hidden={condensed} inert={condensed}>
      {repositoryUrl
        ? <Tip label={`Open ${repository} repository`}><button type="button" className="prd-repo" onClick={() => openBrowserTab(repositoryUrl)}>{repository}</button></Tip>
        : <span className="prd-repo">{repository}</span>}
      {numberLink(true)}
    </div>
    <div className="prd-crumbs-row" data-shown={condensed} aria-hidden={!condensed} inert={!condensed}>
      {numberLink(condensed)}
      <span className="prd-crumbs-title" dir="auto" title={pr.title}>{pr.title}</span>
    </div>
  </div>;
}

/** The title, which the reader can rename in place when the host allows it. The new title shows while the host takes
 *  it; a refusal reopens the editor with the typed title and raises a toast. */
export function PullRequestTitleEditor({folderId, pr, canEdit, terms, onSaved, onFailure}: {
  folderId: string; pr: Pick<GitHubPullRequest, 'number' | 'title'>; canEdit: boolean; terms: ForgeTerms;
  onSaved: (next: GitHubPullRequest) => void; onFailure: (title: string, detail: string) => void;
}): React.ReactElement {
  const key = `${folderId}:${pr.number}`;
  const [scope, setScope] = useState<{key: string; text: string} | null>(null);
  const draft = scope?.key === key ? scope.text : null;
  const [saving, setSaving] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const close = () => { flushSync(() => setScope(null)); editButton.current?.focus({preventScroll: true}); };
  const save = async (next: string) => {
    const title = next.trim();
    if (!canEdit || saving !== null) return;
    if (!title || title === pr.title) { close(); return; }
    setSaving(title);
    close();
    try { onSaved(await invoke('github.pr.update', {folderId, number: pr.number, title})); }
    catch (cause) {
      setScope({key, text: title});
      onFailure('The title could not be saved', cleanIpcError(cause) || 'The host refused the new title.');
    } finally { setSaving(null); }
  };
  if (draft === null) {
    const shown = saving ?? pr.title;
    return <div className="prd-title-row">
      <Tip label={shown}><h1 className="prd-title pr-title" dir="auto">{shown || `${terms.Noun} ${terms.sigil}${pr.number}`}</h1></Tip>
      {canEdit && <span className="prd-edit"><button ref={editButton} type="button" className="prd-icon-button is-small" aria-label="Edit title" onClick={() => setScope({key, text: pr.title})}><Pencil size={12} aria-hidden="true"/></button></span>}
    </div>;
  }
  return <div className="prd-title-edit" onKeyDown={event => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault(); event.stopPropagation(); close();
  }}>
    <input autoFocus value={draft} dir="auto" aria-label={`${terms.Noun} title`} disabled={saving !== null} maxLength={256}
      onChange={event => setScope({key, text: event.target.value})}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter') { event.preventDefault(); void save(draft); }
      }}/>
    <div className="prd-title-edit-actions">
      <button type="button" className="prd-button is-ghost is-small" disabled={saving !== null} onClick={close}>Cancel</button>
      <button type="button" className="prd-button is-outline is-small" disabled={!canEdit || saving !== null || !draft.trim()} onClick={() => void save(draft)}>{saving !== null ? 'Saving…' : 'Save'}</button>
    </div>
  </div>;
}

/** Title, then author · updated · checkout command, then base ← head · files · +/−. */
export function PullRequestDetailHeaderBody({pr, title, checkoutCommand, base, terms}: {
  pr: GitHubPullRequest; title: React.ReactNode; checkoutCommand: string | null; base: React.ReactNode; terms: ForgeTerms;
}): React.ReactElement {
  return <div className="prd-header-body">
    {title}
    <div className="prd-meta">
      <span className="prd-meta-line">
        <PullRequestAvatar author={pr.author} url={pr.avatarUrl}/>
        <strong className="prd-author">{pr.author}</strong>
        <span aria-hidden="true">·</span>
        <span>updated {when(pr.updatedAt || pr.createdAt)}</span>
      </span>
      {checkoutCommand && <PullRequestCopyableCode value={checkoutCommand} copyLabel="Copy checkout command" copiedLabel="Checkout command copied" className="prd-checkout-command"/>}
    </div>
    <div className="prd-meta prd-branches">
      <span className="prd-branch-pair">
        {base}
        <ArrowLeft size={13} aria-label="receives changes from" className="prd-dim"/>
        <PullRequestCopyableCode value={pr.headRef} copyLabel={`Copy ${terms.noun} branch`} copiedLabel="Branch name copied" className="prd-branch-head"/>
      </span>
      <span className="prd-size">
        <span className="prd-files" aria-label={plural(pr.changedFiles, 'changed file')}><FileDiff size={13} aria-hidden="true"/>{plural(pr.changedFiles, 'file')}</span>
        <GitCounts adds={pr.additions} dels={pr.deletions}/>
      </span>
    </div>
  </div>;
}

/** The one-line header shown once the title has scrolled away: avatar time · base ← head · files · +/−. */
export function PullRequestCondensedLine({pr, base}: {pr: GitHubPullRequest; base: React.ReactNode}): React.ReactElement {
  return <div className="prd-condensed-line">
    <span className="prd-meta-line"><PullRequestAvatar author={pr.author} url={pr.avatarUrl} size={14}/><span>{when(pr.updatedAt || pr.createdAt)}</span></span>
    <span aria-hidden="true" className="prd-rule"/>
    <span className="prd-branch-pair is-small">{base}<ArrowLeft size={12} aria-label="receives changes from" className="prd-dim"/><code dir="ltr" className="prd-branch-head-text" title={pr.headRef}>{pr.headRef}</code></span>
    <span className="prd-size is-small"><span className="prd-files"><FileDiff size={12} aria-hidden="true"/>{pr.changedFiles.toLocaleString()}</span><GitCounts adds={pr.additions} dels={pr.deletions}/></span>
  </div>;
}
