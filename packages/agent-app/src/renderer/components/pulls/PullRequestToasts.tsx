/**
 * Portions derived from T3 Code (the failure toasts of apps/web/src/components/pullRequest/usePullRequestActions.ts at
 * 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331: write failures anchored to the top right of the pull request panel: a title per action, the host's reason,
 * a copy button and "Show more" for a long reason. Nothing the reader typed is cleared by a failure.
 */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Check, Copy, X} from 'lucide-react';
import {invoke} from '../../bridge';

export interface PullRequestToast {id: number; title: string; detail: string}

export function usePullRequestToasts(): {toasts: PullRequestToast[]; fail: (title: string, detail: string) => void; dismiss: (id: number) => void} {
  const [toasts, setToasts] = useState<PullRequestToast[]>([]);
  const seq = useRef(0);
  const fail = useCallback((title: string, detail: string) => {
    const id = ++seq.current;
    // One toast per title: a retry that fails again replaces the last one.
    setToasts(previous => [...previous.filter(toast => toast.title !== title), {id, title, detail}].slice(-3));
  }, []);
  const dismiss = useCallback((id: number) => setToasts(previous => previous.filter(toast => toast.id !== id)), []);
  return {toasts, fail, dismiss};
}

const LONG = 140;
function Toast({toast, onDismiss}: {toast: PullRequestToast; onDismiss: () => void}): React.ReactElement {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const long = toast.detail.length > LONG;
  const copy = () => {
    void invoke('clipboard.write', {text: `${toast.title}\n${toast.detail}`}).then(() => {
      setCopied(true); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 1600);
    }, () => undefined);
  };
  return <div className="prd-toast" role="alert" data-testid="pr-toast">
    <div className="prd-toast-head">
      <strong className="prd-toast-title">{toast.title}</strong>
      <button type="button" className="prd-icon-button is-small" aria-label={copied ? 'Copied' : 'Copy error'} onClick={copy}>{copied ? <Check size={13} aria-hidden="true"/> : <Copy size={13} aria-hidden="true"/>}</button>
      <button type="button" className="prd-icon-button is-small" aria-label="Dismiss" onClick={onDismiss}><X size={13} aria-hidden="true"/></button>
    </div>
    <p className={`prd-toast-detail${long && !expanded ? ' is-clamped' : ''}`}>{toast.detail}</p>
    {long && <button type="button" className="prd-link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Show more'}</button>}
  </div>;
}

export function PullRequestToasts({toasts, onDismiss}: {toasts: PullRequestToast[]; onDismiss: (id: number) => void}): React.ReactElement | null {
  if (!toasts.length) return null;
  return <div className="prd-toasts" aria-live="assertive">{toasts.map(toast => <Toast key={toast.id} toast={toast} onDismiss={() => onDismiss(toast.id)}/>)}</div>;
}
