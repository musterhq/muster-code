import React from 'react';
import { Circle, CircleCheck, CircleDashed, CircleDot, CircleEllipsis, CircleSlash, CircleX } from 'lucide-react';
import { STATUS_LABEL, type WorkspaceStatus } from '../../shared/domains/paperclip-protocol';

const STATUS_ICON: Record<WorkspaceStatus, typeof Circle> = { backlog: CircleDashed, todo: Circle, in_progress: CircleDot, in_review: CircleEllipsis, blocked: CircleSlash, done: CircleCheck, cancelled: CircleX };
export function TaskStatusIcon({ status, size = 14 }: { status: WorkspaceStatus; size?: number }): React.ReactElement {
  const Icon = STATUS_ICON[status];
  return <Icon size={size} className="ws-status-icon" data-status={status} aria-label={STATUS_LABEL[status]} role="img"/>;
}

/** Two-letter monogram ("CT", "EL"), neutral like the app's other avatars. */
export function Monogram({ name, kind = 'agent' }: { name: string; kind?: 'agent' | 'user' | 'system' }): React.ReactElement {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? '?').slice(0, 2);
  return <span className="ws-monogram" data-kind={kind} aria-hidden="true">{letters.toUpperCase()}</span>;
}
