/**
 * #1331 Pull requests screen: how a row's parts look (label chips, state and conflict glyphs, avatars, the status word).
 * Ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md); the tones are Muster's Git tokens, not the
 * upstream palette.
 */
import React, {useState, type CSSProperties, type ReactNode} from 'react';
import {CircleCheck, CircleDashed, CircleX, Eye, GitPullRequestDraft, TriangleAlert, UserCheck, UserRound, UserRoundX, type LucideIcon} from 'lucide-react';
import type {PullRequestActor, PullRequestLabel, PullRequestRow} from '../../../shared/domains/github-protocol';
import {PrStateIcon} from '../GitStatus';
import {pullRequestLabelColor, type PullRequestStatusKind, type PullRequestStatusWord} from './pullRequestList.logic';

export function PullRequestLabelChip({label, className = '', children}: {label: Pick<PullRequestLabel, 'name' | 'color' | 'description'>; className?: string; children?: ReactNode}) {
  const color = pullRequestLabelColor(label.color);
  return <span className={`pulls-label ${className}`.trim()} data-colored={color ? 'true' : undefined} title={label.description ?? undefined}
    {...(color ? {style: {'--label': color} as CSSProperties} : {})}>
    <span className="pulls-label-name" dir="auto">{label.name}</span>
    {label.description ? <span className="visually-hidden">: {label.description}</span> : null}
    {children}
  </span>;
}

/** The state glyph with a conflict mark over its corner for an open pull request that conflicts with its base. */
export function PullRequestRowGlyph({entry}: {entry: Pick<PullRequestRow, 'state' | 'isDraft' | 'mergeability' | 'baseBranch'>}) {
  const conflict = entry.state === 'open' && entry.mergeability === 'conflicting';
  const label = entry.baseBranch ? `Conflicts with ${entry.baseBranch}` : 'Has conflicts';
  return <span className="pulls-row-glyph">
    <PrStateIcon state={entry.state} draft={entry.isDraft} size={16}/>
    {conflict && <span className="pulls-row-conflict" title={label}><TriangleAlert size={11} strokeWidth={2.5} role="img" aria-label={label}/></span>}
  </span>;
}

export function PullRequestActorAvatar({actor, className = ''}: {actor: PullRequestActor | null; className?: string}) {
  const login = actor?.login ?? 'ghost';
  const avatarUrl = actor?.avatarUrl ?? null;
  const [failed, setFailed] = useState<string | null>(null);
  return avatarUrl === null || failed === avatarUrl
    ? <span aria-hidden="true" className={`pulls-avatar is-initial ${className}`.trim()}>{[...login][0]?.toUpperCase()}</span>
    : <img aria-hidden="true" alt="" src={avatarUrl} loading="lazy" className={`pulls-avatar ${className}`.trim()} onError={() => setFailed(avatarUrl)}/>;
}

const STATUS_ICON: Record<PullRequestStatusKind, {Icon: LucideIcon; tone: string}> = {
  'checks-failing': {Icon: CircleX, tone: 'is-failure'},
  conflict: {Icon: TriangleAlert, tone: 'is-danger'},
  'changes-requested': {Icon: UserRoundX, tone: 'is-changes'},
  draft: {Icon: GitPullRequestDraft, tone: 'is-draft'},
  'your-review': {Icon: Eye, tone: 'is-plain'},
  'checks-running': {Icon: CircleDashed, tone: 'is-pending'},
  'review-required': {Icon: UserRound, tone: 'is-faint'},
  ready: {Icon: CircleCheck, tone: 'is-success'},
  approved: {Icon: UserCheck, tone: 'is-success'},
  'checks-passing': {Icon: CircleCheck, tone: 'is-success'},
};

export function PullRequestRowStatusWord({status}: {status: PullRequestStatusWord}) {
  const {Icon, tone} = STATUS_ICON[status.kind];
  return <span className={`pulls-status ${tone}`} data-status={status.kind} title={status.label}>
    <Icon size={12} aria-hidden="true"/><span className="pulls-status-label">{status.label}</span>
  </span>;
}
