/**
 * #1331 Issues screen: how an issue's state and tracker look. Open and completed borrow the ink the pull request states use
 * for open and merged, so green and violet mean the same thing on both screens; closed any other way wears a draft's grey,
 * because work that stopped must not look like work that finished. The tones are Muster's Git tokens.
 *
 * Portions derived from T3 Code (apps/web/src/components/issue/issuePresentation.tsx at 62a7f1bc), Copyright (c) 2026
 * T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import React from 'react';
import {CircleCheck, CircleDot, CircleSlash, GitBranch, type LucideIcon} from 'lucide-react';
import type {IssueState, IssueTracker} from '../../../shared/domains/github-protocol';

export type IssueTone = 'open' | 'completed' | 'stopped';
export function issueStatePresentation(state: IssueState): {label: string; tone: IssueTone; Icon: LucideIcon} {
  if (state.category === 'open') return {label: state.name, tone: 'open', Icon: CircleDot};
  if (state.closeReason !== undefined && state.closeReason !== 'completed') return {label: state.name, tone: 'stopped', Icon: CircleSlash};
  return {label: state.name, tone: 'completed', Icon: CircleCheck};
}

export function IssueStateGlyph({state, size = 16}: {state: IssueState; size?: number}) {
  const presentation = issueStatePresentation(state);
  return <span className="issues-glyph" title={presentation.label}>
    <presentation.Icon size={size} role="img" aria-label={presentation.label} className={`issue-state is-${presentation.tone}`}/>
  </span>;
}

/** GitHub's mark (the Simple Icons path, CC0); other hosts wear a branch. */
export function IssueTrackerIcon({tracker, size = 14}: {tracker: IssueTracker['tracker']; size?: number}) {
  if (tracker !== 'github') return <GitBranch size={size} aria-hidden="true"/>;
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" className="issues-tracker-mark">
    <path d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 0-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-6 0-1.2.5-2.3 1.3-3.1-.2-.4-.6-1.6 0-3.2 0 0 1-.3 3.4 1.2a11.5 11.5 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.6 1.6.2 2.8 0 3.2.9.8 1.3 1.9 1.3 3.2 0 4.6-2.8 5.6-5.5 5.9.5.4.9 1 .9 2.2v3.3c0 .3.1.7.8.6A12 12 0 0 0 12 .3"/>
  </svg>;
}

/** GitHub's reaction names as the emoji they show. */
export const REACTION_EMOJI: Record<string, string> = {
  THUMBS_UP: '👍', THUMBS_DOWN: '👎', LAUGH: '😄', HOORAY: '🎉', CONFUSED: '😕', HEART: '❤️', ROCKET: '🚀', EYES: '👀',
};
