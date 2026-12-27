import React, { useRef, useState } from 'react';
import type { RunControlResult } from '../../shared/domains/projects-protocol';
import type { WorkspaceTask } from '../../shared/domains/paperclip-protocol';
import { invoke } from '../bridge';

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

/**
 * Cancel or restart this one ticket on a shared server. Offered only to the project's owner and administrators (`hostedControl.canControl`);
 * the server checks the same thing again. Cancelling asks once first, because a worker running the ticket is stopped from its next call on.
 */
export function HostedTicketControl({ task, onChanged }: { task: WorkspaceTask; onChanged: () => void }): React.ReactElement | null {
  const [busy, setBusy] = useState(false), [confirm, setConfirm] = useState(false), [said, setSaid] = useState(''), [error, setError] = useState(''), pending = useRef<Partial<Record<string, string>>>({});
  const cancelled = task.status === 'cancelled', open = !cancelled && task.status !== 'in_review' && task.status !== 'done';
  if (!task.projectId || (!open && !cancelled)) return null;
  const act = async (command: 'cancel' | 'restart') => {
    setBusy(true); setError(''); setConfirm(false);
    const requestId = pending.current[command] ??= newId();
    try {
      const r: RunControlResult = await invoke(`project.tasks.${command}` as const, { projectId: task.projectId!, taskId: task.id, requestId });
      delete pending.current[command];
      setSaid(command === 'cancel'
        ? r.changed ? `Cancelled.${r.inFlight ? ' A worker was running it; anything it sends now is refused.' : ''}` : 'Already cancelled.'
        : r.changed ? 'Restarted: back on the board for a worker.' : 'Already back on the board.');
      onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return <div className="hw-controls ws-ticket-control" role="group" aria-label="Ticket controls">
    {cancelled ? <button type="button" className="settings-button secondary" disabled={busy} onClick={() => void act('restart')}>Restart ticket</button>
      : confirm ? <>
        <button type="button" className="settings-button danger" disabled={busy} onClick={() => void act('cancel')}>Cancel this ticket</button>
        <button type="button" className="settings-button secondary" disabled={busy} onClick={() => setConfirm(false)}>Keep it</button></>
      : <button type="button" className="settings-button secondary" disabled={busy} onClick={() => setConfirm(true)}>Cancel ticket…</button>}
    {said && <span className="ws-faint hw-said" role="status">{said}</span>}
    {error && <span className="field-error" role="alert">{error}</span>}
  </div>;
}
