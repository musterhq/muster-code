import React from 'react';
import {Lock} from 'lucide-react';
import type {Gate} from '../roleReasons';
import './role-reason.css';

/** One plain sentence under or beside a control that is off for this person's role: what is missing and who can help (roleReasons.ts). Nothing when the control is on. */
export function RoleReason({gate, id}: {gate: Gate; id?: string}): React.ReactElement | null {
  if (gate.allowed || !gate.reason) return null;
  return <span className="role-reason" role="note" id={id} data-testid="role-reason"><Lock size={11} aria-hidden="true"/>{gate.reason}</span>;
}

/** Props that turn a button off for a reason without removing it: it stays focusable (so the reason can be read), says why, and does nothing. */
export function gatedProps(gate: Gate, describedBy?: string): {'aria-disabled'?: true; title?: string; 'aria-describedby'?: string; 'data-gated'?: true} {
  return gate.allowed ? {} : {'aria-disabled': true, title: gate.reason ?? undefined, 'aria-describedby': describedBy, 'data-gated': true};
}
