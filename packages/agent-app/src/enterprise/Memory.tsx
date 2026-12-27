import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Plus } from 'lucide-react';
import type { Result } from '../main/enterprise/session';

type Lesson = Result['rows'][number];
type Action = 'Suggest' | 'Correct' | 'Approve' | 'Reject' | 'Withdraw';
type Selection = { action: Action; lesson?: Lesson };
type Props = {
  user: string;
  reviewer: boolean;
  rows: Lesson[];
  busy: boolean;
  submit: (op: 'review' | 'propose', args: Record<string, string>) => void;
};

export function Memory({ user, reviewer, rows, busy, submit }: Props) {
  const [selection, setSelection] = useState<Selection>();
  const lesson = selection?.lesson;
  const current = rows.find((row) => row.id === lesson?.id);
  const stale =
    !!lesson &&
    (!current ||
      current.base !== lesson.base ||
      current.status !== lesson.status ||
      (selection?.action !== 'Correct' && !reviewer));
  return (
    <section className="memory" aria-label="Workspace memory">
      <div className="memory-heading">
        <p>Only memories approved by a separate reviewer can be used by the agent.</p>
        <button className="primary" onClick={() => setSelection({ action: 'Suggest' })} disabled={busy}>
          <Plus />
          Suggest a memory
        </button>
      </div>
      {!rows.length && (
        <div className="empty">
          <i>
            <BookOpen />
          </i>
          <h2>No suggestions yet</h2>
          <p>Share a useful fact or a way your team works. Leave private details out.</p>
        </div>
      )}
      {rows.map((row) => {
        const own = row.owner.toLowerCase() === user.toLowerCase();
        const actions: Action[] = [];
        if (own && row.status === 'Rejected') actions.push('Correct');
        if (reviewer && !own) {
          if (row.status === 'Pending') actions.push('Approve', 'Reject');
          if (row.status === 'Approved') actions.push('Withdraw');
        }
        return (
          <section className="lesson" key={row.id}>
            <small>
              <strong data-status={row.status}>{row.status}</strong> · {own ? 'You' : row.owner}
            </small>
            {row.title && row.title !== row.body && <h3>{row.title}</h3>}
            <div className="body">{row.body}</div>
            <p>{row.reason}</p>
            {row.previous && (
              <details>
                <summary>Previous wording</summary>
                <div className="body">{row.previous}</div>
              </details>
            )}
            {row.status === 'Approved' && row.publication === 'Pending' && (
              <small>Waiting to become available to the agent.</small>
            )}
            {row.status === 'Approved' && row.publication === 'Failed' && (
              <small>Unavailable to the agent. Contact your administrator.</small>
            )}
            {actions.length > 0 && (
              <div className="actions">
                {actions.map((action) => (
                  <button key={action} disabled={busy} onClick={() => setSelection({ action, lesson: row })}>
                    {action}
                  </button>
                ))}
              </div>
            )}
          </section>
        );
      })}
      {selection && (
        <MemoryDialog
          {...selection}
          stale={stale}
          busy={busy}
          submit={submit}
          close={() => setSelection(undefined)}
        />
      )}
    </section>
  );
}

function MemoryDialog({
  action,
  lesson,
  stale,
  busy,
  submit,
  close,
}: Selection & Pick<Props, 'busy' | 'submit'> & { stale: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [body, setBody] = useState(lesson?.body ?? '');
  const [reason, setReason] = useState(lesson?.reason ?? '');
  const editing = action === 'Suggest' || action === 'Correct';
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="dialog-title" onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || stale) return;
          const target: Record<string, string> = lesson ? { lesson: lesson.id, base: lesson.base } : {};
          if (editing) submit('propose', { ...target, body: body.trim(), reason: reason.trim() });
          else submit('review', { ...target, decision: action });
          dialog.current?.close();
        }}
      >
        <h2 id="dialog-title">
          {editing
            ? action === 'Suggest'
              ? 'Suggest a memory'
              : 'Correct your suggestion'
            : action + ' this memory?'}
        </h2>
        {stale ? (
          <p role="alert">
            This suggestion or your access has changed. Close this window to see the latest version.
          </p>
        ) : editing ? (
          <>
            <p>Share only what your workspace can see. Your chat history stays private.</p>
            <label htmlFor="body">What should the agent remember?</label>
            <textarea
              id="body"
              required
              maxLength={4000}
              rows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <label htmlFor="reason">Why is this useful?</label>
            <textarea
              id="reason"
              required
              maxLength={1000}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </>
        ) : (
          <>
            <div className="body">{lesson?.body}</div>
            <p>
              {action === 'Approve'
                ? 'The agent can use this information in this workspace.'
                : action === 'Reject'
                  ? 'The author can correct the suggestion and submit it again.'
                  : 'The agent will stop using this information.'}
            </p>
          </>
        )}
        <div className="actions">
          <button type="button" onClick={() => dialog.current?.close()}>
            {stale ? 'Close' : 'Cancel'}
          </button>
          {!stale && (
            <button className="primary" disabled={busy || (editing && (!body.trim() || !reason.trim()))}>
              {editing ? 'Submit for review' : action}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
