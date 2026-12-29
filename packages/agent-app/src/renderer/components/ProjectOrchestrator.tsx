import React, { useCallback, useEffect, useState } from 'react';
import { MessagesSquare, Pause, Play, RefreshCw } from 'lucide-react';
import type { Chat } from '../../shared/protocol';
import type { ProjectWorkState } from '../../shared/domains/projects-protocol';
import { DEFAULT_AGENT_ID, type ProjectMember } from '../../shared/domains/project-team-protocol';
import { invoke } from '../bridge';
import './project-surface.css';

const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const OPEN = new Set(['verified', 'cancelled']);

/** #1200: the project's real team, what each one is assigned, recent activity and run state, with the Discussion beside it only on request. */
export function ProjectOrchestrator({ projectId, archived, chats, onOpenChat, onStartChat }: { projectId: string; archived: boolean; chats: Chat[]; onOpenChat: (id: string) => void; onStartChat: () => void }): React.ReactElement {
  const [members, setMembers] = useState<ProjectMember[] | null>(null);
  const [work, setWork] = useState<ProjectWorkState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [discussion, setDiscussion] = useState(false);
  const load = useCallback(async () => {
    try {
      const [team, state] = await Promise.all([invoke('project.members.list', { projectId }), invoke('project.work', { projectId, activityLimit: 20 })]);
      setMembers((team?.members ?? []).filter(m => m.kind === 'agent' && m.id !== DEFAULT_AGENT_ID && !m.revokedAt));
      setWork(state); setError('');
    } catch (cause) { setError(errorText(cause)); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);
  const act = async (run: () => Promise<unknown>) => { setBusy(true); try { await run(); await load(); } catch (cause) { setError(errorText(cause)); } finally { setBusy(false); } };
  const paused = Boolean(work?.scheduler.paused);
  const tasks = work?.tasks.items ?? [];
  const assigned = (id: string) => tasks.filter(t => t.owner.kind === 'agent' && t.owner.id === id && !OPEN.has(t.state));
  const unassigned = tasks.filter(t => t.owner.kind !== 'agent' && !OPEN.has(t.state));
  const discussions = chats.filter(c => !c.archived);
  return <div className="po" data-discussion={discussion || undefined}>
    <section className="po-main" aria-label="Orchestrator">
      <div className="po-bar">
        <span className="ws-chip" data-tone={paused ? 'warn' : 'ok'} role="status">{work ? paused ? 'Runs paused' : work.scheduler.autoDispatch ? 'Auto-dispatch on' : 'Manual dispatch' : 'Loading…'}</span>
        <span className="ws-faint">{work ? `${work.dispatching.length} running · ${tasks.filter(t => !OPEN.has(t.state)).length} open` : ''}</span>
        <span className="task-toolbar-spacer"/>
        {work && !archived && <button type="button" className="settings-button secondary" disabled={busy} onClick={() => void act(() => invoke('project.scheduler.set', { projectId, paused: !paused }))}>{paused ? <><Play size={14}/>Resume runs</> : <><Pause size={14}/>Pause runs</>}</button>}
        {work && !archived && <label className="po-toggle"><input type="checkbox" checked={work.scheduler.autoDispatch} disabled={busy} onChange={e => void act(() => invoke('project.scheduler.set', { projectId, autoDispatch: e.target.checked }))}/>Auto-dispatch</label>}
        <button type="button" className="icon-button" aria-label="Refresh orchestrator" disabled={busy} onClick={() => void act(async () => undefined)}><RefreshCw size={14}/></button>
        <button type="button" className="settings-button secondary" aria-pressed={discussion} onClick={() => setDiscussion(v => !v)}><MessagesSquare size={14}/>Discussion alongside</button>
      </div>
      {error && <p className="project-status" role="alert">{error}</p>}
      <h3 className="ws-group-title">Team</h3>
      {members === null ? <p className="ws-faint">Loading team…</p> : members.length === 0 ? <p className="ws-faint">No agents on this project yet. Add one from Roster.</p>
        : <ul className="ws-rows po-team">{members.map(m => { const mine = assigned(m.id); const memberPaused = Boolean(m.pausedAt); return <li key={m.id} className="ws-row is-static" aria-label={`Worker ${m.name}`}>
          <span className="ws-row-text"><span className="ws-row-title">{m.name}{m.title ? ` · ${m.title.trim()}` : ''}</span>
            <span className="ws-row-meta">{mine.length ? mine.map(t => `${t.title} (${t.state})`).join(' · ') : 'No assignments'}</span></span>
          {!archived && <button type="button" className="settings-button secondary" disabled={busy} onClick={() => void act(() => invoke('project.members.pause', { projectId, id: m.id, paused: !memberPaused }))}>{memberPaused ? `Resume ${m.name}` : `Pause ${m.name}`}</button>}
        </li>; })}</ul>}
      {unassigned.length > 0 && <><h3 className="ws-group-title">Unassigned</h3><ul className="ws-rows">{unassigned.map(t => <li key={t.id} className="ws-row is-static"><span className="ws-row-text"><span className="ws-row-title">{t.title}</span><span className="ws-row-meta">{t.state}</span></span></li>)}</ul></>}
      <h3 className="ws-group-title">Activity</h3>
      {work && work.activity.items.length === 0 ? <p className="ws-faint">No activity yet.</p>
        : <ul className="ws-rows po-activity">{(work?.activity.items ?? []).map(a => <li key={a.id} className="ws-row is-static"><span className="ws-row-text"><span className="ws-row-title">{a.summary}</span><span className="ws-row-meta">{a.actor} · {new Date(a.createdAt).toLocaleString()}</span></span></li>)}</ul>}
    </section>
    {discussion && <aside className="po-side" aria-label="Discussion">
      <div className="po-bar"><h3 className="ws-group-title">Discussion</h3><span className="task-toolbar-spacer"/>{!archived && <button type="button" className="settings-button secondary" onClick={onStartChat}>New discussion</button>}</div>
      {discussions.length === 0 ? <p className="ws-faint">No discussions in this project yet.</p>
        : <ul className="ws-rows">{discussions.map(c => <li key={c.id}><button type="button" className="ws-row" onClick={() => onOpenChat(c.id)}><span className="ws-row-text"><span className="ws-row-title">{c.title}</span></span></button></li>)}</ul>}
    </aside>}
  </div>;
}
