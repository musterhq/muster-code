import {Check, ClipboardList, Hourglass, X} from 'lucide-react';
import React, {useEffect, useId, useState} from 'react';
import {parseCoordinatorBlocks, type CoordinatorOp, type CoordinatorProposal, type ProjectTaskView, type ProjectWorkState} from '../../shared/domains/projects-protocol';
import {plural} from '../../shared/wording.ts';
import {invoke} from '../bridge';
import {openHub} from '../hubStore';
import {handedIn, nextStep, planRows, planState, planSummary, planTickets, type PlanState} from '../../shared/lead-plan';
import {openProject} from '../projectFocus';
import {useProjectWork} from '../projectWork';
import {agoLabel} from '../relativeTime.ts';
import {refusalText} from '../roleReasons';
import {useGate} from '../serverRole';
import {describeOp} from '../setupModel';
import {useStoreSelector} from '../useStore';
import {StateChip} from './HubParts';
import {approverOf, doerOf, failedRun, isHosted, LABEL, TONE, useTicketKeys, whyWaiting} from './ProjectHostedWork';
import {gatedProps, RoleReason} from './RoleReason';
import './lead-plan.css';

/**
 * A plan from a project's lead. In the conversation it stands where the lead wrote it: a person reads who does what, applies or dismisses it there,
 * and then follows the same tickets there until the answer is approved. The Dashboard shows the one still waiting for a decision.
 * Every row is read from `project.work`; nothing here is kept beside it.
 */
const BUSY = new Set(['running', 'stopping', 'waiting', 'reconnecting']);
const CHIP: Record<PlanState, [Parameters<typeof StateChip>[0]['tone'], string]> = {writing: ['faint', 'Being written'], cut: ['warn', 'Cut off'], waiting: ['faint', 'Almost ready'], pending: ['accent', 'Waiting for approval'],
  applied: ['ok', 'Applied'], dismissed: ['faint', 'Dismissed'], invalid: ['danger', 'Cannot be applied'], old: ['faint', 'Older plan']};
/** What is asked is read before applying, so it is shown; only a long one is folded. */
const SHORT_ASK = 200;
const words = (cause: unknown) => refusalText(cause) ?? (cause instanceof Error ? cause.message : 'That did not work. Try again.');

function PlannedTickets({ops, work, hosted, mine}: {ops: readonly CoordinatorOp[]; work: ProjectWorkState | null; hosted: boolean; mine: boolean}) {
  const tasks = work?.tasks.items ?? [], noun = hosted ? 'ticket' : 'task';
  const name = (ref: string) => { const seq = /^#?(\d{1,9})$/.exec(ref.trim())?.[1], t = tasks.find(x => seq ? x.seq === Number(seq) : x.id === ref || (ref.length >= 8 && x.id.startsWith(ref))); return t ? `${t.seq ? `#${t.seq} ` : ''}“${t.title}”` : null; };
  const rows = planRows(ops, {hosted, mine, name}), others = ops.filter(op => op.op !== 'create');
  return <>
    {rows.length > 0 && <ol className="lead-plan-list" aria-label={`Planned ${noun}s`}>{rows.map((r, i) => <li key={i} data-check={r.check || undefined}>
      <div className="lead-plan-line"><span className="lead-plan-title">{r.title}</span>{r.check && <StateChip tone="accent">Independent check</StateChip>}{r.urgent && <StateChip tone="warn">{r.urgent}</StateChip>}</div>
      <p className="lead-plan-meta">{[r.who, r.stage && !(r.check && /^independent check$/i.test(r.stage)) ? r.stage : null, r.after].filter(Boolean).join(' · ')}</p>
      {r.ask && (r.ask.length <= SHORT_ASK ? <p className="lead-plan-ask">{r.ask}</p> : <details className="lead-plan-ask"><summary>What is asked</summary><p>{r.ask}</p></details>)}
    </li>)}</ol>}
    {others.length > 0 && <ul className="lead-plan-changes" aria-label="Other changes">{others.map((op, i) => <li key={i}>{describeOp(op)}</li>)}</ul>}
  </>;
}

/** The tickets a plan became, as they are now. */
function LiveTickets({projectId, name, work, tickets}: {projectId: string; name: string; work: ProjectWorkState & {capacity: NonNullable<ProjectWorkState['capacity']>}; tickets: ProjectTaskView[]}) {
  const {key} = useTicketKeys(projectId, name), c = work.capacity, all = work.tasks.items;
  const open = (t: ProjectTaskView) => openHub('task', t.id, {page: 'project', arg: projectId});
  const live = tickets.filter(t => t.state !== 'cancelled'), done = live.filter(t => t.state === 'verified').length;
  const named = (t: ProjectTaskView) => key(t) ?? `“${t.title}”`, next = nextStep(tickets, t => failedRun(t) !== null, c, named);
  return <>
    <div className="lead-plan-progress"><div className="hw-bar" role="progressbar" aria-label="Approved tickets" aria-valuemin={0} aria-valuemax={live.length} aria-valuenow={done}><span data-kind="verified" style={{width: live.length ? `${(100 * done / live.length).toFixed(1)}%` : '0%'}}/></div>
      <span>{done} of {live.length} approved</span></div>
    <ol className="lead-plan-list" aria-label="Tickets from this plan">{tickets.map(t => {
      const lost = c.lost.some(l => l.taskId === t.id), broke = failedRun(t), working = c.running.find(r => r.taskId === t.id && r.accepted), held = c.running.some(r => r.taskId === t.id);
      const state = lost ? 'needs-input' : broke ? 'failed' : held ? 'running' : t.state, result = broke ? null : handedIn(t), approver = t.state === 'verified' ? approverOf(t, work) : undefined;
      return <li key={t.id} data-state={state} data-check={t.request?.role === 'challenge' || undefined}>
        <div className="lead-plan-line"><button type="button" className="lead-plan-open" onClick={() => open(t)}>{key(t) && <span className="hw-key">{key(t)}</span>}<span className="lead-plan-title">{t.title}</span></button>
          <StateChip tone={TONE[state]}>{broke ? 'Did not finish' : t.state === 'verified' ? 'Approved' : LABEL[state]}</StateChip></div>
        <p className="lead-plan-meta">{[doerOf(t, c), t.request?.role === 'challenge' ? 'Independent check' : t.request?.stage, working ? 'working on it now' : null, approver ? `approved by ${approver}` : null].filter(Boolean).join(' · ')}</p>
        {broke ? <p className="lead-plan-why">{broke}</p> : whyWaiting(t, all, c, key).map(r => <p key={r} className="lead-plan-why">{r}</p>)}
        {result && result.lines.length > 0 && <div className="lead-plan-result"><span>{t.state === 'verified' ? 'Result' : 'Handed in, not approved yet'}</span><ul>{result.lines.map((l, i) => <li key={i}>{l}</li>)}{result.more > 0 && <li>and {result.more} more</li>}</ul></div>}
        {t.conflicts?.map(x => <p key={`${x.source}|${x.key}`} className="lead-plan-why">Findings disagree on {x.source}, {x.key}: {x.values.map(v => { const from = v.taskIds.map(id => all.find(a => a.id === id)).filter((a): a is ProjectTaskView => Boolean(a)); return `${v.value}${from.length ? ` (${from.map(named).join(', ')})` : ''}`; }).join(' or ')}</p>)}
      </li>;
    })}</ol>
    {next && <p className="lead-plan-next" role="status"><strong>Next:</strong> {next.text}{next.ticket && <> <button type="button" className="project-link" onClick={() => open(next.ticket!)}>Open {named(next.ticket)}</button></>}</p>}
    {!next && live.length > 0 && done === live.length && <p className="lead-plan-next" role="status"><strong>Done.</strong> A person approved every ticket. Ask the lead for the summary.</p>}
  </>;
}

/** One plan. `proposal` is the server's own copy; without it the plan can only be read. */
export function PlanView({projectId, name, work, proposal, planKey, written, state, onChanged, request}: {
  projectId: string; name: string; work: ProjectWorkState | null; proposal?: CoordinatorProposal; planKey: string; /** The block as the lead wrote it, for a plan the server does not list. */ written?: string; state: PlanState; onChanged: () => void; /** Shown where the conversation is not beside it. */ request?: string;
}): React.ReactElement {
  const apply = useGate('apply-plan', projectId), dismiss = useGate('dismiss-plan', projectId), reason = useId();
  const [busy, setBusy] = useState<'apply' | 'dismiss' | null>(null), [error, setError] = useState('');
  const hosted = isHosted(work), noun = hosted ? 'ticket' : 'task', parsed = proposal ? null : written ? parseCoordinatorBlocks(written)[0] : null;
  const ops = proposal?.ops ?? parsed?.ops ?? [], problem = proposal?.error ?? (state === 'invalid' ? 'It could not be read.' : null), tickets = hosted ? planTickets(work.tasks.items, planKey) : [];
  const settle = async (what: 'apply' | 'dismiss') => {
    setBusy(what); setError('');
    try { await invoke(`project.coordinator.${what}`, {projectId, key: planKey}); } catch (cause) { setError(words(cause)); } finally { setBusy(null); onChanged(); }
  };
  const [tone, label] = CHIP[state], summary = tickets.length ? plural(tickets.length, 'ticket') : planSummary(planRows(ops, {hosted, mine: apply.allowed, name: () => null}), ops.filter(op => op.op !== 'create').length, noun);
  return <section className="lead-plan" aria-label="Plan from the lead" data-state={state}>
    <header><ClipboardList size={15} aria-hidden="true"/><strong>Plan</strong>{summary && <span className="lead-plan-summary">{summary}</span>}<StateChip tone={tone}>{label}</StateChip></header>
    <div className="lead-plan-body">
      {request && <p className="lead-plan-request">For “{request}”</p>}
      {state === 'writing' ? <p className="lead-plan-note" role="status"><Hourglass size={13} aria-hidden="true"/>The lead is writing the plan…</p>
        : state === 'cut' ? <p className="lead-plan-note">The lead stopped in the middle of this plan, so there is nothing to apply. Ask it to send the plan again.</p>
        : state === 'invalid' ? <p className="lead-plan-note">{problem} Nothing was changed. Ask the lead to send the plan again.</p>
        : tickets.length && hosted ? <LiveTickets projectId={projectId} name={name} work={work} tickets={tickets}/>
        : <PlannedTickets ops={ops} work={work} hosted={hosted} mine={apply.allowed}/>}
      {tickets.length > 0 && ops.some(op => op.op !== 'create') && <ul className="lead-plan-changes" aria-label="Other changes">{ops.filter(op => op.op !== 'create').map((op, i) => <li key={i}>{describeOp(op)}</li>)}</ul>}
      {state === 'waiting' && <p className="lead-plan-note" role="status">You can decide as soon as the lead has finished its message.</p>}
      {state === 'old' && <p className="lead-plan-note">This plan is no longer open for a decision. Ask the lead for a new one.</p>}
      {state === 'dismissed' && <p className="lead-plan-note">Nothing was created.</p>}
      {state === 'applied' && !tickets.length && <p className="lead-plan-note">These changes were made. <button type="button" className="project-link" onClick={() => openProject(projectId)}>Open the project</button></p>}
      {state === 'pending' && hosted && work.capacity.budget?.reached && <p className="lead-plan-why">The monthly budget is used up. The tickets are created, but nothing starts until a person raises it.</p>}
      {state === 'pending' && hosted && work.capacity.runPaused && <p className="lead-plan-why">The project is paused. The tickets are created, but nothing starts until a person resumes it.</p>}
    </div>
    {state === 'pending' && <footer>
      <button type="button" className="settings-button" disabled={busy !== null} onClick={() => { if (apply.allowed) void settle('apply'); }} {...gatedProps(apply, reason)}><Check size={13} aria-hidden="true"/>{busy === 'apply' ? 'Applying…' : 'Apply plan'}</button>
      <button type="button" className="settings-button secondary" disabled={busy !== null} onClick={() => { if (dismiss.allowed) void settle('dismiss'); }} {...gatedProps(dismiss, reason)}><X size={13} aria-hidden="true"/>{busy === 'dismiss' ? 'Dismissing…' : 'Dismiss'}</button>
      {apply.allowed ? <span className="lead-plan-hint">Nothing starts until you apply it.</span> : <RoleReason gate={apply} id={reason}/>}
    </footer>}
    {error && <p className="field-error lead-plan-error" role="alert">{error}</p>}
  </section>;
}

/** Plans asked about again because the server did not list them, so each one costs one extra read however often it scrolls into view. */
const reread = new Set<string>();

/** A ```muster-tasks block in a message. Only the lead's own conversation has plans; anywhere else it stays the code it is. */
export default function LeadPlan({chatId, itemId, index, written, closed, code}: {chatId: string; itemId: string; index: number; written: string; closed: boolean; code: React.ReactElement}): React.ReactElement {
  const chat = useStoreSelector(s => s.snapshot?.chats.find(c => c.id === chatId)), projectId = chat?.projectId ?? '';
  const name = useStoreSelector(s => s.snapshot?.projects?.find(p => p.id === projectId)?.name ?? '');
  const {work, error, reload} = useProjectWork(projectId, Boolean(projectId));
  const key = `${itemId}:${index}`, running = BUSY.has(chat?.status ?? ''), proposal = work?.coordinator?.proposals?.find(p => p.key === key), tickets = work ? planTickets(work.tasks.items, key).length : 0;
  const missing = Boolean(work) && closed && !running && !proposal && !tickets && work!.coordinator?.chatId === chatId;
  const [asked, setAsked] = useState<ProjectWorkState | null>(null);
  useEffect(() => { if (missing && !reread.has(key)) { reread.add(key); setAsked(work); reload(); } }, [missing, key, work, reload]);
  if (!projectId || (work && work.coordinator?.chatId !== chatId)) return code;
  const state = planState({closed, running, ...(proposal ? {proposal} : {}), tickets, reread: Boolean(work) && reread.has(key) && asked !== work});
  return <>
    <PlanView projectId={projectId} name={name} work={work} {...(proposal ? {proposal} : {})} planKey={key} written={written} state={state} onChanged={reload}/>
    {error && <p className="field-error lead-plan-error" role="alert">{error} <button type="button" className="project-link" onClick={reload}>Try again</button></p>}
  </>;
}

/** The project's lead on its Dashboard: where the conversation starts, and the newest plan that waits for a decision. */
export function LeadPanel({projectId, name, work, archived, onOpenChat, onChanged}: {projectId: string; name: string; work: ProjectWorkState; archived: boolean; onOpenChat: (id: string) => void; onChanged: () => void}): React.ReactElement | null {
  const talk = useGate('talk-to-lead', projectId), reason = useId(), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const {chatId, proposals = []} = work.coordinator ?? {chatId: null}, open = proposals.filter(p => p.state === 'pending').sort((a, b) => b.createdAt.localeCompare(a.createdAt)), newest = open[0];
  // Reading an existing conversation needs no more than read access; starting it, or writing in it, does.
  const gate = chatId ? {allowed: true, reason: null} : talk;
  const go = async () => {
    setBusy(true); setError('');
    try { if (chatId && !talk.allowed) onOpenChat(chatId); else { const started = await invoke('project.coordinator.start', {projectId}); onOpenChat(started.chatId); onChanged(); } }
    catch (cause) { setError(words(cause)); } finally { setBusy(false); }
  };
  if (archived && !newest && !chatId) return null;
  return <section className="lead-panel ws-section" aria-label="The lead">
    <div className="lead-panel-head"><div><h3 className="ws-group-title">Lead</h3>
      <p className="lead-plan-meta">{newest ? `${open.length === 1 ? 'A plan waits' : `${open.length} plans wait`} for a decision, newest ${agoLabel(newest.createdAt)}.` : 'Say what you need. The lead splits it into tickets, hands them out and has the result checked. Nothing starts until a plan is applied.'}</p></div>
      {!archived && <button type="button" className={`settings-button${newest ? ' secondary' : ''}`} disabled={busy} onClick={() => { if (gate.allowed) void go(); }} {...gatedProps(gate, reason)}>{busy ? 'Opening…' : talk.allowed ? 'Talk to the lead' : 'Read the conversation'}</button>}</div>
    <RoleReason gate={gate} id={reason}/>
    {error && <p className="field-error" role="alert">{error}</p>}
    {newest && <PlanView projectId={projectId} name={name} work={work} proposal={newest} planKey={newest.key} state="pending" onChanged={onChanged} {...(newest.request ? {request: newest.request} : {})}/>}
  </section>;
}
