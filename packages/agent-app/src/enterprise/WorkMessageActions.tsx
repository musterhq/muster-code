import React, {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {Check, Copy, Pencil, TriangleAlert} from 'lucide-react';
import {redactSecrets} from '../runtime/checkout/sanitize';
import './WorkMessageActions.css';

type Props = {
  text: string;
  busy: boolean;
  hasDraft: boolean;
  onEdit: (draft: string) => void;
};

function sensitiveText(text: string) {
  return redactSecrets(text) !== text ||
    /\b(?:authorization\s*:\s*\S+|bearer\s+\S+)|[?&](?:code|state|signature|token|access_token)=/i.test(text);
}

// A different message at the same position must discard its predecessor's editor.
export function WorkMessageActions(props: Props) {
  if (!props.text.trim() || sensitiveText(props.text)) return null;
  return <MessageControls key={props.text} {...props}/>;
}

function MessageControls({text, busy, hasDraft, onEdit}: Props) {
  const [draft, setDraft] = useState<string>();
  const [status, setStatus] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');
  const field = useRef<HTMLTextAreaElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const restoreEdit = useRef(false);
  const hint = useId();
  const editing = draft !== undefined;
  useEffect(() => {
    if (status !== 'copied' && status !== 'error') return;
    const timer = setTimeout(() => setStatus('idle'), 2000);
    return () => clearTimeout(timer);
  }, [status]);
  useLayoutEffect(() => {
    if (!editing && restoreEdit.current) {
      restoreEdit.current = false;
      edit.current?.focus();
    }
    const el = field.current;
    if (editing && el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [editing]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight + 2, 260) + 'px';
  }, [draft]);
  async function copy() {
    setStatus('copying');
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('error');
    }
  }
  function cancel() {
    restoreEdit.current = true;
    setDraft(undefined);
  }
  const blocked = hasDraft ? 'Finish your current draft or remove its attachments first.'
    : busy ? 'Wait for this conversation to finish updating.' : '';
  if (draft !== undefined) {
    const sensitive = sensitiveText(draft);
    const disabled = !!blocked || sensitive || !draft.trim() || draft.length > 4000;
    function prepare() {
      if (disabled || draft === undefined) return;
      setDraft(undefined);
      onEdit(draft);
    }
    return (
      <form className="work-message-editor" aria-label="Edit message"
        onSubmit={event => {event.preventDefault(); prepare();}}>
        <textarea aria-label="Edited message" aria-describedby={hint} maxLength={4000}
          rows={1} ref={field} value={draft} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') {event.preventDefault(); cancel();}
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {event.preventDefault(); prepare();}
          }}/>
        <p id={hint}>{blocked || (sensitive ? 'Remove credentials before continuing.'
          : draft.length > 4000 ? 'Shorten this message to 4,000 characters.'
          : 'The original stays in chat. Review your follow-up in the composer before sending.')}</p>
        <footer>
          <button type="button" onClick={cancel}>Cancel</button>
          <button type="submit" className="primary" aria-label="Use as follow-up" disabled={disabled}>Use as follow-up</button>
        </footer>
      </form>
    );
  }
  const feedback = status === 'copied' ? 'Copied' : status === 'error' ? 'Couldn’t copy. Try again.' : '';
  return (
    <span className="work-message-actions" role="group" aria-label="Message actions" data-feedback={!!feedback}>
      <button type="button" aria-label={status === 'copied' ? 'Copy message — copied' : 'Copy message'}
        title={feedback || 'Copy message'} disabled={status === 'copying'} onClick={() => void copy()}>
        {status === 'copied' ? <Check/> : status === 'error' ? <TriangleAlert/> : <Copy/>}
      </button>
      <button ref={edit} type="button" aria-label="Edit message" title={blocked || 'Edit message'}
        aria-disabled={!!blocked} onClick={() => {if (!blocked) setDraft(text);}}>
        <Pencil/>
      </button>
      <span role="status">{feedback}</span>
    </span>
  );
}
