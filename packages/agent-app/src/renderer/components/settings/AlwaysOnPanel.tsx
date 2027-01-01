import React, { useCallback, useEffect, useState } from 'react';
import {startActiveInterval} from '../../windowActivity';
import type { ServerBridge } from '../../webHost.ts';
import { StateChip } from '../HubParts';

/**
 * Settings › Server › Always-on agents (administrators): for each persistent computer, whether it is asleep or working, why it last woke, when it
 * next will, and what it cost. Read-only: everything is what `server.agents.status` answers (the server decides who may see it). A computer that
 * is asleep costs nothing, which is what "sleeping" means here; this view never says more than the ledger knows.
 */
export type AgentState = 'working' | 'waiting' | 'needs-input' | 'sleeping' | 'quiet' | 'paused' | 'budget' | 'revoked';
export interface AgentRow {
  workerId: string; name: string; projectId: string; state: AgentState; doingNow: { taskId: string; title: string } | null;
  lastWake: { at: string; source: string; reason: string } | null; nextWake: { at: string; reason: 'schedule' | 'quiet-hours-end' } | null;
  heldWakes: number; cost: { todayMicro: number; totalMicro: number; dailyCapMicro: number | null; wakesToday: number; dailyWakeCap: number | null };
}
const LABEL: Record<AgentState, string> = { working: 'working', waiting: 'has work', 'needs-input': 'stopped reporting', sleeping: 'asleep', quiet: 'quiet hours', paused: 'paused', budget: 'at spend cap', revoked: 'revoked' };
const TONE: Record<AgentState, 'ok' | 'warn' | 'faint' | 'danger' | 'accent'> = { working: 'accent', waiting: 'ok', 'needs-input': 'danger', sleeping: 'faint', quiet: 'warn', paused: 'warn', budget: 'warn', revoked: 'danger' };
const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(micro < 10_000_000 ? 2 : 0)}`;
const when = (iso: string) => new Date(iso).toLocaleString();
const NEXT = { schedule: 'scheduled', 'quiet-hours-end': 'quiet hours end' } as const;

export function AlwaysOnPanel({ server, projects }: { server: ServerBridge; projects: ReadonlyArray<{ id: string; name: string }> | null }): React.ReactElement | null {
  const [rows, setRows] = useState<AgentRow[] | null>(null), [hidden, setHidden] = useState(false), [error, setError] = useState('');
  const ids = (projects ?? []).map(p => p.id).join(',');
  const load = useCallback(() => {
    const list = ids ? ids.split(',') : [];
    Promise.all(list.map(projectId => server.invoke<{ agents?: AgentRow[] }>('server.agents.status', { projectId }).then(r => Array.isArray(r?.agents) ? r.agents : [])))
      .then(all => { setRows(all.flat()); setError(''); },
        e => { const code = (e as { code?: unknown } | null)?.code; if (code === 'unsupported' || /PostgreSQL task storage/.test(String(e instanceof Error ? e.message : e))) setHidden(true); else setError(e instanceof Error ? e.message : String(e)); });
  }, [server, ids]);
  useEffect(() => { load(); return startActiveInterval(load, 20_000); }, [load]);
  if (hidden || projects === null) return null;
  const project = (id: string) => projects.find(p => p.id === id)?.name ?? id;
  return <section aria-label="Always-on agents" id="server-always-on" tabIndex={-1}>
    <h3 className="preference-group-title">Always-on agents</h3>
    <p className="project-edit-hint ws-settings-hint">A worker that stays registered is an agent that can be woken by a message, a schedule or a person. While nothing is assigned it is asleep and costs nothing.</p>
    {rows && rows.length > 0 ? <table className="server-table"><thead><tr><th>Agent</th><th>State</th><th>Doing now</th><th>Last woke</th><th>Next wake</th><th>Cost today</th></tr></thead>
      <tbody>{rows.map(a => <tr key={a.workerId}>
        <td><strong>{a.name}</strong><span className="ws-faint"> · {project(a.projectId)}</span></td>
        <td><StateChip tone={TONE[a.state]}>{LABEL[a.state]}</StateChip>{a.heldWakes > 0 && <span className="ws-faint"> · {a.heldWakes} held</span>}</td>
        <td>{a.doingNow?.title ?? '—'}</td>
        <td>{a.lastWake ? `${a.lastWake.reason} · ${when(a.lastWake.at)}` : 'never'}</td>
        <td>{a.nextWake ? `${NEXT[a.nextWake.reason]} · ${when(a.nextWake.at)}` : '—'}</td>
        <td>{usd(a.cost.todayMicro)}{a.cost.dailyCapMicro !== null && <span className="ws-faint"> of {usd(a.cost.dailyCapMicro)}</span>}</td></tr>)}</tbody></table>
      : rows && <p className="projects-empty">No workers yet. Create one under Workers and it appears here.</p>}
    {error && <p role="alert" className="settings-error">{error}</p>}
  </section>;
}
