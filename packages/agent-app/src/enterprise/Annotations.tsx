import React, { useEffect, useRef, useState } from 'react';
import { LockKeyhole, Trash2, X } from 'lucide-react';
import type { Result } from '../main/enterprise/session';

type Props = {
  workspace: string;
  id: string;
  format: 'pdf' | 'xlsx' | 'docx' | 'pptx';
  page: number;
  count: number;
  columns: string[];
  anchor: string;
  choose: (anchor: string) => void;
  close: () => void;
};
const labels = { pdf: 'PDF', xlsx: 'Excel', docx: 'Word', pptx: 'PowerPoint' };

export function Annotations({ workspace, id, format, page, count, columns, anchor, choose, close }: Props) {
  const [notes, setNotes] = useState<Result['rows']>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  const epoch = useRef(0);
  const editor = useRef<HTMLTextAreaElement>(null);
  const rowNumber = anchor.match(/\d+$/)?.[0];
  const row = anchor.startsWith('Cell ') ? 'Row ' + rowNumber : anchor;
  async function run(op: 'annotations' | 'annotate' | 'deleteAnnotation', args: Record<string, string> = {}) {
    const current = ++epoch.current;
    setBusy(true);
    setError(false);
    try {
      const result = (await window.entry.run(op, { workspace, document: id, ...args })) as Result;
      if (epoch.current !== current) return;
      setNotes(result.rows);
      if (op === 'annotate') {
        setText('');
        editor.current?.focus();
      }
      setDeleting(undefined);
    } catch {
      if (epoch.current !== current) return;
      setNotes([]);
      setError(true);
    } finally {
      if (epoch.current === current) setBusy(false);
    }
  }
  // The parent keys this panel by document revision and unmounts it on loss of access.
  useEffect(() => {
    void run('annotations');
    return () => {
      epoch.current++;
    };
  }, []);
  return (
    <section
      className="annotations"
      aria-label="Private annotations"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div className="annotation-heading">
        <LockKeyhole />
        <strong>Private annotations</strong>
        <small>This version only</small>
        <button aria-label="Close annotations" title="Close annotations" onClick={close}>
          <X />
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && !error && text.trim()) void run('annotate', { body: text.trim(), format, anchor });
        }}
      >
        <textarea
          ref={editor}
          rows={2}
          maxLength={1000}
          autoFocus
          readOnly={busy}
          aria-label="Private annotation"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write a note only you can see"
        />
        <div className="annotation-controls">
          <select aria-label="Attach to" value={row} onChange={(e) => choose(e.target.value)}>
            <option value="Document">Document</option>
            {format === 'pdf' || format === 'pptx'
              ? page > 0 && <option>{(format === 'pptx' ? 'Slide ' : 'Page ') + page}</option>
              : Array.from({ length: count }, (_, i) => (
                  <option key={i}>{'Row ' + (i + (format === 'xlsx' ? 5 : 1))}</option>
                ))}
          </select>
          {format === 'xlsx' && rowNumber && (
            <select aria-label="Column" value={anchor} onChange={(e) => choose(e.target.value)}>
              <option value={row}>All cells</option>
              {columns.map((label, i) => {
                const cell = 'Cell ' + String.fromCharCode(65 + i) + rowNumber;
                return (
                  <option key={i} value={cell}>
                    {cell} · {label}
                  </option>
                );
              })}
            </select>
          )}
          <button className="primary" aria-label="Save annotation" disabled={!text.trim() || busy || error}>
            Save
          </button>
        </div>
      </form>
      {error && (
        <div role="alert">
          Couldn’t verify your notes.<button onClick={() => void run('annotations')}>Retry</button>
        </div>
      )}
      <div aria-live="polite" aria-busy={busy}>
        {notes.map((note) => (
          <div className="annotation" key={note.id}>
            <div>
              <small>
                {labels[note.format as keyof typeof labels]} · {note.anchor} · {note.creation.slice(0, 16)}
              </small>
              <div>{note.body}</div>
            </div>
            {deleting === note.id ? (
              <div className="delete-note">
                <button disabled={busy} onClick={() => void run('deleteAnnotation', { note: note.id })}>
                  Delete
                </button>
                <button disabled={busy} onClick={() => setDeleting(undefined)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="Delete annotation"
                title="Delete annotation"
                disabled={busy}
                onClick={() => setDeleting(note.id)}
              >
                <Trash2 />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
