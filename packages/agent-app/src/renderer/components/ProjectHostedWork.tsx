import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { HostedCapacity, ProjectRoute, ProjectTaskView, RunControlResult, TaskOwner, TaskState } from '../../shared/domains/projects-protocol';
import { keyPrefixOf } from '../../shared/domains/project-team-protocol';
import { formatUsd } from '../../shared/model-catalog';
import { applyTemplate, linesToStages, previewTemplate, validateTemplate, type SavedStageTemplate, type TemplateScope } from '../../shared/stage-templates.ts';
import { comparePlans, MIN_HISTORY, parseSplitLines, stageSizes, teamCostModel } from '../../shared/plan-compare.ts';
import { runFailure } from '../../shared/run-result.ts';
import { invoke } from '../bridge';
import { StateChip } from './HubParts';
import { relativeTime, type ProjectWork } from './ProjectTasks';
import { formatDuration } from './turnStatusModel';

/**
 * A project whose tickets are stored on the server and run by workers: how far along it is, how many worker slots are in use, what it
 * has cost, what is happening and why each ticket waits. Every number is read from `project.work` (the same records the activity
 * lines and the tickets come from); a project without server-stored tickets has no `capacity` and none of this appears.
 */
export const isHosted = (work: ProjectWork | null): work is ProjectWork & { capacity: HostedCapacity } => Boolean(work?.capacity);
export const LABEL: Record<TaskState, string> = { backlog: 'Backlog', todo: 'To do', running: 'Running', 'needs-input': 'Needs input', blocked: 'Blocked', review: 'In review', implemented: 'Implemented', verified: 'Verified', failed: 'Failed', cancelled: 'Cancelled' };
export const TONE: Record<TaskState, 'ok' | 'warn' | 'faint' | 'danger' | 'accent'> = { backlog: 'faint', todo: 'faint', running: 'accent', 'needs-input': 'warn', blocked: 'warn', review: 'accent', implemented: 'accent', verified: 'ok', failed: 'danger', cancelled: 'faint' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Ticket keys follow the project's setting (OSS-3); a ticket without a number is named by its title. */
export function useTicketKeys(projectId: string, name: string): { key: (t: Pick<ProjectTaskView, 'seq'>) => string | null; budgetUsd: number | null } {
  const [prefix, setPrefix] = useState<string | null>(null), [budgetUsd, setBudget] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    invoke('project.team.settings', { projectId }).then(s => { if (live) { setPrefix(s.keyPrefix); setBudget(s.monthlyBudgetUsd); } }, () => undefined);
    return () => { live = false; };
  }, [projectId]);
  return { key: t => t.seq ? `${prefix ?? keyPrefixOf(name)}-${t.seq}` : null, budgetUsd };
}

/** A ticket in review whose run broke: there is nothing to approve, a person sends it back to try again. */
export const failedRun = (t: Pick<ProjectTaskView, 'state' | 'evidence'>): string | null => t.state === 'review' ? runFailure(t.evidence) : null;

/** The tickets a ticket still waits on, and the one reason it is not running yet. Nothing is shown for a ticket that is not waiting. */
export function whyWaiting(task: ProjectTaskView, tasks: ProjectTaskView[], capacity: HostedCapacity, keyOf: (t: ProjectTaskView) => string | null): string[] {
  const reasons: string[] = [];
  const open = task.dependencies.map(id => tasks.find(t => t.id === id)).filter((d): d is ProjectTaskView => Boolean(d) && d!.state !== 'verified');
  const label = (d: ProjectTaskView) => `${keyOf(d) ?? d.title}${keyOf(d) ? ` ${d.title}` : ''} (${LABEL[d.state].toLowerCase()})`;
  if (task.state === 'todo' || task.state === 'backlog' || task.state === 'blocked') for (const d of open) reasons.push(`Blocked on ${label(d)}`);
  const lost = capacity.lost.find(l => l.taskId === task.id);
  if (lost) reasons.push(`Worker lost, lease expired, completed work kept. ${lost.worker ?? 'The worker'} stopped reporting; it is retried automatically up to 3 attempts, then it needs a person`);
  const broke = failedRun(task);
  if (broke) reasons.push(`Did not finish: ${broke} Open the ticket and choose Try again.`);
  const mine = capacity.workers.some(w => w.serviceUserId === task.owner.id);
  if (task.state === 'todo' && !open.length && !lost && mine && task.ready !== false) {
    if (capacity.waitingFor === 'capacity') reasons.push(`Waiting for capacity: ${capacity.inUse} of ${capacity.limit} worker slots are in use`);
    else if (capacity.waitingFor === 'paused') reasons.push('Waiting: the project is paused');
    else if (capacity.waitingFor === 'budget') reasons.push('Waiting: the monthly budget is reached; a person can raise it in the Budget settings');
    else if (capacity.waitingFor === 'worker') reasons.push('Ready: the next free worker will claim it');
  }
  return reasons;
}

/** Dependency stages: stage 1 has no dependencies, every other ticket sits one stage after its latest dependency. */
export function stagesOf(tasks: ProjectTaskView[]): Map<string, number> {
  const by = new Map(tasks.map(t => [t.id, t])), memo = new Map<string, number>();
  const level = (t: ProjectTaskView, seen: Set<string>): number => {
    const hit = memo.get(t.id); if (hit) return hit;
    if (seen.has(t.id)) return 1;
    seen.add(t.id);
    const n = 1 + Math.max(0, ...t.dependencies.map(d => by.get(d)).filter((d): d is ProjectTaskView => Boolean(d)).map(d => level(d, seen)));
    memo.set(t.id, n); return n;
  };
  for (const t of tasks) level(t, new Set());
  return memo;
}

export interface StageGroup { key: string; n: number; name: string | null; request: string | null; items: ProjectTaskView[]; verified: number }
/** The board's stages. Tickets that came from one request are staged among themselves (dependency levels, named by the lead's step name); tickets that
 *  came from no request are staged among themselves too, so a request's "Plan" never swallows an unrelated ticket. */
export function groupsOf(tasks: ProjectTaskView[]): StageGroup[] {
  const scopes = new Map<string, ProjectTaskView[]>();
  for (const t of tasks) { const k = t.request?.id ?? ''; scopes.set(k, [...(scopes.get(k) ?? []), t]); }
  const ordered = [...scopes].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : 0));
  return ordered.flatMap(([scope, own]) => {
    const stages = stagesOf(own), title = scope ? own[0]!.request!.title : null;
    return [...new Set(stages.values())].sort((a, b) => a - b).map(n => {
      const items = own.filter(t => stages.get(t.id) === n).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
      const names = [...new Set(items.map(t => t.request?.stage).filter((x): x is string => Boolean(x)))];
      return { key: `${scope}:${n}`, n, name: names.length ? names.join(' · ') : null, request: scopes.size > 1 ? title : null, items, verified: items.filter(t => t.state === 'verified').length };
    });
  });
}
const stageLabel = (g: StageGroup) => `${g.request ? `${g.request} · ` : ''}Stage ${g.n}${g.name ? ` · ${g.name}` : ''}`;

/** Receipts as ordinary activity lines. The line itself names the worker or the person, so no raw account id is shown beside it. */
function Receipts({ items, limit }: { items: ProjectWork['activity']['items']; limit?: number }) {
  return <ul className="project-activity-list" aria-label="Activity">{(limit ? items.slice(0, limit) : items).map(a =>
    <li key={a.id}><div className="project-activity-item"><span className="project-activity-summary">{a.summary}</span><span className="project-activity-meta"><time dateTime={a.createdAt}>{relativeTime(a.createdAt)}</time></span></div></li>)}</ul>;
}

function Tile({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return <div className="hw-tile"><span className="hw-tile-label">{label}</span><strong className="hw-tile-value">{value}</strong>{hint && <span className="hw-tile-hint">{hint}</span>}</div>;
}

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const SAID: Record<'pause' | 'resume' | 'cancel' | 'restart', (r: RunControlResult) => string> = {
  pause: r => r.changed ? 'Paused. No new ticket starts; work a worker already holds finishes or its lease runs out.' : 'Already paused.',
  resume: r => r.changed ? 'Resumed. Workers claim tickets again.' : 'Already working.',
  cancel: r => r.cancelled > 0 ? `Cancelled ${plural(r.cancelled, 'open ticket')}${r.inFlight ? `, ${r.inFlight} of them while a worker was running ${r.inFlight === 1 ? 'it; anything it sends now is refused' : 'them; anything they send now is refused'}` : ''}.` : 'Nothing open to cancel.',
  restart: r => r.restarted > 0 ? `Restarted: ${plural(r.restarted, 'cancelled ticket')} back on the board.` : 'Nothing cancelled to restart.',
};

/**
 * Pause, resume, cancel and restart. Only the project's owner and administrators are shown the buttons (`capacity.you.canControl`);
 * the server checks the same thing again, so a button a person should not have would still be refused.
 */
export function RunControls({ work, projectId, onChanged }: { work: ProjectWork & { capacity: HostedCapacity }; projectId: string; onChanged: () => void }): React.ReactElement | null {
  const c = work.capacity, [busy, setBusy] = useState(false), [said, setSaid] = useState(''), [error, setError] = useState(''), [confirm, setConfirm] = useState(false), pending = useRef<Partial<Record<string, string>>>({});
  if (!c.you?.canControl) return null;
  const open = work.tasks.items.filter(t => t.state === 'todo' || t.state === 'backlog' || t.state === 'blocked').length, cancelled = work.tasks.items.filter(t => t.state === 'cancelled').length;
  const act = async (command: 'pause' | 'resume' | 'cancel' | 'restart') => {
    setBusy(true); setError(''); setConfirm(false);
    const requestId = pending.current[command] ??= newId();
    try { const r = await invoke(`project.tasks.${command}` as const, { projectId, requestId }); delete pending.current[command]; setSaid(SAID[command](r)); onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return <div className="hw-controls" role="group" aria-label="Project controls">
    {c.runPaused ? <button type="button" className="settings-button" disabled={busy} onClick={() => void act('resume')}>Resume</button>
      : <button type="button" className="settings-button secondary" disabled={busy} onClick={() => void act('pause')}>Pause</button>}
    {confirm ? <>
      <button type="button" className="settings-button danger" disabled={busy} onClick={() => void act('cancel')}>Cancel {plural(open, 'open ticket')}</button>
      <button type="button" className="settings-button secondary" disabled={busy} onClick={() => setConfirm(false)}>Keep them</button></>
      : <button type="button" className="settings-button secondary" disabled={busy || open === 0} onClick={() => setConfirm(true)}>Cancel open tickets…</button>}
    {cancelled > 0 && <button type="button" className="settings-button secondary" disabled={busy} onClick={() => void act('restart')}>Restart {plural(cancelled, 'cancelled ticket')}</button>}
    {said && <span className="ws-faint hw-said" role="status">{said}</span>}
    {error && <span className="field-error" role="alert">{error}</span>}
  </div>;
}

const ROUTE_LABEL: Record<ProjectRoute, string> = { 'local-only': 'Office computers only', hybrid: 'Office computers first, then the cloud', 'cloud-only': 'Cloud computers only' };

/** Project settings › General, hosted projects only: where the project's work runs. A choice for its owner or an administrator; plain text for everyone else. */
export function RouteField({ projectId, capacity, onChanged }: { projectId: string; capacity: HostedCapacity; onChanged: () => void }): React.ReactElement {
  const route = capacity.route ?? 'hybrid', [busy, setBusy] = useState(false), [error, setError] = useState('');
  const choose = async (next: ProjectRoute) => {
    if (next === route) return;
    setBusy(true); setError('');
    try { await invoke('project.tasks.route', { projectId, requestId: newId(), route: next }); onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return <div><dt>Where work runs</dt><dd>{capacity.you?.canControl
    ? <span className="pp-inline-form"><select className="ws-select" aria-label="Where work runs" value={route} disabled={busy} onChange={e => void choose(e.target.value as ProjectRoute)}>
        {(Object.keys(ROUTE_LABEL) as ProjectRoute[]).map(r => <option key={r} value={r}>{ROUTE_LABEL[r]}</option>)}</select>
      <span className="ws-faint">{route === 'local-only' ? 'Only office computers pick up its tickets.' : route === 'cloud-only' ? 'Only cloud computers pick up its tickets.' : 'A cloud computer picks up tickets only while no office computer is online.'}</span></span>
    : <>{ROUTE_LABEL[route]} <span className="ws-faint">(the project owner or an administrator can change this)</span></>}
    {error && <span className="field-error" role="alert">{error}</span>}</dd></div>;
}

/** Overall progress, the stage each ticket belongs to and whether work is going on, paused or stopped by the budget. */
function Progress({ tasks, c }: { tasks: ProjectTaskView[]; c: HostedCapacity }) {
  const live = tasks.filter(t => t.state !== 'cancelled'), total = live.length, count = (...s: TaskState[]) => live.filter(t => s.includes(t.state)).length;
  const verified = count('verified'), review = count('review', 'implemented'), working = count('running');
  const groups = groupsOf(live), pct = (n: number) => total ? `${(100 * n / total).toFixed(1)}%` : '0%';
  // With several requests (or a request beside plain tickets) one row each, naming the stage it is at; the board has every stage.
  const requests = groups.some(g => g.request) ? [...new Set(groups.map(g => g.key.split(':')[0]!))].map(scope => {
    const own = groups.filter(g => g.key.split(':')[0] === scope), items = own.flatMap(g => g.items), open = own.find(g => g.verified < g.items.length);
    const done = items.filter(t => t.state === 'verified').length;
    return { key: scope, title: own[0]!.request ?? 'Tickets without a request', total: items.length, verified: done, now: open ? (scope ? stageLabel({ ...open, request: null }) : `${items.length - done} not yet verified`) : null };
  }) : [];
  const state = c.budget?.reached ? { tone: 'danger' as const, label: 'Budget reached', text: 'No new ticket starts until a person raises the monthly budget; work a worker already holds finishes.' }
    : c.runPaused ? { tone: 'warn' as const, label: 'Paused', text: 'No new ticket starts; work a worker already holds finishes or its lease runs out.' }
    : c.paused ? { tone: 'faint' as const, label: 'Archived', text: 'The project is archived.' }
    : { tone: 'ok' as const, label: working || c.waiting ? 'Working' : 'Idle', text: '' };
  return <div className="hw-progress">
    <div className="hw-progress-head"><StateChip tone={state.tone}>{state.label}</StateChip>{state.text && <span className="hw-progress-note">{state.text}</span>}
      <strong className="hw-progress-count">{verified} of {total} verified</strong></div>
    <div className="hw-bar" role="progressbar" aria-label="Verified tickets" aria-valuemin={0} aria-valuemax={total} aria-valuenow={verified}>
      <span data-kind="verified" style={{ width: pct(verified) }}/><span data-kind="review" style={{ width: pct(review) }}/><span data-kind="working" style={{ width: pct(working) }}/></div>
    <p className="ws-faint hw-progress-legend">{[`${verified} verified`, review ? `${review} waiting for review` : '', working ? `${working} working` : ''].filter(Boolean).join(' · ')}</p>
    {requests.length > 0 && <ol className="hw-stage-progress hw-request-progress" aria-label="Progress by request">{requests.map(r => <li key={r.key} data-done={r.verified === r.total}>
      <span className="hw-stage-name">{r.title}</span>{' '}<span className="hw-stage-count">{r.verified} of {r.total}</span>{' '}
      <span className="ws-faint hw-stage-now">{r.now ? `Now: ${r.now}` : 'All verified'}</span>
      <span className="hw-bar hw-bar-small" aria-hidden="true"><span data-kind="verified" style={{ width: `${(100 * r.verified / r.total).toFixed(1)}%` }}/></span></li>)}</ol>}
    {requests.length === 0 && groups.length > 1 && <ol className="hw-stage-progress" aria-label="Progress by stage">{groups.map(g => <li key={g.key} data-done={g.verified === g.items.length}>
      <span className="hw-stage-name">{stageLabel(g)}</span>{' '}<span className="hw-stage-count">{g.verified} of {g.items.length}</span>
      <span className="hw-bar hw-bar-small" aria-hidden="true"><span data-kind="verified" style={{ width: `${(100 * g.verified / g.items.length).toFixed(1)}%` }}/></span></li>)}</ol>}
  </div>;
}

/** Who does a ticket, by name. */
export const doerOf = (t: ProjectTaskView, c: HostedCapacity): string => c.workers.find(w => w.serviceUserId === t.owner.id)?.name ?? c.running.find(r => r.taskId === t.id)?.worker ?? 'A person';
/** The person who approved a ticket. The ticket records an account id; the name is on the receipt line the server wrote for that approval. */
export const approverOf = (t: ProjectTaskView, work: ProjectWork): string | undefined =>
  work.activity.items.find(a => a.summary.startsWith('Approved by ') && a.summary.endsWith(`): ${t.title}`))?.summary.match(/^Approved by (.+?) \(/)?.[1]
    ?? (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(t.verification?.reviewer ?? '') ? undefined : t.verification?.reviewer);

/** Request, lead, specialists, independent challenge and the person's decision, read from the tickets a lead made from one request. */
export function DelegationMap({ work }: { work: ProjectWork & { capacity: HostedCapacity } }): React.ReactElement | null {
  const c = work.capacity, tasks = work.tasks.items;
  const ownerOf = (t: ProjectTaskView) => doerOf(t, c);
  const requests = [...new Map(tasks.filter(t => t.request).map(t => [t.request!.id, t.request!])).values()];
  if (!requests.length) return null;
  return <section className="hw-delegation" aria-label="Delegation map">
    <h3 className="ws-group-title">Who is doing what</h3>
    {requests.map(r => {
      const mine = tasks.filter(t => t.request?.id === r.id && t.state !== 'cancelled'), parts = mine.filter(t => t.request!.role === 'part'), challenge = mine.filter(t => t.request!.role === 'challenge');
      const by = new Map<string, ProjectTaskView[]>(); for (const t of parts) by.set(ownerOf(t), [...(by.get(ownerOf(t)) ?? []), t]);
      const final = challenge[0] ?? null, open = mine.filter(t => t !== final && t.state !== 'verified').length;
      const approver = final && approverOf(final, work);
      const decision = !final ? null : final.state === 'verified' ? `Approved${approver ? ` by ${approver}` : ''}` : final.state === 'review' || final.state === 'implemented' ? 'Waiting for a person to decide' : open ? `Not yet: ${plural(open, 'ticket')} still open` : 'Waiting for the challenge';
      return <div key={r.id} className="hw-request"><p className="hw-request-title">{r.title}</p>
        <ul className="hw-tree">
          <li><span className="hw-role">Lead</span> {r.by}<span className="ws-faint"> split it into {plural(r.total, 'ticket')}</span></li>
          <li><span className="hw-role">Specialists</span>{' '}{[...by].map(([name, ts]) => <span key={name} className="hw-spec">{name}<span className="ws-faint"> {plural(ts.length, 'ticket')}, {ts.filter(t => t.state === 'verified').length} verified</span>{' '}</span>)}</li>
          {final && <li><span className="hw-role">Independent challenge</span> {ownerOf(final)}<span className="ws-faint"> · {LABEL[final.state].toLowerCase()}</span></li>}
          {decision && <li><span className="hw-role">Final decision</span> {decision}</li>}
        </ul></div>;
    })}
  </section>;
}

/** The overview strip on the project's Dashboard. */
export function HostedWorkStrip({ work, projectId, name, onShowTasks, onChanged }: { work: ProjectWork & { capacity: HostedCapacity }; projectId: string; name: string; onShowTasks: () => void; onChanged: () => void }): React.ReactElement {
  const { capacity: c } = work, { budgetUsd } = useTicketKeys(projectId, name);
  // A lease running out is not an event anyone is told about: look again while the page is open.
  useEffect(() => { const t = setInterval(onChanged, 20_000); return () => clearInterval(t); }, [onChanged]);
  const tasks = work.tasks.items.filter(t => t.state !== 'cancelled'), verified = tasks.filter(t => t.state === 'verified').length;
  const broke = tasks.filter(t => failedRun(t)), inReview = tasks.filter(t => t.state === 'review').length - broke.length;
  const limit = c.budget ? c.budget.limitUsd : budgetUsd, o = c.outcome;
  const lines: { tone: 'ok' | 'warn' | 'accent'; label?: string; text: string }[] = [
    ...c.running.map(r => ({ tone: 'accent' as const, text: r.accepted ? `${r.worker ?? 'A worker'} is working on ${r.title}` : `${r.worker ?? 'A worker'} claimed ${r.title} and has not accepted it yet` })),
    ...c.lost.map(l => ({ tone: 'warn' as const, text: `Worker lost, lease expired, completed work kept. ${l.worker ?? 'A worker'} stopped reporting on ${l.title}, ${relativeTime(l.expiredAt)}; it is retried automatically up to 3 attempts, then it needs a person` })),
  ];
  if (c.waiting) lines.push({ tone: 'warn', text: c.waitingFor === 'capacity' ? `${plural(c.waiting, 'ticket')} waiting for capacity: ${c.inUse} of ${c.limit} worker slots are in use`
    : c.waitingFor === 'local-machine' ? `${plural(c.waiting, 'ticket')} waiting for an office computer (this project stays on local machines)`
    : c.waitingFor === 'cloud-machine' ? `${plural(c.waiting, 'ticket')} waiting for a cloud computer (this project runs on cloud computers only)`
    : c.waitingFor === 'no-worker' ? `${plural(c.waiting, 'ticket')} ready, but no worker is active on this project`
    : c.waitingFor === 'budget' ? `${plural(c.waiting, 'ticket')} ready; the monthly budget is reached`
    : c.waitingFor === 'paused' ? `${plural(c.waiting, 'ticket')} ready; the project is paused` : `${plural(c.waiting, 'ticket')} ready for the next free worker` });
  for (const t of broke.slice(0, 3)) lines.push({ tone: 'warn', text: `${t.title} did not finish: ${failedRun(t)} A person has to choose Try again` });
  if (broke.length > 3) lines.push({ tone: 'warn', text: `${plural(broke.length - 3, 'more ticket')} did not finish` });
  if (inReview) lines.push({ tone: 'accent', label: 'Waiting', text: `${plural(inReview, 'ticket')} waiting for an independent review` });
  return <section className="hw-strip ws-section" aria-label="Project progress">
    <Progress tasks={work.tasks.items} c={c}/>
    <RunControls work={work} projectId={projectId} onChanged={onChanged}/>
    <div className="hw-tiles">
      <Tile label="Verified" value={`${verified} of ${tasks.length}`} hint={tasks.length ? `${Math.round(100 * verified / tasks.length)}% done` : 'no tickets yet'}/>
      <Tile label="Worker slots" value={c.limit ? `${c.inUse} of ${c.limit} in use` : 'None active'}
        hint={c.workers.length ? plural(c.workers.filter(w => !w.paused).length, 'active worker') + (c.workers.some(w => w.paused) ? `, ${c.workers.filter(w => w.paused).length} paused` : '') + (!c.limit && c.workers.some(w => !w.paused) && c.route && c.route !== 'hybrid' ? `, none on ${c.route === 'cloud-only' ? 'a cloud computer' : 'an office computer'} as Where work runs asks` : '') : 'no worker on this project'}/>
      <Tile label="Cost so far" value={formatUsd(c.cost.usd)} hint={<>{limit !== null && limit !== undefined ? `monthly budget ${formatUsd(limit)}${c.budget ? ` · ${formatUsd(c.budget.usedUsd)} used this month${c.budget.reached ? ' · budget reached' : ''}` : ''}` : 'no budget set'}{c.cost.synthetic ? ' · includes test workers, not billed' : ''}</>}/>
      {o && <Tile label="Cost per accepted outcome" value={o.costPerAcceptedUsd === null ? 'None yet' : formatUsd(o.costPerAcceptedUsd)}
        hint={o.accepted ? `${plural(o.accepted, 'ticket')} approved by a person${o.loadedCostPerAcceptedUsd !== null && o.loadedCostPerAcceptedUsd !== o.costPerAcceptedUsd ? ` · ${formatUsd(o.loadedCostPerAcceptedUsd)} counting all spend` : ''}${o.wastedUsd > 0 ? ` · ${formatUsd(o.wastedUsd)} spent on work that was sent back` : ''}` : 'no ticket approved by a person yet'}/>}
    </div>
    <DelegationMap work={work}/>
    <h3 className="ws-group-title">What is happening</h3>
    {lines.length ? <ul className="hw-happening" aria-label="What is happening">{lines.map((l, i) => <li key={i}><StateChip tone={l.tone}>{l.label ?? (l.tone === 'warn' ? 'Attention' : 'Now')}</StateChip> {l.text}</li>)}</ul>
      : <p className="ws-faint hw-happening-empty">{tasks.length && verified === tasks.length ? 'Everything is verified.' : 'Nothing is running right now.'}</p>}
    {work.activity.items.length > 0 && <><h3 className="ws-group-title">Latest</h3>
      <Receipts items={work.activity.items} limit={5}/>
      <button type="button" className="settings-button secondary hw-all" onClick={onShowTasks}>Open the board</button></>}
  </section>;
}

/** Split one request into tickets: one line per ticket, a stage name before a colon, tickets of one stage side by side, each stage after the one above it. */
export function SplitRequest({ work, projectId, onChanged }: { work: ProjectWork & { capacity: HostedCapacity }; projectId: string; onChanged: () => void }): React.ReactElement | null {
  const c = work.capacity, [open, setOpen] = useState(false), [title, setTitle] = useState(''), [lines, setLines] = useState(''), [by, setBy] = useState(''), [challenge, setChallenge] = useState(true);
  const [reviewTitle, setReviewTitle] = useState('Challenge the result: what is missing or wrong?'), [reviewBy, setReviewBy] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [said, setSaid] = useState('');
  if (!c.you?.canEdit) return null;
  const ownerOf = (id: string): TaskOwner | undefined => id ? { kind: 'user', id } : undefined;
  const submit = async () => {
    if (!title.trim()) { setError('Name the request.'); return; }
    const parts: { title: string; stage?: string; owner?: TaskOwner; after?: number[] }[] = parseSplitLines(lines).map(p => ({ ...p, ...(ownerOf(by) ? { owner: ownerOf(by) } : {}) }));
    if (!parts.length) { setError('Add at least one ticket, one per line.'); return; }
    setBusy(true); setError('');
    try {
      const r = await invoke('project.tasks.fanOut', { projectId, requestId: newId(), title: title.trim(), parts,
        ...(challenge ? { review: { title: reviewTitle.trim() || 'Challenge the result', ...(ownerOf(reviewBy) ? { owner: ownerOf(reviewBy) } : {}) } } : {}) });
      setSaid(`Created ${plural(r.tickets.length, 'ticket')} from the request.`); setOpen(false); setTitle(''); setLines(''); onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const pick = (value: string, set: (v: string) => void, label: string) => <label className="hw-field">{label}<select value={value} disabled={busy} onChange={e => set(e.target.value)}>
    <option value="">A person (me)</option>{c.workers.map(w => <option key={w.serviceUserId} value={w.serviceUserId}>{w.name}</option>)}</select></label>;
  return <div className="hw-split">
    {said && !open && <span className="ws-faint hw-said" role="status">{said}</span>}
    {!open ? <button type="button" className="settings-button secondary" onClick={() => { setOpen(true); setSaid(''); }}>Split a request</button>
      : <form className="hw-split-form" aria-label="Split a request" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <label className="hw-field">Request<input type="text" value={title} maxLength={200} disabled={busy} onChange={e => setTitle(e.target.value)} placeholder="Reconcile 50 invoices against 46 receipts"/></label>
        <label className="hw-field">Tickets, one per line<textarea rows={5} value={lines} disabled={busy} onChange={e => setLines(e.target.value)}
          placeholder={'Plan: List the checks\nChecks: Invoices 1 to 25\nChecks: Invoices 26 to 50\nDraft: Write the reconciliation'}/></label>
        <p className="ws-faint hw-hint">Start a line with a stage name and a colon. Tickets with the same stage go side by side; each stage waits for the one above it.</p>
        {pick(by, setBy, 'Tickets are done by')}
        <label className="hw-check"><input type="checkbox" checked={challenge} disabled={busy} onChange={e => setChallenge(e.target.checked)}/> Add an independent challenge at the end</label>
        {challenge && <><label className="hw-field">Challenge<input type="text" value={reviewTitle} maxLength={200} disabled={busy} onChange={e => setReviewTitle(e.target.value)}/></label>{pick(reviewBy, setReviewBy, 'Challenged by')}</>}
        <TemplatePanel lines={lines} setLines={setLines} busy={busy}/>
        <PlanCompare lines={lines} challenge={challenge} c={c}/>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="hw-controls"><button type="submit" className="settings-button" disabled={busy}>{busy ? 'Creating…' : 'Create tickets'}</button>
          <button type="button" className="settings-button secondary" disabled={busy} onClick={() => { setOpen(false); setError(''); }}>Cancel</button></div>
      </form>}
  </div>;
}

// Opening the split form and estimating work must not request saved templates.
function TemplatePanel(props: React.ComponentProps<typeof StageTemplates>) {
  const [expanded, setExpanded] = useState(false);
  return <div>
    <button type="button" className="settings-button secondary" disabled={props.busy}
      aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>Stage templates</button>
    {expanded && <StageTemplates {...props}/>}
  </div>;
}

/** Reusable stage templates (13-1460B): choose one, read what it creates, fill the lines (asking before replacing typed lines), or save the lines as one. Creating tickets stays the form's own button. */
export function StageTemplates({ lines, setLines, busy }: { lines: string; setLines: (v: string) => void; busy: boolean }): React.ReactElement {
  const [list, setList] = useState<SavedStageTemplate[] | null>(null), [pick, setPick] = useState(''), [confirm, setConfirm] = useState(false);
  const [name, setName] = useState(''), [scope, setScope] = useState<TemplateScope>('private'), [note, setNote] = useState(''), [error, setError] = useState(''), [undo, setUndo] = useState<string | null>(null);
  const load = () => invoke('project.templates.list', {}).then(r => setList(r.templates), e => { setList([]); setError(e instanceof Error ? e.message : String(e)); });
  useEffect(() => { void load(); }, []);
  const chosen = list?.find(t => t.id === pick);
  const same = chosen ? null : list?.find(t => t.mine && t.scope === scope && t.name.toLowerCase() === name.trim().toLowerCase());
  const apply = (force: boolean) => {
    if (!chosen) return;
    const r = applyTemplate(lines, chosen);
    if (r.replaces && !force) { setConfirm(true); return; }
    setUndo(lines); setLines(r.lines); setConfirm(false); setNote(`Filled the tickets from "${chosen.name}". Nothing is created until you choose Create tickets.`);
  };
  const save = async (replace: boolean) => {
    setError(''); setNote('');
    const checked = validateTemplate({ name, scope, stages: linesToStages(lines) });
    if (!checked.ok) { setError(checked.error.replace('needs a name', 'needs a name: start each line with a stage and a colon')); return; }
    try {
      const r = await invoke('project.templates.save', { template: checked.template, ...(replace && same ? { id: same.id, updatedAt: same.updatedAt } : {}) });
      setNote(`Saved "${r.template.name}" as a ${r.template.scope} template.`); setName(''); void load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const remove = async () => {
    if (!chosen || !window.confirm(`Delete the template "${chosen.name}"?`)) return;
    try { await invoke('project.templates.delete', { id: chosen.id, updatedAt: chosen.updatedAt }); setPick(''); void load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  return <fieldset className="hw-templates" aria-label="Stage templates">
    <legend className="ws-group-title">Stage templates</legend>
    <label className="hw-field">Template<select value={pick} disabled={busy || !list} onChange={e => { setPick(e.target.value); setConfirm(false); setNote(''); }}>
      <option value="">{list ? (list.length ? 'Choose a template' : 'No templates yet') : 'Loading…'}</option>
      {(['private', 'team'] as const).map(s => <optgroup key={s} label={s === 'private' ? 'Only me' : 'Team'}>
        {list?.filter(t => t.scope === s).map(t => <option key={t.id} value={t.id}>{t.name}{t.mine ? '' : ` (by ${t.author})`}</option>)}</optgroup>)}
    </select></label>
    {chosen && <><ol className="hw-template-preview" aria-label={`Preview of ${chosen.name}`}>{previewTemplate(chosen).map(l => <li key={l}>{l}</li>)}</ol>
      <div className="hw-controls"><button type="button" className="settings-button secondary" disabled={busy} onClick={() => apply(false)}>Use this template</button>
        {chosen.mine && <button type="button" className="settings-button secondary" disabled={busy} onClick={() => void remove()}>Delete</button>}</div></>}
    {confirm && <div role="alertdialog" aria-label="Replace the tickets you typed?"><p>This replaces the tickets you typed.</p>
      <div className="hw-controls"><button type="button" className="settings-button" onClick={() => apply(true)}>Replace</button>
        <button type="button" className="settings-button secondary" onClick={() => setConfirm(false)}>Keep mine</button></div></div>}
    <div className="hw-controls">
      <label className="hw-field">Save these tickets as<input type="text" value={name} maxLength={80} disabled={busy} onChange={e => setName(e.target.value)} placeholder="Template name"/></label>
      <label className="hw-field">Who sees it<select value={scope} disabled={busy} onChange={e => setScope(e.target.value as TemplateScope)}><option value="private">Only me</option><option value="team">Team</option></select></label>
      <button type="button" className="settings-button secondary" disabled={busy || !name.trim() || !lines.trim()} onClick={() => void save(false)}>Save template</button>
      {same && <button type="button" className="settings-button secondary" disabled={busy || !lines.trim()} onClick={() => void save(true)}>Replace "{same.name}"</button>}
    </div>
    {note && <p className="ws-faint" role="status">{note}</p>}
    {undo !== null && <button type="button" className="settings-button secondary" disabled={busy} onClick={() => { setLines(undo); setUndo(null); setNote('Put back the tickets you had.'); }}>Undo</button>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </fieldset>;
}

/** Compare execution plans (13-1440C): the split as typed, estimated from this project's measured runs; never shown as a forecast. */
function PlanCompare({ lines, challenge, c }: { lines: string; challenge: boolean; c: HostedCapacity }): React.ReactElement | null {
  const r = useMemo(() => comparePlans({ stages: stageSizes(parseSplitLines(lines)), challenge, slots: c.limit, projectSlots: c.projectLimit,
    history: c.history ?? { tickets: 0, medianRunMs: null, medianRunUsd: null } }), [lines, challenge, c.limit, c.projectLimit, c.history]);
  if (!r.tickets) return null;
  return <section className="hw-plans" aria-label="Compare execution plans">
    <h4 className="ws-group-title">Compare execution plans</h4>
    {!r.ok ? <p className="ws-faint hw-hint" role="status">Not enough history yet: this project has {plural(r.basis, 'finished ticket')} and an estimate needs {MIN_HISTORY}, so {plural(r.need, 'more')} to go.</p>
      : <><p className="ws-faint hw-hint">Estimate from this project's last {plural(r.basis, 'ticket')}: the median run time and cost, for {plural(r.tickets, 'ticket')}. Review time and sent-back work are not included.</p>
        <ul className="hw-plan-list">{r.plans.map(p => <li key={p.key} data-plan={p.key}><strong>{p.label}</strong> <span className="hw-plan-figures">{p.wallMs < 1000 ? 'under a second' : `about ${formatDuration(p.wallMs)}`}{p.costUsd === null ? ' · cost not reported' : ` · ${formatUsd(p.costUsd)}`}</span>
          <span className="ws-faint hw-plan-how">{p.how}</span></li>)}</ul></>}
    {c.you?.canControl && c.outcome && <TeamCost c={c}/>}
  </section>;
}

/** Team cost model (13-1440F): project totals only, scaled to a chosen team; unknown stays unknown. */
function TeamCost({ c }: { c: HostedCapacity }): React.ReactElement {
  const [people, setPeople] = useState(150), [per, setPer] = useState(20);
  const m = useMemo(() => teamCostModel({ people, ticketsPerPerson: per, outcome: c.outcome, cost: c.cost, budget: c.budget }), [people, per, c.outcome, c.cost, c.budget]);
  const num = (label: string, value: number, set: (v: number) => void) => <label className="hw-field">{label}<input type="number" min={0} max={100000} value={value} onChange={e => set(Number(e.target.value))}/></label>;
  return <details className="hw-team-cost" aria-label="Team cost model">
    <summary>Team cost model</summary>
    {num('People', people, setPeople)}{num('Tickets per person a month', per, setPer)}
    <h5>Observed on this project</h5>
    <ul>{m.observed.map(o => <li key={o.key} data-cost="observed">{o.label}: {o.usd === null ? 'not known yet' : formatUsd(o.usd)}</li>)}</ul>
    <h5>Projected a month</h5>
    {m.projected.kind === 'projected'
      ? <p data-cost="projected">About {formatUsd(m.projected.monthlyUsd)} for {plural(m.projected.tickets, 'ticket')}{m.projected.budgetShare === null ? ' · no monthly budget set' : ` · ${Math.round(m.projected.budgetShare * 100)}% of the monthly budget`}. An estimate from this project's accepted tickets, retries and sent-back work included.</p>
      : <p data-cost="unknown" role="status">No projection: {m.projected.why}</p>}
    <h5>Not known</h5>
    <ul>{m.unknown.map(u => <li key={u} data-cost="unknown" className="ws-faint">{u}</li>)}</ul>
  </details>;
}

/** The board on the project's Tasks tab: tickets in dependency stages, each with its owner, state, reasons it waits, evidence and receipts. */
export function HostedBoard({ work, projectId, name, onChanged }: { work: ProjectWork & { capacity: HostedCapacity }; projectId: string; name: string; onChanged?: () => void }): React.ReactElement {
  const { key } = useTicketKeys(projectId, name), tasks = work.tasks.items, c = work.capacity;
  const groups = useMemo(() => groupsOf(tasks), [tasks]);
  const ownerOf = (t: ProjectTaskView) => doerOf(t, c);
  if (!tasks.length) return <div className="hw-board"><p className="projects-empty">No tickets yet.</p>{onChanged && <SplitRequest work={work} projectId={projectId} onChanged={onChanged}/>}</div>;
  return <section className="hw-board" aria-label="Tickets">
    {onChanged && <SplitRequest work={work} projectId={projectId} onChanged={onChanged}/>}
    {groups.map(g => <div key={g.key} className="hw-stage" aria-label={stageLabel(g)}>
      <h3 className="ws-group-title">{stageLabel(g)} <span className="ws-faint">{g.verified} of {plural(g.items.length, 'ticket')} verified</span></h3>
      <ul className="hw-tickets">{g.items.map(t => {
        const reasons = whyWaiting(t, tasks, c, key), receipts = work.activity.items.filter(a => a.refId === t.id);
        const state = c.lost.some(l => l.taskId === t.id) ? 'needs-input' : failedRun(t) ? 'failed' : t.state;
        return <li key={t.id} className="hw-ticket" data-state={state}>
          <details>
            <summary><span className="hw-key">{key(t) ?? ''}</span><span className="hw-title">{t.title}</span>
              <StateChip tone={TONE[state]}>{failedRun(t) ? 'Did not finish' : LABEL[state]}</StateChip><span className="ws-faint hw-owner">{ownerOf(t)}</span></summary>
            <div className="hw-detail">
              {reasons.map(r => <p key={r} className="hw-reason">{r}</p>)}
              {t.request && <p className="ws-faint">Part {t.request.position} of {t.request.total} of “{t.request.title}”, split by {t.request.by}{t.request.role === 'challenge' ? ' · independent challenge' : ''}</p>}
              {t.acceptance && <p className="hw-acceptance">{t.acceptance}</p>}
              <p className="ws-faint">Revision {t.revision} · {t.evidence.length ? plural(t.evidence.length, 'evidence entry', 'evidence entries') : 'no evidence yet'}{t.dependencies.length ? ` · depends on ${plural(t.dependencies.length, 'ticket')}` : ''}</p>
              {t.evidence.length > 0 && <ul className="hw-evidence">{t.evidence.slice(-3).map((e, i) => <li key={i}>{e}</li>)}</ul>}
              {receipts.length > 0 && <Receipts items={receipts} limit={6}/>}
            </div>
          </details>
        </li>;
      })}</ul>
    </div>)}
    {work.tasks.truncated && <p className="projects-empty" role="status">Showing the first 200 tickets.</p>}
  </section>;
}
