import {AgentPortrait} from './AgentPortrait';
/**
 * A task as a conversation between agents (#115, #123): each turn with its author ("CTO → Implementer A" when it
 * addresses someone), system cards between turns (Delegated, Handoff with the memory it carried, Needs you — answerable
 * here and in the Inbox — and Approval), a compact Receipt under every turn from the per-turn ledger, a composer
 * addressed to the owner with @-mentions, and the Properties panel (Work / Memory / Relationships / Execution / About).
 * Comments render with the app's own Markdown; the thread is virtualised.
 */
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowRight, ArrowUp, Brain, CircleHelp, FileText, GitBranch, PanelRight, ShieldCheck, Waypoints, X } from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LedgerEntry, PaperclipQuestion, ThreadCard, WorkspaceComment, WorkspaceMemory, WorkspacePriority, WorkspaceSnapshot, WorkspaceStatus, WorkspaceTaskDetail } from '../../shared/domains/paperclip-protocol';
import type { Vote } from '../../shared/domains/work-protocol';
import { buildPaperclipAnswer, PRIORITY_NAME, STATUS_LABEL, WORKSPACE_PRIORITIES, WORKSPACE_STATUSES } from '../../shared/domains/paperclip-protocol';
import { NAMES } from '../../shared/workspace-names';
import { invoke } from '../bridge';
import { TaskDelegation } from './TaskDelegation';
import { hubRoute, onTasksChanged } from '../hubStore';
import { agoLabel, exactTime } from '../relativeTime';
import { closeSettings, notifyError, notifySuccess, selectChat } from '../store';
import { ApprovalActions, LiveCount, Monogram, Receipt, RUN_STATE_LABEL, StateChip, TaskStatusIcon, duration, explainRunError, runTone } from './HubParts';
import { ApprovalCard } from './ApprovalCard';
import {richTabId} from '../../shared/rich-fence';
import {RichFence, TaskVisualContext, type TaskVisual} from './RichFence';
import { MessageBody } from './MessageBody';
import { PendingQuestion } from './PendingQuestion';
import { ServerDecision, ToolActionView } from './ServerDecision';
import { ResourceState } from './ResourceState';
import { Tip } from './Tooltip';
import { SkillFromTask } from './SkillStudio';
import { InteractionCard, NoticeRow, SuggestionCard, WorkedFold } from './AgentCards';
import { ServicesPanel } from './ServicesPanel';
import { GovernanceProperties, SecretRequestCard, StageCard, StopButton } from './TaskGovernance';
import { TaskDocuments, TaskGoalRow, TaskLabelsRow, TaskPullRequests, VoteButtons } from './WorkTask';
import { LabelChips } from './WorkParts';
import { CheckoutNotes, CheckoutProperties, WorkLocallyBar } from './CheckoutPanel';
import { OwnerPicker } from './OwnerPicker';
import { agentLabel, chipMentions, mentionMatches, ownerOptions } from '../ownerOptions';
import { useWorkLoad } from '../workHooks';
import {HostedFiles, useCanRemoveFiles} from './HostedFiles';
import {HostedTicketControl} from './HostedTicketControl';
import {TaskEvidence} from './TaskEvidence';
import {RoleReason} from './RoleReason';
import {roleGate} from '../roleReasons';
/** Why the reply box on a shared ticket is off: a worker does the ticket and a reviewer decides it; nothing is typed to it from here. */
const HOSTED_COMPOSER_NOTE = 'A worker on this server does this ticket and a reviewer accepts it or sends it back. There is nothing to type here.';
const STATUS_NOTE = roleGate('ticket-status', {orgRole: null, projectRole: null});

const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
import { foldEntries, handedIn, type Entry } from '../taskThreadModel';
import { serverName } from '../serverName';
/** "@Implementer A" or "@CTO" at the start of a message, or anywhere in it: who the turn is addressed to. */
export function addressed(body: string, names: readonly string[], self: string): string | null {
  const sorted = [...names].sort((a, b) => b.length - a.length);
  for (const name of sorted) if (name !== self && new RegExp(`(^|\\s)@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(body)) return name;
  return null;
}

export function TaskView({ taskId, snapshot, onOpenTask, onOpenAgent, onOpenRun }: { taskId: string; snapshot: WorkspaceSnapshot; onOpenTask: (id: string) => void; onOpenAgent: (id: string) => void; onOpenRun?: (id: string) => void }): React.ReactElement {
  const [detail, setDetail] = useState<WorkspaceTaskDetail | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [propertiesOpen, setPropertiesOpen] = useState(true);
  const [visual,setVisual]=useState<TaskVisual|null>(null);
  const previousFocus=useRef<HTMLElement|null>(null);
  const showVisual=useCallback((item:TaskVisual)=>{
    previousFocus.current=document.activeElement as HTMLElement|null;
    setVisual(item);
  },[]);
  const dismissVisual=()=>{
    setVisual(null);
    requestAnimationFrame(()=>previousFocus.current?.focus({preventScroll:true}));
  };
  // `]` shows or hides the properties (C3).
  useEffect(() => { const on = () => setPropertiesOpen(v => !v); window.addEventListener('muster:toggle-properties', on); return () => window.removeEventListener('muster:toggle-properties', on); }, []);
  const summary = snapshot.tasks.find(t => t.id === taskId || t.key === taskId);
  const marker = summary ? `${summary.updatedAt}:${summary.status}:${summary.live}` : '';
  useEffect(() => {
    let live = true;
    setError('');
    invoke('paperclip.task', { id: taskId }).then(d => { if (live) setDetail(d); }, e => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [taskId, tick, marker]);
  useEffect(() => onTasksChanged(ids => { if (ids.includes(taskId) || (detail && ids.includes(detail.task.id))) setTick(n => n + 1); }), [taskId, detail?.task.id]);
  const projectId = detail?.task.source === 'local' ? detail.task.projectId : null;
  const votes = useWorkLoad(projectId, ['votes'], () => projectId ? invoke('work.votes.list', { projectId, taskId: detail!.task.id }).then(r => r.votes) : Promise.resolve([]), [detail?.task.id, projectId]);
  if (error && !detail) return <ResourceState kind="error" message="This task could not be loaded." detail={error} onRetry={() => setTick(n => n + 1)}/>;
  if (!detail) return <ResourceState kind="loading" label="Loading task" rows={5}/>;
  return <div className={`ws-task${visual?' has-evidence':propertiesOpen ? ' has-properties' : ''}`}>
    <TaskVisualContext.Provider value={showVisual}>
    <Thread detail={detail} snapshot={snapshot} onChanged={() => setTick(n => n + 1)} onOpenTask={onOpenTask} onOpenAgent={onOpenAgent} propertiesOpen={propertiesOpen} onToggleProperties={() => setPropertiesOpen(v => !v)} votes={votes.data ?? []} onVotesChanged={votes.reload}/>
    </TaskVisualContext.Provider>
    {visual && <aside className="ws-evidence" aria-label="Task evidence" onKeyDown={e=>{if(e.key==='Escape'&&!e.defaultPrevented){e.stopPropagation();dismissVisual();}}}>
      <header><button type="button" autoFocus className="ws-link" onClick={dismissVisual}>Back to {detail.task.key}</button>
        <button type="button" className="icon-button" aria-label="Close evidence" onClick={dismissVisual}><X size={16}/></button>
      </header>
      <RichFence key={richTabId(visual.kind,visual.source)} {...visual} variant="tab"/>
    </aside>}
    {propertiesOpen && !visual && <Properties detail={detail} snapshot={snapshot} onOpenTask={onOpenTask} onOpenAgent={onOpenAgent} onOpenRun={onOpenRun} onClose={() => setPropertiesOpen(false)} onChanged={() => setTick(n => n + 1)} votes={votes.data ?? []} onVotesChanged={votes.reload}/>}
  </div>;
}

function Thread({ detail, snapshot, onChanged, onOpenTask, onOpenAgent, propertiesOpen, onToggleProperties, votes, onVotesChanged }: { detail: WorkspaceTaskDetail; snapshot: WorkspaceSnapshot; onChanged: () => void; onOpenTask: (id: string) => void; onOpenAgent: (id: string) => void; propertiesOpen: boolean; onToggleProperties: () => void; votes: readonly Vote[]; onVotesChanged: () => void }): React.ReactElement {
  const { task } = detail;
  const agentByName = useMemo(() => new Map(snapshot.agents.map(a => [a.name, a.id])), [snapshot.agents]);
  // Each agent turn's Receipt sits under the message that turn wrote; turns that wrote no message get a row of their own.
  const entries = useMemo<Entry[]>(() => {
    const byRun = new Map(detail.receipts.map(r => [r.runId, r])), used = new Set<string>(), names = detail.mentionable.map(m => m.name);
    const turns: Entry[] = [
      ...(detail.description.trim() ? [{ kind: 'turn' as const, id: 'description', at: task.createdAt, comment: { id: 'description', author: { kind: 'user' as const, id: null, label: task.origin ?? 'You' }, body: detail.description, createdAt: task.createdAt }, to: task.assigneeLabel, receipt: null }] : []),
      ...detail.comments.map(c => { const receipt = c.runId ? byRun.get(c.runId) ?? null : null; if (receipt) used.add(receipt.runId); return { kind: 'turn' as const, id: c.id, at: c.createdAt, comment: c, to: addressed(c.body, names, c.author.label), receipt }; }),
      ...detail.receipts.filter(r => !used.has(r.runId)).map(r => ({ kind: 'turn' as const, id: `turn:${r.runId}`, at: r.endedAt, comment: { id: `turn:${r.runId}`, author: { kind: 'agent' as const, id: null, label: r.agent }, body: '', createdAt: r.endedAt }, to: null, receipt: r })),
    ];
    const cards: Entry[] = detail.cards.map(card => ({ kind: 'card', id: card.id, at: card.at, card }));
    return foldEntries([...turns, ...cards].sort((a, b) => a.id === 'description' ? -1 : b.id === 'description' ? 1 : a.at.localeCompare(b.at)));
  }, [detail, task.origin, task.createdAt, task.assigneeLabel]);
  const canRemove = useCanRemoveFiles(task.projectId, !!task.hosted && detail.comments.some(c => c.files?.some(f => f.state === 'stored')));
  const scroller = useRef<HTMLDivElement>(null);
  // Keyed by entry id so a refetch that inserts or reorders entries never reuses another entry's measured height.
  const virtualizer = useVirtualizer({ count: entries.length, getScrollElement: () => scroller.current, estimateSize: i => entries[i]?.kind === 'card' ? 64 : entries[i]?.kind === 'fold' || entries[i]?.kind === 'notice' ? 32 : entries[i]?.kind === 'turn' && !entries[i].comment.body && !handedIn(entries[i].comment) ? 72 : 160, getItemKey: i => entries[i]?.id ?? i, overscan: 4 });
  const [atEnd, setAtEnd] = useState(true);
  const first = useRef(true);
  // Open at the newest message; follow new ones only while already at the end.
  useLayoutEffect(() => {
    if(!entries.length || (!first.current&&!atEnd))return;
    const route=hubRoute();
    const request=first.current&&route.arg===task.id?route.requestId:undefined;
    const target=request?entries.findIndex(entry=>entry.id==='needs:'+request):-1;
    virtualizer.scrollToIndex(target>=0?target:entries.length-1,{align:target>=0?'center':'end'});
    first.current=false;
  },[entries.length]);
  const onScroll = useCallback(() => { const el = scroller.current; if (el) setAtEnd(el.scrollHeight - el.scrollTop - el.clientHeight < 80); }, []);
  const who = (name: string | null) => { const id = name ? agentByName.get(name) : undefined; return id ? <button type="button" className="ws-name-link" onClick={() => onOpenAgent(id)}>{name}</button> : <span>{name ?? 'Someone'}</span>; };
  return <section className="ws-thread" aria-label={`${task.key} conversation`}>
    <div className="ws-thread-head">
      <TaskStatusIcon status={task.status} size={16}/><h1 className="ws-thread-title">{task.title}</h1><span className="ws-key">{task.key}</span><LabelChips labels={task.labels}/>{task.live && <LiveCount count={1}/>}{task.removedInPaperclip && <StateChip tone="warn">Removed in {serverName()}</StateChip>}{detail.governance?.hold && <StateChip tone={detail.governance.hold.mode === 'cancel' ? 'danger' : 'warn'}>{detail.governance.hold.mode === 'cancel' ? 'Cancelled with parent' : 'On hold'}</StateChip>}
      {task.source === 'paperclip' && <span className="ws-source">{serverName()}</span>}
      <WorkLocallyBar detail={detail}/>
      {task.hosted && detail.hostedControl?.canControl && <HostedTicketControl task={task} onChanged={onChanged}/>}
      {task.source==='local' && !task.hosted && task.projectId && !task.live && task.status!=='done' && task.status!=='cancelled' &&
        <TaskDelegation projectId={task.projectId} taskId={task.id} snapshot={snapshot} onChanged={onChanged}/>}
      {!propertiesOpen && <Tip label="Show properties"><button type="button" className="icon-button ws-thread-toggle" aria-label="Show properties" onClick={onToggleProperties}><PanelRight size={15}/></button></Tip>}
    </div>
    <CheckoutNotes detail={detail}/>
    <div ref={scroller} className="ws-thread-scroll" onScroll={onScroll} role="log" aria-label="Messages">
      {entries.length === 0 ? <ResourceState kind="empty" message="No messages yet. Write to the owner below."/> : <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map(item => { const e = entries[item.index]; return <div key={e.id} data-index={item.index} ref={virtualizer.measureElement} className="ws-thread-item" style={{ transform: `translateY(${item.start}px)` }}>
          {e.kind === 'fold' ? <WorkedFold receipts={e.receipts} at={e.at}/> : e.kind === 'notice' ? <NoticeRow text={e.text} at={e.at}/>
          : e.kind === 'card' ? <Card card={e.card} taskId={task.id} projectId={task.projectId ?? ''} hosted={!!task.hosted} who={who} onOpenTask={onOpenTask} onChanged={onChanged}/>
            : <article className={`ws-message${e.comment.body || handedIn(e.comment) ? '' : ' is-quiet'}`} aria-label={`${e.comment.author.label}${e.to ? ` to ${e.to}` : ''}, ${agoLabel(e.at)}`}>
                <header className="ws-message-head"> {e.comment.author.kind==='agent'&&e.comment.author.id?<button type="button" className="icon-button" aria-label={'Open agent '+e.comment.author.label} onClick={()=>onOpenAgent(e.comment.author.id!)}>
                <AgentPortrait name={e.comment.author.label} avatar={snapshot.agents.find(a=>a.id===e.comment.author.id)?.avatar} size={24}/>
              </button>:<Monogram name={e.comment.author.label} kind={e.comment.author.kind}/>}
                  <span className="ws-message-author">{who(e.comment.author.label)}{e.to && <><ArrowRight size={12} className="ws-message-arrow" aria-hidden="true"/>{who(e.to)}</>}</span>
                  {!e.comment.body && !handedIn(e.comment) && <span className="ws-message-turn">{task.hosted ? 'finished an attempt' : 'ran a turn'}</span>}
                  <time className="ws-message-time" dateTime={e.at} title={exactTime(e.at)}>{new Date(e.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} · {agoLabel(e.at)}</time>
                  {task.source === 'local' && !task.hosted && task.projectId && e.comment.author.kind === 'agent' && e.comment.body && <VoteButtons projectId={task.projectId} taskId={task.id} subject="message" subjectId={e.comment.id} excerpt={e.comment.body.slice(0, 200)} votes={votes} onChanged={onVotesChanged}/>}</header>
                {e.comment.body && <div className="ws-message-body"><MessageBody text={e.comment.body}
                  reports={task.source==='local' && e.comment.author.kind==='agent' && !!e.comment.runChatId && detail.runs.some(run=>run.chatId===e.comment.runChatId && run.source==='local')}/></div>}
                {!!e.comment.findings?.length && <div className="ws-findings"><table aria-label={`What ${e.comment.author.label} found`}><thead><tr><th scope="col">Source</th><th scope="col">What</th><th scope="col">Value</th></tr></thead>
                  <tbody>{e.comment.findings.map((f, i) => <tr key={i}><td>{f.source}</td><td>{f.key}</td><td>{f.value}</td></tr>)}</tbody></table></div>}
                {!!e.comment.files?.length && <HostedFiles files={e.comment.files} title={e.comment.author.label} projectId={task.projectId ?? ''} canRemove={canRemove} onRemoved={onChanged}/>}
                {e.receipt && <Receipt entry={e.receipt}/>}
              </article>}
        </div>; })}
      </div>}
    </div>
    {!atEnd && entries.length > 1 && <button type="button" className="icon-button ws-jump" aria-label="Jump to latest" onClick={() => virtualizer.scrollToIndex(entries.length - 1, { align: 'end' })}><ArrowDown size={15}/></button>}
    <Composer detail={detail} snapshot={snapshot} onSent={onChanged}/>
  </section>;
}

/** System cards between turns, built from the app's card and chip styles. */
function Card({ card, taskId, projectId, hosted, who, onOpenTask, onChanged }: { card: ThreadCard; taskId: string; projectId: string; hosted: boolean; who: (name: string | null) => React.ReactNode; onOpenTask: (id: string) => void; onChanged: () => void }): React.ReactElement {
  if (card.kind === 'delegated') return <div className="ws-card-sys" data-kind="delegated">
    <GitBranch size={14} aria-hidden="true"/><span className="ws-card-sys-text"><strong>Delegated</strong> {who(card.from)}<ArrowRight size={12} aria-hidden="true" className="ws-message-arrow"/>{who(card.to)} · <button type="button" className="ws-link" onClick={() => onOpenTask(card.taskId)}>{card.key}</button> {card.title}</span>
    <time className="ws-message-time" title={exactTime(card.at)}>{agoLabel(card.at)}</time>
  </div>;
  if (card.kind === 'handoff') return <div className="ws-card-sys" data-kind="handoff">
    <Waypoints size={14} aria-hidden="true"/><span className="ws-card-sys-text"><strong>Handoff</strong> {who(card.from)}<ArrowRight size={12} aria-hidden="true" className="ws-message-arrow"/>{who(card.to)} · {card.summary}</span>
    <time className="ws-message-time" title={exactTime(card.at)}>{agoLabel(card.at)}</time>
    <div className="ws-card-memory"><span className="ws-card-memory-head"><Brain size={12} aria-hidden="true"/>{card.memory.length ? `Memory carried · ${card.memory.length} ${card.memory.length === 1 ? 'note' : 'notes'}` : 'No Muster memory matched this hand-off yet'}</span>
      {card.memory.map((m, i) => <p key={i} className="ws-card-memory-note">{m.text}<span className="ws-faint"> · {m.source}</span></p>)}</div>
  </div>;
  if (card.kind === 'approval') return <div className="ws-card-sys" data-kind="approval"><ShieldCheck size={14} aria-hidden="true"/><span className="ws-card-sys-text"><strong>Approval</strong> {card.title}{card.requestedBy ? <span className="ws-faint"> · asked by {who(card.requestedBy)}</span> : null}</span><StateChip tone={card.status === 'approved' ? 'ok' : card.status === 'rejected' ? 'danger' : 'accent'}>{card.status.replace('_', ' ')}</StateChip>
    {card.detail && card.approvalId && <p className="ws-card-prompt">{card.detail}</p>}
    {card.approvalId && <ApprovalActions approvalId={card.approvalId} verbs={card.verbs} onDecided={onChanged}/>}</div>;
  if (card.kind === 'document') return <DocumentCard card={card}/>;
  if (card.kind === 'workproduct') return <div className="ws-card-sys" data-kind="workproduct"><GitBranch size={14} aria-hidden="true"/><span className="ws-card-sys-text"><strong>{card.type.replace(/_/g, ' ')}</strong> {card.url ? <a className="ws-link" href={card.url} onClick={e => { e.preventDefault(); void invoke('link.open', { url: card.url! }).catch(notifyError); }}>{card.title}</a> : card.title}{card.provider ? <span className="ws-faint"> · {card.provider}</span> : null}{card.summary ? <span className="ws-faint"> · {card.summary}</span> : null}</span>{card.status && <StateChip tone={card.status === 'approved' || card.status === 'merged' ? 'ok' : card.status === 'failed' ? 'danger' : 'accent'}>{card.status.replace(/_/g, ' ')}</StateChip>}</div>;
  if (card.kind === 'secret') return <SecretRequestCard proposal={card.proposal} secureStorage={card.secureStorage} projectId={projectId} onChanged={onChanged}/>;
  if (card.kind === 'ask') return <InteractionCard interaction={card.interaction} projectId={projectId} onChanged={onChanged}/>;
  if (card.kind === 'suggestion') return <SuggestionCard suggestion={card.suggestion} projectId={projectId} onChanged={onChanged}/>;
  if (card.kind === 'stage') return <StageCard stage={card.stage} taskId={taskId} projectId={projectId} hosted={hosted} onChanged={onChanged}/>;
  return <div className="ws-card-sys" data-kind="needs" data-status={card.status}>
    <CircleHelp size={14} aria-hidden="true"/><span className="ws-card-sys-text"><strong>{card.status === 'pending' ? 'Needs you' : card.status === 'failed' ? 'Did not go through' : 'Decision'}</strong>{card.from ? <> · {who(card.from)} asks</> : null}</span>
    <time className="ws-message-time" title={exactTime(card.at)}>{agoLabel(card.at)}</time>
    {!card.pending && !card.questions?.length && <p className="ws-card-prompt">{card.prompt}</p>}
    {card.detail && card.status === 'pending' && <details className="ws-card-detail"><summary>Details</summary><MessageBody text={card.detail}/></details>}
    {card.tool && card.status !== 'pending' && <ToolActionView tool={card.tool}/>}
    {card.status !== 'pending' ? <p className="ws-faint ws-card-resolution" data-status={card.status}>{card.status === 'failed' ? <><StateChip tone="danger">Failed</StateChip> </> : null}{card.status === 'cancelled' ? card.resolution ?? 'Withdrawn.' : card.resolution ?? (card.status === 'failed' ? 'This did not go through.' : 'Answered.')}</p>
      : card.questions?.length && card.interactionId ? <PaperclipQuestions taskId={taskId} interactionId={card.interactionId} questions={card.questions} submitLabel={card.submitLabel ?? null} onChanged={onChanged}/>
      : card.pending ? (card.pending.kind === 'question' ? <PendingQuestion item={card.pending}/> : <ApprovalCard item={card.pending}/>)
      : card.chatId ? <p className="ws-faint ws-card-resolution">Answer it in <button type="button" className="ws-link" onClick={() => { void selectChat(card.chatId!); closeSettings(); }}>the run chat</button>.</p>
      : card.interactionId ? <ServerDecision card={card} taskId={taskId} onChanged={onChanged}/>
      : <p className="ws-faint ws-card-resolution">Answer it by replying below.</p>}
    {card.notice && <p className="ws-faint ws-card-resolution" role="status" data-kind="resume">{card.notice}</p>}
  </div>;
}

/** A task document; a plan is the document with key `plan`. Its latest body (with the app's Markdown) and the revision history. */
function DocumentCard({ card }: { card: Extract<ThreadCard, { kind: 'document' }> }): React.ReactElement {
  const plan = card.key === 'plan';
  return <div className="ws-card-sys" data-kind="document" data-plan={plan ? 'true' : undefined}>
    <FileText size={14} aria-hidden="true"/><span className="ws-card-sys-text"><strong>{plan ? 'Plan' : 'Document'}</strong> {card.title}<span className="ws-faint"> · revision {card.revision}</span></span>
    <time className="ws-message-time" title={exactTime(card.at)}>{agoLabel(card.at)}</time>
    <details className="ws-card-detail" open={plan}><summary>{plan ? 'Plan' : 'Contents'}</summary>{card.format === 'markdown' ? <MessageBody text={card.body}/> : <pre>{card.body}</pre>}</details>
    {card.revisions.length > 1 && <details className="ws-card-detail"><summary>{card.revisions.length} revisions</summary><ol className="ws-revisions">{card.revisions.map(r => <li key={r.number}>Revision {r.number}{r.summary ? ` · ${r.summary}` : ''}<span className="ws-faint">{r.by ? ` · ${r.by}` : ''}{r.at ? ` · ${agoLabel(r.at)}` : ''}</span></li>)}</ol></details>}
  </div>;
}

/** A Paperclip question set, answered in place through Paperclip's respond endpoint (only when you press Send). Same
 *  markup and styles as a Muster run's question card. */
function PaperclipQuestions({ taskId, interactionId, questions, submitLabel, onChanged }: { taskId: string; interactionId: string; questions: PaperclipQuestion[]; submitLabel: string | null; onChanged: () => void }): React.ReactElement {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  // "Other" is a choice of its own; a question with no options is only the text field.
  const [otherOn, setOtherOn] = useState<Record<string, boolean>>({});
  const otherField = useRef<Record<string, HTMLInputElement | null>>({});
  const [busy, setBusy] = useState(false);
  const otherShown = (q: PaperclipQuestion) => q.allowOther && (q.options.length === 0 || otherOn[q.id] === true);
  const answered = (q: PaperclipQuestion) => (picked[q.id]?.length ?? 0) > 0 || (otherShown(q) && Boolean(other[q.id]?.trim()));
  // A question marked optional may stay empty; it is then left out of the answer.
  const satisfied = (q: PaperclipQuestion) => q.required === false || answered(q);
  const chooseOther = (q: PaperclipQuestion, on: boolean) => {
    setOtherOn(current => ({ ...current, [q.id]: on }));
    if (on && !q.multi) setPicked(current => ({ ...current, [q.id]: [] }));
    if (on) setTimeout(() => otherField.current[q.id]?.focus(), 0);
  };
  const send = async () => {
    if (busy || !questions.every(satisfied) || !questions.some(answered)) return;
    setBusy(true);
    try {
      await invoke('paperclip.interaction.respond', { taskId, interactionId, accept: true, answers: questions.filter(answered).map(q => buildPaperclipAnswer(q, picked[q.id] ?? [], otherShown(q) ? other[q.id] ?? '' : '')) });
      notifySuccess('Answer sent.'); onChanged();
    } catch (cause) { notifyError(cause); setBusy(false); }
  };
  return <section className="pending-question" aria-label="Questions">
    {questions.map(q => <fieldset key={q.id} disabled={busy}>
      <p>{q.prompt}{q.required === false ? <span className="ws-faint"> (optional)</span> : null}</p>
      {q.helpText && <p className="ws-faint">{q.helpText}</p>}
      {q.options.map(option => { const on = picked[q.id]?.includes(option.id) ?? false; return <label key={option.id} className="pending-question-option"><input type={q.multi ? 'checkbox' : 'radio'} name={`${interactionId}:${q.id}`} checked={on} onChange={() => { setPicked(current => ({ ...current, [q.id]: q.multi ? (on ? (current[q.id] ?? []).filter(x => x !== option.id) : [...(current[q.id] ?? []), option.id]) : [option.id] })); if (!q.multi) setOtherOn(current => ({ ...current, [q.id]: false })); }}/> <span>{option.label}{option.description && <small>{option.description}</small>}</span></label>; })}
      {q.allowOther && q.options.length > 0 && <label className="pending-question-option"><input type={q.multi ? 'checkbox' : 'radio'} name={`${interactionId}:${q.id}`} checked={otherOn[q.id] === true} onChange={() => chooseOther(q, !(otherOn[q.id] === true))}/> <span>Other</span></label>}
      {otherShown(q) && <label className="pending-question-custom">{q.options.length ? 'Other answer' : 'Your answer'}<input type="text" ref={el => { otherField.current[q.id] = el; }} value={other[q.id] ?? ''} onChange={e => setOther(current => ({ ...current, [q.id]: e.target.value }))} placeholder="Type your own answer"/></label>}
    </fieldset>)}
    <div className="pending-question-actions"><button type="button" className="pending-question-submit" disabled={busy || !questions.every(satisfied) || !questions.some(answered)} onClick={() => void send()}>{busy ? 'Sending…' : submitLabel ?? 'Send answer'}</button></div>
  </section>;
}

function Composer({ detail, snapshot, onSent }: { detail: WorkspaceTaskDetail; snapshot: WorkspaceSnapshot; onSent: () => void }): React.ReactElement {
  const stoppable = detail.task.source === 'local' && detail.task.live && Boolean(detail.task.projectId);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [mention, setMention] = useState<{ query: string; start: number } | null>(null);
  const [mode, setMode] = useState<'message' | 'note'>('message');
  const field = useRef<HTMLTextAreaElement>(null);
  const draftId = useRef<string | null>(null);
  const local = detail.task.source === 'local' && Boolean(detail.task.projectId);
  const owners = local ? snapshot.agents.filter(a => a.source === 'local' && a.projectId === detail.task.projectId && a.memberId && a.memberId !== 'agent' && a.status !== 'pending' && a.status !== 'terminated') : [];
  // An @-mention of an agent that does not own the task offers to hand the task over: only the owner runs it.
  const mentioned = local ? addressed(text, owners.map(a => a.name), detail.addressee?.label ?? '') : null;
  const target = mentioned ? owners.find(a => a.name === mentioned) : undefined;
  const assign = async (agentId: string) => {
    const memberId = agentId.startsWith('member:') ? agentId.slice(7) : agentId;
    setBusy(true);
    try {
      const cur = await invoke('project.tasks.get', { projectId: detail.task.projectId!, id: detail.task.id });
      await invoke('project.tasks.edit', { projectId: detail.task.projectId!, id: detail.task.id, revision: cur.revision, patch: { owner: { kind: 'agent', id: memberId } } });
      notifySuccess(`${owners.find(a => a.id === agentId)?.name ?? 'The agent'} now owns this task.`); onSent();
    } catch (cause) { notifyError(cause); } finally { setBusy(false); }
  };
  const to = detail.addressee?.label;
  const disabled = !!detail.task.hosted || (detail.task.source === 'local' && !detail.addressee);
  const server = detail.task.source === 'paperclip' && !detail.task.hosted;
  // People first when the query matches, then agents; a server comment turns the typed @Name into the chip Paperclip's own composer writes.
  const matches = mention ? mentionMatches(detail.mentionable, mention.query) : [];
  const people = snapshot.people ?? [];
  const serverOwners = server ? ownerOptions({ agents: snapshot.agents.filter(a => a.source === 'paperclip' && a.status !== 'terminated'), people, noneLabel: null, selected: detail.task.assigneeId }) : [];
  const mentionedOwner = server ? (() => { const name = addressed(text, detail.mentionable.map(m => m.name), detail.addressee?.label ?? ''); const m = name ? detail.mentionable.find(x => x.name === name) : undefined; return m ? { value: m.kind === 'user' ? `user:${m.id}` : m.id, name: m.name } : null; })() : null;
  const assignServer = async (value: string, name: string) => { setBusy(true); try { await invoke('paperclip.task.update', { taskId: detail.task.id, assigneeId: value }); notifySuccess(`${name} now has this task.`); onSent(); } catch (cause) { notifyError(cause); } finally { setBusy(false); } };
  const send = async () => {
    const body = text.trim();
    if (!body || busy || disabled) return;
    setBusy(true);
    try {
      if (local && mode === 'note') await invoke('project.tasks.note', { projectId: detail.task.projectId!, id: detail.task.id, text: body });
      else {
        // One id per draft: if the send times out and you press Send again, the server keeps one comment. Editing the text makes a new draft.
        const clientRequestId = draftId.current ??= crypto.randomUUID();
        await invoke('paperclip.comment', { taskId: detail.task.id, body: server ? chipMentions(body, detail.mentionable) : body, clientRequestId });
      }
      draftId.current = null; setText(''); onSent();
    }
    catch (cause) { notifyError(cause); } finally { setBusy(false); requestAnimationFrame(() => field.current?.focus()); }
  };
  const onChange = (value: string, caret: number) => {
    if (value !== text) draftId.current = null;
    setText(value);
    const before = value.slice(0, caret), at = /(^|\s)@([\p{L}\p{N} ]{0,24})$/u.exec(before);
    setMention(at ? { query: at[2], start: caret - at[2].length - 1 } : null);
  };
  const pick = (name: string) => { if (!mention) return; const next = `${text.slice(0, mention.start)}@${name} ${text.slice(mention.start + mention.query.length + 1)}`; setText(next); setMention(null); requestAnimationFrame(() => field.current?.focus()); };
  // Why the composer is off, said once and pointed at by both controls, so Comment and Send each carry the reason as a tooltip too.
  const why = disabled ? detail.composerNote ?? (detail.task.hosted ? HOSTED_COMPOSER_NOTE : '') : '';
  const whyId = why ? `ws-composer-why-${detail.task.id}` : undefined;
  return <form className="ws-composer" onSubmit={e => { e.preventDefault(); void send(); }}>
    {whyId && <span id={whyId} className="visually-hidden">{why}</span>}
    {matches.length > 0 && <ul className="ws-mentions ui-menu" role="listbox" aria-label="Mention a person or agent">{matches.map(m => <li key={`${m.kind ?? 'agent'}:${m.id}`}><button type="button" role="option" aria-selected={false} onMouseDown={e => { e.preventDefault(); pick(m.name); }}><Monogram name={m.name}/>{m.name}{server && <small className="ws-mention-kind">{m.kind === 'user' ? 'Person' : 'Agent'}</small>}</button></li>)}</ul>}
    <textarea ref={field} rows={2} value={text} disabled={busy || disabled} aria-label={to ? `Message ${to}` : 'Comment'} title={why || undefined} aria-describedby={whyId} placeholder={disabled ? why : to ? `Message ${to}, or @-mention ${server ? 'someone' : 'an agent'}…` : `Comment, or @-mention ${server ? 'someone' : 'an agent'}…`}
      onChange={e => onChange(e.target.value, e.target.selectionStart)} onKeyDown={e => {
        if (matches.length && (e.key === 'Tab' || e.key === 'Enter')) { e.preventDefault(); pick(matches[0].name); return; }
        if (e.key === 'Escape' && mention) { e.preventDefault(); setMention(null); return; }
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
      }}/>
    <div className="ws-composer-foot">
      {local && !detail.task.hosted && <div className="task-toggle ws-composer-mode" role="radiogroup" aria-label="What this is">{(['message', 'note'] as const).map(m => <Tip key={m} label={m === 'message' ? 'Delivered to the owner’s next turn; wakes it if it is set to wake on comments' : 'For the people on this task: written in the thread, never sent to the agent'}><button type="button" role="radio" aria-checked={mode === m} className="ws-filter" aria-pressed={mode === m} onClick={() => setMode(m)}>{m === 'message' ? 'Message' : 'Note'}</button></Tip>)}</div>}
      {local && owners.length > 1 && <select className="ws-select is-bare ws-composer-owner" aria-label="Assign to" value={owners.find(a => a.id === detail.task.assigneeId)?.id ?? ''} disabled={busy} onChange={e => e.target.value && void assign(e.target.value)}><option value="" disabled>Assign to…</option>{owners.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
      {server && serverOwners.length > 1 && <OwnerPicker label="Assign to" value={detail.task.assigneeId ?? ''} disabled={busy} bare options={serverOwners} onChange={value => void assignServer(value, serverOwners.find(o => o.value === value)?.label ?? 'They')}/>}
      {target && target.id !== detail.task.assigneeId && <button type="button" className="settings-button secondary ws-composer-hand" disabled={busy} onClick={() => void assign(target.id)}>Hand this to {target.name}</button>}
      {mentionedOwner && mentionedOwner.value !== detail.task.assigneeId && <button type="button" className="settings-button secondary ws-composer-hand" disabled={busy} onClick={() => void assignServer(mentionedOwner.value, mentionedOwner.name)}>Hand this to {mentionedOwner.name}</button>}
      <span className="ws-composer-note">{to ? <><Monogram name={to}/>{to}</> : null}{detail.composerNote && !disabled ? <span className="ws-faint">{to ? ' · ' : ''}{detail.composerNote}</span> : null}</span>
      {stoppable && <StopButton taskId={detail.task.id} projectId={detail.task.projectId!} onChanged={onSent}/>}
      <Tip label="Send (Enter)" disabledReason={why || null}><button type="submit" className="ws-send" aria-label="Send" aria-describedby={whyId} disabled={!text.trim() || busy || disabled}><ArrowUp size={15}/></button></Tip>
    </div>
  </form>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }): React.ReactElement {
  return <div className="ws-prop"><dt>{label}</dt><dd>{children}</dd></div>;
}

function Properties({ detail, snapshot, onOpenTask, onOpenAgent, onOpenRun, onClose, onChanged, votes, onVotesChanged }: { detail: WorkspaceTaskDetail; snapshot: WorkspaceSnapshot; onOpenTask: (id: string) => void; onOpenAgent: (id: string) => void; onOpenRun?: (id: string) => void; onClose: () => void; onChanged: () => void; votes: readonly Vote[]; onVotesChanged: () => void }): React.ReactElement {
  const { task } = detail;
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'properties' | 'runs' | 'activity' | 'services'>('properties');
  const byId = new Map(snapshot.tasks.map(t => [t.id, t]));
  const project = snapshot.projects.find(p => p.id === task.projectId);
  const goal = snapshot.goals.find(g => g.id === task.goalId);
  const link = (id: string) => { const t = byId.get(id); return t ? <button key={id} type="button" className="ws-chip-link" onClick={() => onOpenTask(id)}><TaskStatusIcon status={t.status} size={12}/>{t.key}</button> : null; };
  const setStatus = async (status: WorkspaceStatus) => {
    if (status === task.status) return;
    setBusy(true);
    try { await invoke('paperclip.task.update', { taskId: task.id, status }); onChanged(); } catch (cause) { notifyError(cause); } finally { setBusy(false); }
  };
  // Priority and assignee are Paperclip's to change from here (a linked task); a Muster task keeps them in its project's list.
  const update = async (changes: { priority?: WorkspacePriority; assigneeId?: string | null }) => {
    setBusy(true);
    try { await invoke('paperclip.task.update', { taskId: task.id, ...changes }); onChanged(); } catch (cause) { notifyError(cause); } finally { setBusy(false); }
  };
  const editable = task.source === 'paperclip' && !task.hosted;
  const assignable = snapshot.agents.filter(a => a.source === 'paperclip' && (a.status !== 'terminated' || a.id === task.assigneeId));
  const lastRun = detail.runs[0];
  const ellipsis = (text: string) => <span className="ws-inline" title={text}><span className="ws-ellipsis">{text}</span></span>;
  return <aside className="ws-properties" aria-label="Properties">
    <header className="ws-properties-head"><h2>Properties</h2><Tip label="Hide properties"><button type="button" className="icon-button" aria-label="Hide properties" onClick={onClose}><X size={15}/></button></Tip></header>
    <div className="ws-filters ws-prop-tabs" role="tablist" aria-label="Task side panel">{(['properties', ...(task.hosted ? [] : ['runs' as const]), 'activity', ...(task.source === 'local' && !task.hosted && task.projectId ? ['services' as const] : [])] as const).map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className="ws-filter" aria-pressed={tab === t} onClick={() => setTab(t)}>{t === 'properties' ? 'Properties' : t === 'runs' ? `Runs${detail.runs.length ? ` ${detail.runs.length}` : ''}` : t === 'activity' ? 'Activity' : 'Services'}</button>)}</div>
    {tab === 'runs' && <div className="ws-properties-scroll"><TaskRuns detail={detail} onOpenRun={onOpenRun}/></div>}
    {tab === 'activity' && <div className="ws-properties-scroll"><TaskActivity detail={detail}/></div>}
    {tab === 'services' && task.projectId && <div className="ws-properties-scroll"><ServicesPanel projectId={task.projectId} taskId={task.id}/></div>}
    {tab === 'properties' && <div className="ws-properties-scroll">
      <h3 className="ws-prop-group">Work</h3>
      <dl>
        <Row label="Status"><span className="ws-status-pick"><TaskStatusIcon status={task.status} size={13}/><select className="ws-select is-bare" aria-label="Status" value={task.status} disabled={busy || task.hosted} title={task.hosted ? STATUS_NOTE.reason ?? undefined : undefined} aria-describedby={task.hosted ? 'ticket-status-reason' : undefined} onChange={e => void setStatus(e.target.value as WorkspaceStatus)}>{WORKSPACE_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></span>{task.hosted && <RoleReason gate={STATUS_NOTE} id="ticket-status-reason"/>}</Row>
        <Row label="Assignee">{editable ? <span className="ws-status-pick">{task.assigneeLabel && <Monogram name={task.assigneeLabel}/>}<OwnerPicker bare label="Assignee" value={task.assigneeId ?? ''} disabled={busy} options={ownerOptions({ agents: assignable, people: snapshot.people ?? [], noneLabel: 'Unassigned', selected: task.assigneeId })} onChange={value => void update({ assigneeId: value || null })}/></span> : task.assigneeLabel ? <span className="ws-inline"><Monogram name={task.assigneeLabel}/><span className="ws-ellipsis">{task.assigneeLabel}</span></span> : <span className="ws-faint">None</span>}</Row>
        <Row label="Project">{project ? ellipsis(project.name) : <span className="ws-faint">None</span>}</Row>
        <Row label="Priority">{editable ? <select className="ws-select is-bare" aria-label="Priority" value={task.priority} disabled={busy} onChange={e => void update({ priority: e.target.value as WorkspacePriority })}>{WORKSPACE_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_NAME[p]}</option>)}</select> : PRIORITY_NAME[task.priority]}</Row>
        {task.source === 'local' && !task.hosted && task.projectId ? <><Row label="Labels"><TaskLabelsRow projectId={task.projectId} taskId={task.id} labels={task.labels ?? []} onChanged={onChanged}/></Row><Row label="Goal"><TaskGoalRow projectId={task.projectId} taskId={task.id}/></Row></> : <>{goal && <Row label="Goal">{ellipsis([goal.title, goal.parentId ? snapshot.goals.find(g => g.id === goal.parentId)?.title && `under ${snapshot.goals.find(g => g.id === goal.parentId)!.title}` : null, goal.ownerAgentId ? snapshot.agents.find(a => a.id === goal.ownerAgentId)?.name && `owner ${snapshot.agents.find(a => a.id === goal.ownerAgentId)!.name}` : null].filter(Boolean).join(' · '))}</Row>}{task.labels?.length ? <Row label="Labels"><span className="ws-chips">{task.labels.map(l => <span key={l.name} className="ws-chip" data-tone="faint" style={l.color ? { borderColor: l.color } : undefined}>{l.name}</span>)}</span></Row> : null}</>}
      </dl>
      {!task.hosted && <MemorySection taskId={task.id}/>}
      <TaskEvidence detail={detail} agents={snapshot.agents} onOpenAgent={onOpenAgent} onOpenRun={onOpenRun}/>
      <h3 className="ws-prop-group">Relationships</h3>
      <dl>
        <Row label="Parent">{task.parentId ? link(task.parentId) ?? <span className="ws-faint">Hidden</span> : <span className="ws-faint">None</span>}</Row>
        <Row label="Blocked by">{task.blockedByIds.length ? <span className="ws-chips">{task.blockedByIds.map(link)}</span> : <span className="ws-faint">None</span>}</Row>
        <Row label="Blocking">{detail.blocking.length ? <span className="ws-chips">{detail.blocking.map(link)}</span> : <span className="ws-faint">None</span>}</Row>
        <Row label="Subtasks">{detail.subtasks.length ? <span className="ws-chips">{detail.subtasks.map(link)}</span> : <span className="ws-faint">None</span>}</Row>
      </dl>
      {task.source === 'local' && !task.hosted && task.projectId && <>
        <h3 className="ws-prop-group">Pull requests</h3>
        <TaskPullRequests projectId={task.projectId} taskId={task.id}/>
        <h3 className="ws-prop-group">Documents</h3>
        <TaskDocuments projectId={task.projectId} taskId={task.id} votes={votes} onVotesChanged={onVotesChanged}/>
        <h3 className="ws-prop-group">Skill</h3>
        <SkillFromTask projectId={task.projectId} taskId={task.id}/>
      </>}
      {!task.hosted && <><h3 className="ws-prop-group">Execution</h3>
      <dl>
        <Row label="Live run">{task.live ? <LiveCount count={1}/> : <span className="ws-faint">None</span>}</Row>
        <Row label="Last run">{lastRun ? <span className="ws-inline" title={explainRunError(lastRun.error) ?? undefined}><StateChip tone={runTone(lastRun.status)}>{RUN_STATE_LABEL[lastRun.status]}</StateChip><span className="ws-ellipsis" title={exactTime(lastRun.createdAt)}>{lastRun.finishedAt ? `${duration(lastRun.startedAt, lastRun.finishedAt) || '0s'} · ${agoLabel(lastRun.finishedAt)}` : agoLabel(lastRun.createdAt)}</span></span> : <span className="ws-faint">None</span>}</Row>
        {lastRun && onOpenRun && <Row label="Run details"><button type="button" className="ws-link" onClick={() => onOpenRun(lastRun.id)}>Open the run page</button></Row>}
        {lastRun?.chatId && <Row label="Run chat"><button type="button" className="ws-link" onClick={() => { void selectChat(lastRun.chatId!); closeSettings(); }}>Open run chat</button></Row>}
        <Row label="Runs">{detail.runs.length || <span className="ws-faint">None</span>}</Row>
      </dl></>}
      <CheckoutProperties detail={detail}/>
      {task.source === 'local' && task.projectId && detail.governance && <GovernanceProperties task={task} governance={detail.governance} projectId={task.projectId} onChanged={onChanged}/>}
      <h3 className="ws-prop-group">About</h3>
      <dl>
        <Row label="Originating">{task.origin ? <span className="ws-inline"><Monogram name={task.origin}/><span className="ws-ellipsis">{task.origin}</span></span> : <span className="ws-faint">Unknown</span>}</Row>
        <Row label="Started">{when(task.startedAt)}</Row>
        <Row label="Created">{when(task.createdAt)}</Row>
        <Row label="Updated"><span title={exactTime(task.updatedAt)}>{agoLabel(task.updatedAt)}</span></Row>
      </dl>
    </div>}
  </aside>;
}

/** The differentiator: what Muster memory an agent working on this task would recall, and from which bank. Read-only. */
export function MemorySection({ taskId }: { taskId: string }): React.ReactElement {
  const [memory, setMemory] = useState<WorkspaceMemory | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { let live = true; setMemory(null); setError(''); invoke('paperclip.memory', { taskId }).then(m => { if (live) setMemory(m); }, e => { if (live) setError(errorText(e)); }); return () => { live = false; }; }, [taskId]);
  return <section className="ws-memory" aria-label={NAMES.memory}>
    <h3 className="ws-prop-group"><Brain size={12} aria-hidden="true"/>{NAMES.memory}</h3>
    {error ? <p className="ws-memory-note">{error}</p>
      : !memory ? <ResourceState kind="loading" compact label="Recalling memory" rows={2}/>
      : <>
        <p className="ws-memory-scope"><span>{memory.scope.kind === 'repository' ? 'Repository' : memory.scope.kind === 'project' ? 'Project' : 'Personal'}</span><span className="ws-ellipsis">{memory.scope.label}</span></p>
        <p className="ws-memory-repo" title={memory.repo ?? undefined}>{memory.repo ?? 'No git remote'}</p>
        {memory.records.length > 0 && <ul className="ws-memory-list">{memory.records.map(r => <li key={`${r.source}:${r.id}`}>
          <span className="ws-memory-text">{r.text}</span>
          <span className="ws-memory-meta">{r.source === 'hindsight' ? 'Hindsight' : 'Local'} · {r.kind}{r.observedAt ? ` · ${agoLabel(r.observedAt)}` : ''}</span>
        </li>)}</ul>}
        <p className="ws-memory-note">{memory.note}{memory.engine === 'not-configured' ? ' Connect Hindsight in Settings › Memory to recall team memory too.' : memory.engine === 'local-only' ? ' Hindsight did not answer; showing local memory only.' : ''}</p>
      </>}
  </section>;
}


/** Every run of this task, newest first; each opens its own page. */
function TaskRuns({ detail, onOpenRun }: { detail: WorkspaceTaskDetail; onOpenRun?: (id: string) => void }): React.ReactElement {
  if (!detail.runs.length) return <p className="ws-faint ws-prop-empty">No runs yet.</p>;
  return <ul className="ws-prop-runs" aria-label="Runs">{detail.runs.map(r => <li key={r.id}><button type="button" className="ws-row ws-prop-run" disabled={!onOpenRun} onClick={() => onOpenRun?.(r.id)}>
    <StateChip tone={runTone(r.status)}>{RUN_STATE_LABEL[r.status]}</StateChip><span className="ws-row-text"><span className="ws-row-title">{r.trigger ?? 'Run'}</span><span className="ws-row-meta">{agoLabel(r.startedAt ?? r.createdAt)}{r.status !== 'running' && r.startedAt ? ` · ${duration(r.startedAt, r.finishedAt) || '0s'}` : ''}</span></span></button></li>)}</ul>;
}

/** What happened to this task, newest first: status changes, refusals, retries, delegations. */
function TaskActivity({ detail }: { detail: WorkspaceTaskDetail }): React.ReactElement {
  const rows = detail.comments.filter(c => c.author.kind === 'system').slice().reverse();
  if (!rows.length) return <p className="ws-faint ws-prop-empty">Nothing has happened yet.</p>;
  return <ol className="ws-prop-activity" aria-label="Activity">{rows.slice(0, 80).map(c => <li key={c.id}><span>{c.body}</span><time className="ws-faint" title={exactTime(c.createdAt)}>{agoLabel(c.createdAt)}</time></li>)}</ol>;
}
