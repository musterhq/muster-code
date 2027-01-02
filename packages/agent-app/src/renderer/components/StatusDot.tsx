import React from 'react';
import {CircleAlert,CirclePause,Clock,Hourglass,LoaderCircle,MessageCircle,Octagon,WifiOff,XCircle} from 'lucide-react';
import type { ChatStatus } from '../../shared/protocol';
import './status-dot.css';

const LABEL: Record<ChatStatus, string> = {
  idle: 'Idle',
  running: 'Working',
  stopping: 'Stopping',
  completed: 'Completed',
  failed: 'Failed',
  interrupted: 'Interrupted',
  waiting: 'Needs input',
  queued: 'Queued',
  reconnecting: 'Reconnecting',
  limited: 'Limited',
};

/** Settled chats share one quiet chat glyph (Codex); only live or exceptional states get colour or motion. */
const ICON: Record<ChatStatus,typeof MessageCircle> = {
  idle: MessageCircle,
  running: LoaderCircle,
  stopping: Octagon,
  completed: MessageCircle,
  failed: XCircle,
  interrupted: CircleAlert,
  // Static glyphs: nothing pulses while the run is paused on the user or the transport.
  waiting: CirclePause,
  queued: Clock,
  reconnecting: WifiOff,
  // #448: waiting for a usage limit to reset.
  limited: Hourglass,
};

/** An unseen result replaces the quiet chat glyph with a blue mark until the chat is opened; failures keep their icon.
 *  Round 2: the mark is a small blue disc with a check (finished, not yet read). The sidebar sizes it (sidebar-polish.css). */
export function StatusDot({ status, showLabel=false, unread=false }: { status: ChatStatus; showLabel?: boolean; unread?: boolean }): React.ReactElement {
  const Icon=ICON[status];
  const dot=unread&&Icon===MessageCircle;
  const label=unread?`Unread · ${LABEL[status]}`:LABEL[status];
  return (
    <span
      className={`status-dot status-${status}${unread?' is-unread':''}`}
      data-status={status}
      role="img"
      aria-label={label}
      title={label}
    >
      {dot?<span className="status-unread-dot" aria-hidden="true"><svg viewBox="0 0 10 10" width="8" height="8" className="status-unread-check"><path d="M2.4 5.2 4.2 7 7.6 3.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg></span>:<Icon size={13} strokeWidth={1.8} aria-hidden="true" />}
      {showLabel&&<span className="status-label">{LABEL[status]}</span>}
    </span>
  );
}
