import React, { useEffect, useMemo, useState } from 'react';
import type { HostedCapacity, ProjectTaskView, TaskState } from '../../shared/domains/projects-protocol';
import { keyPrefixOf } from '../../shared/domains/project-team-protocol';
import { formatUsd } from '../../shared/model-catalog';
import { invoke } from '../bridge';
import { StateChip } from './HubParts';
import { relativeTime, type ProjectWork } from './ProjectTasks';

/**
 * A project whose tickets are stored on the server and run by workers: how far along it is, how many worker slots are in use, what it
 * has cost, what is happening and why each ticket waits. Every number is read from `project.work` (the same records the activity
 * lines and the tickets come from); a project without server-stored tickets has no `capacity` and none of this appears.
 */
export const isHosted = (work: ProjectWork | null): work is ProjectWork & { capacity: HostedCapacity } => Boolean(work?.capacity);
const LABEL: Record<TaskState, string> = { backlog: 'Backlog', todo: 'To do', running: 'Running', 'needs-input': 'Needs input', blocked: 'Blocked', review: 'In review', implemented: 'Implemented', verified: 'Verified', failed: 'Failed', cancelled: 'Cancelled' };
const TONE: Record<TaskState, 'ok' | 'warn' | 'faint' | 'danger' | 'accent'> = { backlog: 'faint', todo: 'faint', running: 'accent', 'needs-input': 'warn', blocked: 'warn', review: 'accent', implemented: 'accent', verified: 'ok', failed: 'danger', cancelled: 'faint' };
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

/** The tickets a ticket still waits on, and the one reason it is not running yet. Nothing is shown for a ticket that is not waiting. */
export function whyWaiting(task: ProjectTaskView, tasks: ProjectTaskView[], capacity: HostedCapacity, keyOf: (t: ProjectTaskView) => string | null): string[] {
  const reasons: string[] = [];
  const open = task.dependencies.map(id => tasks.find(t => t.id === id)).filter((d): d is ProjectTaskView => Boolean(d) && d!.state !== 'verified');
  const label = (d: ProjectTaskView) => `${keyOf(d) ?? d.title}${keyOf(d) ? ` ${d.title}` : ''} (${LABEL[d.state].toLowerCase()})`;
  if (task.state === 'todo' || task.state === 'backlog' || task.state === 'blocked') for (const d of open) reasons.push(`Blocked on ${label(d)}`);
  const lost = capacity.lost.find(l => l.taskId === task.id);
  if (lost) reasons.push(`${lost.worker ?? 'The worker'} stopped reporting; it is retried automatically up to 3 attempts, then it needs a person`);
  const mine = capacity.workers.some(w => w.serviceUserId === task.owner.id);
  if (task.state === 'todo' && !open.length && !lost && mine && task.ready !== false) {
    if (capacity.waitingFor === 'capacity') reasons.push(`Waiting for capacity: ${capacity.inUse} of ${capacity.limit} worker slots are in use`);
    else if (capacity.waitingFor === 'paused') reasons.push('Waiting: the project is paused');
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

/** Receipts as ordinary activity lines. The line itself names the worker or the person, so no raw account id is shown beside it. */
function Receipts({ items, limit }: { items: ProjectWork['activity']['items']; limit?: number }) {
  return <ul className="project-activity-list" aria-label="Activity">{(limit ? items.slice(0, limit) : items).map(a =>
    <li key={a.id}><div className="project-activity-item"><span className="project-activity-summary">{a.summary}</span><span className="project-activity-meta"><time dateTime={a.createdAt}>{relativeTime(a.createdAt)}</time></span></div></li>)}</ul>;
}

function Tile({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return <div className="hw-tile"><span className="hw-tile-label">{label}</span><strong className="hw-tile-value">{value}</strong>{hint && <span className="hw-tile-hint">{hint}</span>}</div>;
}

/** The overview strip on the project's Dashboard. */
export function HostedWorkStrip({ work, projectId, name, onShowTasks, onChanged }: { work: ProjectWork & { capacity: HostedCapacity }; projectId: string; name: string; onShowTasks: () => void; onChanged: () => void }): React.ReactElement {
  const { capacity: c } = work, { budgetUsd } = useTicketKeys(projectId, name);
  // A lease running out is not an event anyone is told about: look again while the page is open.
  useEffect(() => { const t = setInterval(onChanged, 20_000); return () => clearInterval(t); }, [onChanged]);
  const tasks = work.tasks.items.filter(t => t.state !== 'cancelled'), verified = tasks.filter(t => t.state === 'verified').length;
  const inReview = tasks.filter(t => t.state === 'review').length;
  const lines: { tone: 'ok' | 'warn' | 'accent'; label?: string; text: string }[] = [
    ...c.running.map(r => ({ tone: 'accent' as const, text: r.accepted ? `${r.worker ?? 'A worker'} is working on ${r.title}` : `${r.worker ?? 'A worker'} claimed ${r.title} and has not accepted it yet` })),
    ...c.lost.map(l => ({ tone: 'warn' as const, text: `${l.worker ?? 'A worker'} stopped reporting on ${l.title}, ${relativeTime(l.expiredAt)}; it is retried automatically up to 3 attempts, then it needs a person` })),
  ];
  if (c.waiting) lines.push({ tone: 'warn', text: c.waitingFor === 'capacity' ? `${plural(c.waiting, 'ticket')} waiting for capacity: ${c.inUse} of ${c.limit} worker slots are in use`
    : c.waitingFor === 'no-worker' ? `${plural(c.waiting, 'ticket')} ready, but no worker is active on this project`
    : c.waitingFor === 'paused' ? `${plural(c.waiting, 'ticket')} ready; the project is paused` : `${plural(c.waiting, 'ticket')} ready for the next free worker` });
  if (inReview) lines.push({ tone: 'accent', label: 'Waiting', text: `${plural(inReview, 'ticket')} waiting for an independent review` });
  return <section className="hw-strip ws-section" aria-label="Project progress">
    <div className="hw-tiles">
      <Tile label="Verified" value={`${verified} of ${tasks.length}`} hint={tasks.length ? `${Math.round(100 * verified / tasks.length)}% done` : 'no tickets yet'}/>
      <Tile label="Worker slots" value={c.limit ? `${c.inUse} of ${c.limit} in use` : 'None active'}
        hint={c.workers.length ? plural(c.workers.filter(w => !w.paused).length, 'active worker') + (c.workers.some(w => w.paused) ? `, ${c.workers.filter(w => w.paused).length} paused` : '') : 'no worker on this project'}/>
      <Tile label="Cost so far" value={formatUsd(c.cost.usd)} hint={<>{budgetUsd !== null ? `monthly budget ${formatUsd(budgetUsd)}` : 'no budget set'}{c.cost.synthetic ? ' · includes test workers, not billed' : ''}</>}/>
    </div>
    <h3 className="ws-group-title">What is happening</h3>
    {lines.length ? <ul className="hw-happening" aria-label="What is happening">{lines.map((l, i) => <li key={i}><StateChip tone={l.tone}>{l.label ?? (l.tone === 'warn' ? 'Attention' : 'Now')}</StateChip> {l.text}</li>)}</ul>
      : <p className="ws-faint hw-happening-empty">{tasks.length && verified === tasks.length ? 'Everything is verified.' : 'Nothing is running right now.'}</p>}
    {work.activity.items.length > 0 && <><h3 className="ws-group-title">Latest</h3>
      <Receipts items={work.activity.items} limit={5}/>
      <button type="button" className="settings-button secondary hw-all" onClick={onShowTasks}>Open the board</button></>}
  </section>;
}

/** The board on the project's Tasks tab: tickets in dependency stages, each with its owner, state, reasons it waits, evidence and receipts. */
export function HostedBoard({ work, projectId, name }: { work: ProjectWork & { capacity: HostedCapacity }; projectId: string; name: string }): React.ReactElement {
  const { key } = useTicketKeys(projectId, name), tasks = work.tasks.items, c = work.capacity;
  const stages = useMemo(() => stagesOf(tasks), [tasks]);
  const groups = useMemo(() => [...new Set(stages.values())].sort((a, b) => a - b).map(n => ({ n, items: tasks.filter(t => stages.get(t.id) === n).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)) })), [tasks, stages]);
  const ownerOf = (t: ProjectTaskView) => c.workers.find(w => w.serviceUserId === t.owner.id)?.name ?? (c.running.find(r => r.taskId === t.id)?.worker) ?? 'A person';
  if (!tasks.length) return <p className="projects-empty">No tickets yet.</p>;
  return <section className="hw-board" aria-label="Tickets">
    {groups.map(g => <div key={g.n} className="hw-stage" aria-label={`Stage ${g.n}`}>
      <h3 className="ws-group-title">Stage {g.n} <span className="ws-faint">{plural(g.items.length, 'ticket')}</span></h3>
      <ul className="hw-tickets">{g.items.map(t => {
        const reasons = whyWaiting(t, tasks, c, key), receipts = work.activity.items.filter(a => a.refId === t.id);
        const state = c.lost.some(l => l.taskId === t.id) ? 'needs-input' : t.state;
        return <li key={t.id} className="hw-ticket" data-state={state}>
          <details>
            <summary><span className="hw-key">{key(t) ?? ''}</span><span className="hw-title">{t.title}</span>
              <StateChip tone={TONE[state]}>{LABEL[state]}</StateChip><span className="ws-faint hw-owner">{ownerOf(t)}</span></summary>
            <div className="hw-detail">
              {reasons.map(r => <p key={r} className="hw-reason">{r}</p>)}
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
