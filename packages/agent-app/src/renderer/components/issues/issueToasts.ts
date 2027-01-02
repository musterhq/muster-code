/**
 * #1331 Issues screen: a write that failed, said as the action that failed and the host's reason ("The state could not be
 * changed. GitHub cannot change why…"), or "The tracker refused it." when the host gave none. Errors stay until dismissed.
 *
 * Portions derived from T3 Code (the failure toasts of apps/web/src/components/issue/IssueDetailPanel.tsx at 62a7f1bc),
 * Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import {notifyError} from '../../store';
import {cleanIpcError} from '../resourceErrors';

export function issueFailureText(title: string, cause: unknown): string {
  const reason = cleanIpcError(cause).trim() || 'The tracker refused it.';
  return `${title}. ${/[.!?]$/.test(reason) ? reason : `${reason}.`}`;
}
export function issueFailure(title: string, cause: unknown): void { notifyError(new Error(issueFailureText(title, cause))); }
