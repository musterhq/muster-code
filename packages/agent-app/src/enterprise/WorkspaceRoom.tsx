import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import {startActiveInterval} from '../renderer/windowActivity';
import { AgentAvatar } from './AgentAvatar';
import { agentAvatarKey } from '../shared/agent-avatars';
import './WorkspaceRoom.css';

export type RoomRow = Record<string, string>;
type View = 'Orchestrator' | 'Conversation' | 'Board' | 'Team';
const views: View[] = ['Board','Orchestrator','Conversation','Team'];
const conversationId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const memberSlug = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const taskId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,139}$/;
const isoStamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const settled = new Set(['done', 'complete', 'completed', 'closed', 'cancelled', 'canceled', 'failed', 'rejected', 'archived']);
const openWork = new Set(['queued', 'claimed', 'working', 'ready for review']);
const away = new Set(['disabled', 'unavailable', 'offline', 'inactive', 'paused', 'suspended', 'revoked']);
export const directLimit = 1500;
export const pollEvery = 4000;

const norm = (value?: string) => (value || '').trim().toLowerCase();
export const roomCanAssign = (rows: RoomRow[]) =>
  rows.some((row) => row.kind === 'capability' && row.id === 'assignment' && row.state === 'enabled');
export const roomOngoing = (row?: RoomRow) => openWork.has(norm(row?.state));
export const roomShouldPoll = ({ canAssign, visible, sending, tasks }: { canAssign: boolean; visible: boolean; sending: boolean; tasks: RoomRow[] }) =>
  canAssign && visible && (sending || tasks.some(roomOngoing));
export const roomAvailable = (member?: RoomRow) => !!member && !away.has(norm(member.state));
export const roomPickable = (row: RoomRow) => taskId.test(row.id) && !settled.has(norm(row.state));
export function roomMention(body: string) {
  const match = /(^|\s)@([a-z0-9_-]*)$/i.exec(body);
  return match ? { query: match[2].toLowerCase(), start: match.index + match[1].length } : undefined;
}
export function roomTime(at: string, now = new Date()) {
  at = at?.replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T').replace(/(\.\d{3})\d+/, '$1');
  if (!at || !isoStamp.test(at)) return at;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return at;
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (date.toDateString() === now.toDateString()) return time;
  const day = date.toLocaleDateString(undefined, date.getFullYear() === now.getFullYear()
    ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  return `${day}, ${time}`;
}
/** Stuck, retrying and held delegated work, each with a plain reason from the site. */
export const roomAttention = (rows: RoomRow[]) =>
  rows.filter((row) => row.kind === 'work' && /^[0-9a-f]{64}$/.test(row.id) && ['stuck', 'needs_you', 'retrying'].includes(row.state));
/** "2 working · 1 needs you · 1 stuck" in plain words. A task with stuck or held work is not counted as working. */
export function roomSummary(tasks: RoomRow[], attention: RoomRow[]) {
  const held = new Set(attention.filter((item) => item.state !== 'retrying').map((item) => item.task));
  const working = new Set(tasks.filter((task) => roomOngoing(task) && !held.has(task.id)).map((task) => task.id));
  for (const item of attention) if (item.state === 'retrying' && !held.has(item.task)) working.add(item.task || item.id);
  const needs = attention.filter((item) => item.state === 'needs_you').length;
  const stuck = attention.filter((item) => item.state === 'stuck').length;
  const parts = [working.size && `${working.size} working`, needs && `${needs} ${needs === 1 ? 'needs' : 'need'} you`, stuck && `${stuck} stuck`];
  return parts.filter(Boolean).join(' · ') || 'Nothing running';
}
export const roomHandoff = (event: RoomRow) => !!event.recipient && event.recipient !== event.actor && !event.body?.trim();

export function mergedRoomEvents(events: RoomRow[]) {
  // Join the private Inbox receipt and delegation entry only for the same final handback.
  const key = (e: RoomRow) => JSON.stringify([e.task,e.actor,e.phase,e.body]);
  const copies = new Map(events.filter(e=>e.phase==='Ready for review' && !e.id.startsWith('D:') && e.body)
    .map(e=>[key(e),e]));
  const matched = new Set<RoomRow>();
  const joined = events.map(e=>{
    const copy = e.id.startsWith('D:') ? copies.get(key(e)) : undefined;
    if (!copy || matched.has(copy)) return e;
    matched.add(copy);
    return {...e,conversation:e.conversation||copy.conversation};
  });
  return joined.filter(e=>!matched.has(e));
}

export function roomGroups(events: RoomRow[]) {
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  const groups: { actor: string; events: RoomRow[] }[] = [];
  for (const event of sorted) {
    const last = groups.at(-1);
    if (last && last.actor === event.actor) last.events.push(event);
    else groups.push({ actor: event.actor, events: [event] });
  }
  return groups;
}

export function roomHandoffs(events: RoomRow[]) {
  const byTask = new Map<string, RoomRow[]>();
  for (const event of [...events].filter(roomHandoff).sort((a, b) => a.at.localeCompare(b.at))) {
    const list = byTask.get(event.task || '') ?? [];
    list.push(event);
    byTask.set(event.task || '', list);
  }
  return [...byTask].map(([task, items]) => ({ task, items }));
}

const quiet = new Set(['enabled', 'active', 'available']);

// A small text-only formatter. Tool results must not create HTML, remote images or active links.
function ReportText({ body }: { body: string }) {
  return <>{body.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, index) => {
    if (index % 2 === 0) return part;
    return part.startsWith('**') ? <strong key={index}>{part.slice(2,-2)}</strong>
      : <code key={index}>{part.slice(1,-1)}</code>;
  })}</>;
}

export function WorkspaceRoom({ workspace, threadPanel, initialView, project, allowDiscussion=true, board, openTask, openThread, focusedTask, labels, discussion }: {
  labels?: Record<string,string>;
  threadPanel?: ReactNode; initialView?:View; project?:string; allowDiscussion?:boolean; discussion?: ReactNode;
  workspace: string;
  board: ReactNode | ((discuss?: (id:string)=>void)=>ReactNode);
  openTask: (task: string) => void;
  openThread?: (conversation: string) => void;
  focusedTask?: string;
}) {
  const [paired,pair]=useState(false);
  const [view, setView] = useState<View>(initialView||'Board');
  const [rows, setRows] = useState<RoomRow[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || !document.hidden);
  const askField=useRef<HTMLTextAreaElement>(null);
  const [pick, setPick] = useState('');
  const [focus, setFocus] = useState('');
  const [profile, setProfile] = useState('');
  const [body, setBody] = useState('');
  const [recipient, setRecipient] = useState('');
  const [ticket, setTicket] = useState<RoomRow | undefined>();
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState('');
  const [acting, setActing] = useState('');
  const [confirming, setConfirming] = useState('');
  const [actionError, setActionError] = useState('');
  const epoch = useRef(0);
  const sequence = useRef(0);
  const retry = useRef<{ key: string; id: string } | undefined>(undefined);
  const load = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    let alive = true;
    epoch.current++;
    retry.current = undefined;
    setRows([]);
    setStatus('loading');
    setPick('');
    setFocus('');
    setProfile('');
    setBody('');
    setRecipient('');
    setTicket(undefined);
    setSending(false);
    setFailure('');
    setActing('');
    setConfirming('');
    setActionError('');
    const refresh = async () => {
      const mine = ++sequence.current;
      try {
        const result = (await window.entry.run('project_room', { workspace,...(project?{project}:{}) })) as { revoked?: boolean; rows?: RoomRow[] };
        if (!alive || mine !== sequence.current) return;
        if (result?.revoked || !Array.isArray(result?.rows)) {
          setRows([]);
          setTicket(undefined);
          setStatus('unavailable');
          return;
        }
        setRows(result.rows.filter((row) => row && typeof row.kind === 'string' && typeof row.id === 'string'));
        setStatus('ready');
      } catch {
        if (!alive || mine !== sequence.current) return;
        setRows([]);
        setStatus('unavailable');
      }
    };
    load.current = refresh;
    const onFocus = () => void refresh();
    void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      alive = false;
      load.current = async () => {};
      window.removeEventListener('focus', onFocus);
    };
  }, [workspace,project]);
  useEffect(() => {
    const change = () => {
      const shown = !document.hidden;
      setVisible(shown);
      if (shown) void load.current();
    };
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  const members = rows.filter((row) => row.kind === 'member');
  const tasks = rows.filter((row) => row.kind === 'task');
  const events = mergedRoomEvents(rows.filter((row) => row.kind === 'event'));
  const attention = roomAttention(rows);
  const byId = new Map(members.map((member) => [member.id, member]));
  const canAssign = status === 'ready' && roomCanAssign(rows);
  const liveTicket = ticket ? tasks.find((row) => row.id === ticket.id) ?? ticket : undefined;
  const polling = roomShouldPoll({ canAssign, visible, sending, tasks: liveTicket && !tasks.some((row) => row.id === liveTicket.id) ? [...tasks, liveTicket] : tasks });
  useEffect(() => {
    if (!polling) return;
    return startActiveInterval(() => void load.current(), pollEvery, 'visible');
  }, [polling, workspace]);
  const pickable = tasks.filter(roomPickable);
  const focusId = focus || focusedTask;
  const valid = pickable.some((row) => row.id === pick);
  const preferred = pickable.some((row) => row.id === focusId) ? focusId : pickable.length === 1 ? pickable[0].id : '';
  useEffect(() => {
    if (sending) return;
    if (preferred && (!valid || (focusId === preferred && pick !== preferred))) setPick(preferred);
    else if (!valid && pick) setPick('');
  }, [preferred, valid, focusId, sending]);
  const nameOf = (id: string) => id === 'employee' ? 'You' : byId.get(id)?.name || id;
  const avatarOf = (id: string) => {
    const member = byId.get(id);
    return agentAvatarKey(member?.name || id, member?.avatar);
  };
  const thread = (conversation: string) =>
    openThread && conversationId.test(conversation) ? () => openThread(conversation) : undefined;
  const task = (id: string) => { setFocus(id); if(!threadPanel)setView('Board'); openTask(id); };
  const taskName = (id: string) => tasks.find((row) => row.id === id)?.name || id;
  const person = (id: string, label = nameOf(id)) => id && byId.has(id)
    ? <button type="button" className="room-link room-name" aria-label={`View profile of ${label}`} onClick={() => { setProfile(id); if(!threadPanel)setView('Team'); }}>{label}</button>
    : <span className="room-name">{label || 'Project activity'}</span>;
  const roster = members.filter((member) => memberSlug.test(member.id));
  const target = roster.some((member) => member.id === recipient && roomAvailable(member)) ? recipient : '';
  const missingRecipient = !!recipient && !target;
  const mention = roomMention(body);
  const matches = mention
    ? roster.filter((member) => member.id.startsWith(mention.query) || (member.name || '').toLowerCase().includes(mention.query))
    : [];
  const choose = (member: RoomRow) => {
    if (!roomAvailable(member)) return;
    if (mention) setBody(body.slice(0, mention.start));
    setRecipient(member.id);
  };
  const replyTo = (event:RoomRow) => {
    const member = byId.get(event.recipient);
    if(!canAssign || !roomAvailable(member) || !pickable.some(t=>t.id===event.task))
      return <span>{nameOf(event.recipient)}</span>;
    return <button type="button" className="room-link room-name" disabled={sending}
      aria-label={'Reply to '+nameOf(event.recipient)+' on '+event.task}
      onClick={()=>{
        setPick(event.task);
        setFocus(event.task);
        setRecipient(event.recipient);
        setFailure('');
        askField.current?.focus();
      }}>{nameOf(event.recipient)}</button>;
  };
  const actOn = async (item: RoomRow, action: 'retry' | 'cancel' | 'approve') => {
    if (acting) return;
    const mine = epoch.current;
    sequence.current++; // A poll that started before this action must not overwrite its result.
    setActing(item.id);
    setActionError('');
    try {
      const result = (await window.entry.run('project_work', { workspace, work: item.id, action, ...(project ? { project } : {}) })) as { revoked?: boolean; rows?: RoomRow[] };
      if (mine !== epoch.current) return;
      if (result?.revoked || !Array.isArray(result?.rows)) throw new Error('Unavailable');
      setRows(result.rows.filter((row) => row && typeof row.kind === 'string' && typeof row.id === 'string'));
      setConfirming('');
    } catch {
      if (mine === epoch.current) setActionError(item.id);
    } finally {
      if (mine === epoch.current) setActing('');
    }
  };
  const ask = body.trim();
  const chosen = valid ? pick : '';
  const send = async () => {
    if (!ask || ask.length > directLimit || sending || missingRecipient) return;
    if (!chosen) {
      setFailure('Choose a ticket before sending.');
      return;
    }
    const mine = epoch.current;
    const key = JSON.stringify([workspace,project, chosen, ask, target]);
    if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
    const args: Record<string, string> = { workspace, task: chosen, body: ask, request_id: retry.current.id };
    if(project)args.project=project;
    if (target) args.recipient = target;
    setSending(true);
    setFailure('');
    try {
      const result = (await window.entry.run('project_direct', args)) as { revoked?: boolean; rows?: RoomRow[] };
      if (mine !== epoch.current) return;
      if (result?.revoked || !Array.isArray(result?.rows)) {
        setFailure('This workspace is not accepting new asks right now.');
        return;
      }
      retry.current = undefined;
      const accepted = result.rows.filter((row) => row?.kind === 'task' && typeof row.id === 'string');
      setTicket(accepted.find((row) => row.id === chosen));
      setBody('');
      setRecipient('');
    } catch {
      if (mine === epoch.current) setFailure('Your ask was not sent. Check your connection and try again.');
    } finally {
      if (mine === epoch.current) {
        setSending(false);
        void load.current();
      }
    }
  };
  const ticketEvents = liveTicket
    ? events.filter((event) => event.task === liveTicket.id).sort((a, b) => a.at.localeCompare(b.at)).slice(-3)
    : [];
  const stamp = (at: string) => at ? <time dateTime={at} title={at}>{roomTime(at)}</time> : null;
  const attentionCards = attention.length > 0 && <section className="room-attention" aria-label="Needs attention">
    {attention.map((item) => <div key={item.id} className="room-ticket" data-work={item.id} data-state={item.state}>
      <div className="room-meta">
        <button type="button" className="room-link" onClick={() => task(item.task)}>{item.name || item.task}</button>
        {item.phase && <span className="room-chip">{item.phase}</span>}
        {item.actor && person(item.actor)}
        {stamp(item.at)}
      </div>
      <p>{item.body}</p>
      <div className="room-meta">
        {confirming === item.id ? <>
          <span>Cancel this work and any parts handed out for it?</span>
          <button type="button" disabled={!!acting} onClick={() => void actOn(item, 'cancel')}>{acting === item.id ? 'Cancelling…' : 'Cancel work'}</button>
          <button type="button" className="room-link" disabled={!!acting} onClick={() => setConfirming('')}>Keep it</button>
        </> : <>
          {item.state === 'needs_you'
            ? <button type="button" disabled={!!acting} onClick={() => void actOn(item, 'approve')}>{acting === item.id ? 'Approving…' : 'Approve'}</button>
            : <button type="button" disabled={!!acting} onClick={() => void actOn(item, 'retry')}>{acting === item.id ? 'Retrying…' : item.state === 'retrying' ? 'Retry now' : 'Retry'}</button>}
          <button type="button" className="room-link" disabled={!!acting} onClick={() => { setConfirming(item.id); setActionError(''); }}>Cancel</button>
        </>}
      </div>
      {actionError === item.id && <p className="room-error" role="alert">That did not go through. Check your connection and try again.</p>}
    </div>)}
  </section>;
  const composer = canAssign && <form className="room-composer" aria-label="Ask the team" onSubmit={(event) => { event.preventDefault(); void send(); }}>
    <label>
      <span>Ticket</span>
      <select value={chosen} required aria-required="true" aria-label="Ticket" onChange={(event) => { setPick(event.target.value); setFocus(event.target.value); setFailure(''); }} disabled={sending}>
        <option value="" disabled>{pickable.length ? 'Choose a ticket…' : 'No open tickets'}</option>
        {pickable.map((row) => <option key={row.id} value={row.id}>{row.name ? `${row.name} · ${row.id}` : row.id}</option>)}
      </select>
    </label>
    <div className="room-recipient">
      {recipient
        ? <span className="room-chip">{missingRecipient ? 'Agent unavailable. Choose another agent.' : 'To @'+nameOf(target)} <button type="button" className="room-link" aria-label="Clear recipient" onClick={() => setRecipient('')}>×</button></span>
        : <small>Untagged asks go to the lead. Type @ to choose a teammate.</small>}
    </div>
    <textarea ref={askField} aria-label="Ask" value={body} maxLength={directLimit} disabled={sending} placeholder="Ask the team…"
      onChange={(event) => setBody(event.target.value.slice(0, directLimit))} />
    {mention && <ul className="room-mentions" role="listbox" aria-label="Teammates">
      {matches.length ? matches.map((member) => {
        const off = !roomAvailable(member);
        return <li key={member.id}>
          <button type="button" role="option" aria-selected={false} aria-disabled={off} disabled={off} onClick={() => choose(member)}>
            <AgentAvatar avatar={avatarOf(member.id)} />
            <span>{member.name || member.id}</span>
            {member.role && <small>{member.role}</small>}
            {off && <small className="room-away">Unavailable</small>}
          </button>
        </li>;
      }) : <li className="room-empty">No matching teammates.</li>}
    </ul>}
    <div className="room-meta">
      <small>{body.length}/{directLimit}</small>
      <button type="submit" disabled={!ask || !chosen || sending || missingRecipient}>{sending ? 'Sending…' : failure && retry.current ? 'Retry' : 'Send'}</button>
    </div>
    {failure && <p className="room-error" role="alert">{failure}</p>}
    {liveTicket && <div className="room-ticket" aria-label="Active ticket" aria-live="polite">
      <div className="room-meta">
        <button type="button" className="room-link" onClick={() => task(liveTicket.id)}>{liveTicket.name || liveTicket.id}</button>
        {liveTicket.state && <span className="room-chip">{liveTicket.state}</span>}
        {liveTicket.actor && person(liveTicket.actor)}
        {polling && <small className="room-live">Updating</small>}
      </div>
      {ticketEvents.map((event) => <p key={event.id}>
        <strong>{nameOf(event.actor) || (event.phase === 'Assigned' ? 'You' : 'Project activity')}</strong>{event.phase && <span className="room-chip">{event.phase}</span>} <ReportText body={event.body} />
      </p>)}
    </div>}
  </form>;
  const notice = status === 'loading'
    ? <p className="room-empty" role="status">Loading workspace…</p>
    : status === 'unavailable'
      ? <p className="room-empty" role="status">Workspace activity is unavailable. The board is still available.</p>
      : undefined;
  const roots = members.filter((member) => !member.manager || !byId.has(member.manager) || member.manager === member.id);
  const reports = (id: string) => members.filter((member) => member.manager === id && member.id !== id);
  const tree = (member: RoomRow, seen: Set<string>): ReactNode => {
    if (seen.has(member.id)) return null;
    const next = new Set(seen).add(member.id);
    const children = reports(member.id);
    return <li key={member.id} className="room-member" data-member={member.id} aria-current={profile === member.id ? 'true' : undefined}>
      <div className="room-person">
        <AgentAvatar avatar={avatarOf(member.id)} />
        <div>
          <strong>{member.name || member.id}</strong>
          <small>{[member.role, member.manager && byId.has(member.manager) ? `Reports to ${nameOf(member.manager)}` : ''].filter(Boolean).join(' · ')}</small>
        </div>
        {member.state && !quiet.has(norm(member.state)) && <span className="room-chip">{member.state}</span>}
      </div>
      {children.length > 0 && <ul>{children.map((child) => tree(child, next))}</ul>}
    </li>;
  };
  const messages = events.filter((event) => !roomHandoff(event));
  const handoffs = roomHandoffs(events);
  const orchestrating=view==='Orchestrator';
  const talking=allowDiscussion&&(view==='Conversation'||(orchestrating&&paired));
  return <section className={orchestrating&&talking?'workspace-room paired':'workspace-room'} aria-label="Workspace">
    {!threadPanel&&<div className="room-tabs" role="tablist">
      {views.filter(name=>allowDiscussion||name!=='Conversation').map((name) => <button key={name} role="tab" aria-selected={view === name} onClick={() => setView(name)}>{name==='Team' ? labels?.team||name : name==='Board' ? labels?.board||name : name==='Conversation'?'Task activity':name}</button>)}
      {allowDiscussion&&discussion}
      {orchestrating&&allowDiscussion&&<button type="button" aria-pressed={paired} onClick={()=>pair(!paired)}>{paired?'Hide activity':'Show activity'}</button>}
    </div>}
    {view === 'Board' && (typeof board==='function' ? board(canAssign ? id=>{setPick(id);setFocus(id);openTask(id);setView('Conversation');} : undefined) : board)}
    {orchestrating&&<div className="room-panel">
      <div className="catalog-line"><strong>{roomSummary(tasks, attention)}</strong>
      {threadPanel&&allowDiscussion&&<button type="button" aria-pressed={paired} onClick={()=>pair(!paired)}>{paired?'Hide discussion':'Show discussion'}</button>}</div>
      {notice??<>{attentionCards}{members.length>0&&<ul className="room-tree">{roots.map(member=>tree(member,new Set()))}</ul>}
      {(!talking||threadPanel)&&composer}
      {threadPanel&&!canAssign&&<small>Task assignment is unavailable for this account.</small>}
      {threadPanel&&messages.map(event=><div className="room-bubble" key={event.id}><strong>{nameOf(event.actor)}</strong><p><ReportText body={event.body}/></p>{stamp(event.at)}</div>)}
      {tasks.map(t=><div key={t.id} className="room-meta"><button type="button" className="room-link" onClick={()=>task(t.id)}>{t.name||t.id}</button>{t.actor&&person(t.actor)}<small>{t.state}</small></div>)}
      {handoffs.map(group=><div key={group.task||'other'}><strong>{taskName(group.task)}</strong>{group.items.map(event=><div key={event.id} className="room-meta">{person(event.actor)} → @{replyTo(event)} {event.phase} {stamp(event.at)}</div>)}</div>)}</>}
    </div>}
    {talking&&threadPanel}
    {talking && !threadPanel && <div className="room-panel">
      {notice ?? <>{composer}{!events.length && !tasks.length ? <p className="room-empty">No work messages yet.</p> : <>
        {tasks.length > 0 && <ul className="room-tasks" aria-label="Tasks">
          {tasks.map((row) => {
            const open = thread(row.conversation);
            return <li key={row.id}>
              <button className="room-link" onClick={() => task(row.id)}>{row.name || row.id}</button>
              {row.state && <span className="room-chip">{row.state}</span>}
              {row.actor && person(row.actor)}
              {open && <button className="room-link" onClick={open}>Open thread</button>}
            </li>;
          })}
        </ul>}
        {handoffs.length > 0 && <ul className="room-handoffs" aria-label="Handoffs">
          {handoffs.map((group) => <li key={group.task || 'none'} data-task={group.task}>
            {group.task
              ? <button type="button" className="room-link room-handoff-task" onClick={() => task(group.task)}>{taskName(group.task)}</button>
              : <span className="room-handoff-task">No ticket</span>}
            <ol>
              {group.items.map((event) => <li key={event.id} className="room-handoff">
                {person(event.actor)}<span aria-hidden="true">→</span><span className="room-at">@{replyTo(event)}</span>
                {event.phase && <span className="room-chip">{event.phase}</span>}
                {stamp(event.at)}
              </li>)}
            </ol>
          </li>)}
        </ul>}
        {messages.length > 0 && <ol className="room-thread" aria-label="Work messages">
          {roomGroups(messages).map((group, index) => <li key={index} className="room-group" data-actor={group.actor}>
            {group.actor ? <AgentAvatar avatar={avatarOf(group.actor)} /> : <span aria-hidden="true" />}
            <div className="room-bubbles">
              <div className="room-meta room-author">{!group.actor && group.events[0].phase === 'Assigned' ? <strong>You</strong> : person(group.actor)}{stamp(group.events[0].at)}</div>
              {group.events.map((event, at) => {
                const open = thread(event.conversation);
                const head = (at > 0 && event.at) || event.phase || (event.recipient && event.recipient !== event.actor);
                return <div key={event.id} className="room-bubble">
                  {head && <div className="room-meta">
                    {at > 0 && stamp(event.at)}
                    {event.phase && <span className="room-chip">{event.phase}</span>}
                    {event.recipient && event.recipient !== event.actor && <span className="room-at">@{replyTo(event)}</span>}
                  </div>}
                  {event.body && <p><ReportText body={event.body} /></p>}
                  {(event.task || open) && <div className="room-meta">
                    {event.task && <button className="room-link" onClick={() => task(event.task)}>Open task {event.task}</button>}
                    {open && <button className="room-link" onClick={open}>Open thread</button>}
                  </div>}
                </div>;
              })}
            </div>
          </li>)}
        </ol>}
      </>}</>}
    </div>}
    {view === 'Team' && <div className="room-panel">
      {notice ?? (members.length ? <ul className="room-tree" aria-label="People">{roots.map((member) => tree(member, new Set()))}</ul>
        : <p className="room-empty">No team members are configured for this workspace.</p>)}
    </div>}
  </section>;
}
