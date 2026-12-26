import React, { useCallback, useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { notifySuccess } from '../../store';
import type { ServerBridge } from '../../webHost.ts';
import { StateChip } from '../HubParts';
import { useServerAction } from './serverAction';

/**
 * Settings › Server › Workers (administrators only): the machines that run hosted tickets. Everything shown is what
 * `server.workers.*` answers; the server enforces who may call it, this view only presents it. A new worker's credential
 * lives in this component's state until the person says they saved it: it is never listed, stored or logged.
 */
export interface WorkerRow {
  id: string; name: string; status: 'active' | 'paused'; projectIds: string[]; maxActive: number;
  expiresAt: string; revokedAt: string | null; lastSeen: string | null; synthetic?: boolean;
  /** An office computer (`local`, an approved machine) or a cloud computer; a project's route decides which may pick up its tickets. */
  location?: 'local' | 'cloud';
}
const PLACES = [['local', 'Office computer'], ['cloud', 'Cloud computer']] as const;
const place = (location: WorkerRow['location']) => location === 'cloud' ? 'Cloud computer' : 'Office computer';
type WorkerState = 'active' | 'paused' | 'revoked' | 'expired';
const tones: Record<WorkerState, 'ok' | 'warn' | 'faint' | 'danger'> = { active: 'ok', paused: 'warn', revoked: 'danger', expired: 'faint' };
const EXPIRIES = [['1d', '1 day'], ['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days']] as const;
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const when = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString() : '—';

/** The list carries the stored status, which still reads `active` after a revoke: a revoke or a passed expiry wins. */
export const workerState = (w: Pick<WorkerRow, 'status' | 'revokedAt' | 'expiresAt'>, now = Date.now()): WorkerState =>
  w.revokedAt ? 'revoked' : Date.parse(w.expiresAt) <= now ? 'expired' : w.status === 'paused' ? 'paused' : 'active';

const unsupported = (cause: unknown) => (cause as { code?: unknown } | null)?.code === 'unsupported' || /PostgreSQL task storage/.test(errorText(cause));
const origin = () => { try { const o = window.location?.origin; if (typeof o === 'string' && /^https?:\/\//.test(o)) return o; } catch { /* no location */ } return 'https://your-server.example'; };

export function WorkersPanel({ server, projects }: { server: ServerBridge; projects: ReadonlyArray<{ id: string; name: string }> | null }): React.ReactElement {
  const [rows, setRows] = useState<WorkerRow[] | null>(null), [mode, setMode] = useState<'loading' | 'ready' | 'unsupported'>('loading'), [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', projectIds: [] as string[], ttl: '30d', maxActive: '1', location: 'local' as 'local' | 'cloud' });
  const [made, setMade] = useState<{ name: string; token: string } | null>(null), [confirming, setConfirming] = useState<string | null>(null);
  const { busy, guarded } = useServerAction();
  const reload = useCallback(() => {
    server.invoke<WorkerRow[]>('server.workers.list').then(list => { setRows(Array.isArray(list) ? list : []); setMode('ready'); setError(''); },
      e => { if (unsupported(e)) setMode('unsupported'); else { setError(errorText(e)); setMode('ready'); } });
  }, [server]);
  useEffect(reload, [reload]);
  const names = (ids: string[]) => ids.map(id => projects?.find(p => p.id === id)?.name ?? id).join(', ');
  const maxActive = Number(form.maxActive);
  const valid = form.name.trim().length > 0 && form.projectIds.length > 0 && Number.isInteger(maxActive) && maxActive >= 1 && maxActive <= 16;
  const act = (run: () => Promise<unknown>, done?: string) => void guarded(() => run().then(() => { setError(''); if (done) notifySuccess(done); reload(); }, e => setError(errorText(e))));
  const create = () => act(async () => {
    const r = await server.invoke<{ token: string; worker: WorkerRow }>('server.workers.create', { name: form.name.trim(), projectIds: form.projectIds, ttl: form.ttl, maxActive, ...(form.location === 'cloud' ? { location: 'cloud' } : {}) });
    setMade({ name: r.worker.name, token: r.token });
    setForm({ name: '', projectIds: [], ttl: form.ttl, maxActive: '1', location: form.location });
  });
  const toggle = (id: string) => setForm(f => ({ ...f, projectIds: f.projectIds.includes(id) ? f.projectIds.filter(p => p !== id) : [...f.projectIds, id] }));
  const asking = rows?.find(w => w.id === confirming);
  return <section aria-label="Workers" id="server-workers" tabIndex={-1}>
    <h3 className="preference-group-title">Workers</h3>
    <p className="project-edit-hint ws-settings-hint">A worker is a machine that picks up hosted tickets and runs them. It sees only the projects you give it, and its credential can be paused or revoked at any time.</p>
    {mode === 'loading' && <p className="ws-faint">Loading…</p>}
    {mode === 'unsupported' && <p className="project-edit-hint ws-settings-hint" role="status">Workers run hosted tickets and need PostgreSQL task storage. This server does not have it yet.</p>}
    {mode === 'ready' && <>
      <div className="preference-group server-stack"><div className="preference-row"><span className="preference-copy"><strong>Create a worker</strong><span>Its credential is shown once.</span></span>
        <span className="preference-control server-inline server-worker-form">
          <input type="text" className="ws-input" aria-label="Worker name" placeholder="Name (finance-runner-1)" maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/>
          <select className="ws-select" aria-label="Where the worker runs" value={form.location} onChange={e => setForm({ ...form, location: e.target.value === 'cloud' ? 'cloud' : 'local' })}>{PLACES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
          <select className="ws-select" aria-label="Worker expiry" value={form.ttl} onChange={e => setForm({ ...form, ttl: e.target.value })}>{EXPIRIES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
          <label className="ws-faint">Max active <input type="number" className="ws-input" aria-label="Max active tickets" min={1} max={16} value={form.maxActive} onChange={e => setForm({ ...form, maxActive: e.target.value })}/></label>
          <button type="button" className="settings-button" disabled={busy || !valid} onClick={create}>Create worker</button>
        </span></div>
        <fieldset className="server-worker-projects"><legend className="ws-faint">Projects it may work on</legend>
          {(projects ?? []).length === 0 ? <span className="ws-faint">No projects yet.</span>
            : (projects ?? []).map(p => <label key={p.id}><input type="checkbox" aria-label={`Project ${p.name}`} checked={form.projectIds.includes(p.id)} onChange={() => toggle(p.id)}/> {p.name}</label>)}
        </fieldset></div>
      {made && <div className="server-link server-worker-credential" data-worker-credential role="group" aria-label={`Credential for ${made.name}`}>
        <p><strong>Copy this credential now.</strong> It is shown once and cannot be shown again. Anyone who has it can run tickets as {made.name}.</p>
        <code>{made.token}</code>
        <span className="server-inline">
          <button type="button" className="settings-button secondary" onClick={() => void navigator.clipboard.writeText(made.token).then(() => notifySuccess('Credential copied.'))}><Copy size={12} aria-hidden="true"/> Copy credential</button>
          <button type="button" className="settings-button" onClick={() => setMade(null)}>I have saved it</button>
        </span>
      </div>}
      <div className="server-link server-worker-command" data-worker-command>
        <p>On the worker's machine, run (put the credential in <code>MUSTER_WORKER_TOKEN</code>; do not paste it into the command):</p>
        <code>{`MUSTER_WORKER_TOKEN=<credential> muster-server worker run --server ${origin()} --command /absolute/path/to/program`}</code>
        <button type="button" className="settings-button secondary" onClick={() => void navigator.clipboard.writeText(`MUSTER_WORKER_TOKEN=<credential> muster-server worker run --server ${origin()} --command /absolute/path/to/program`).then(() => notifySuccess('Command copied.'))}><Copy size={12} aria-hidden="true"/> Copy command</button>
      </div>
      {rows && rows.length > 0 ? <table className="server-table"><thead><tr><th>Worker</th><th>State</th><th>Projects</th><th>Max active</th><th>Last seen</th><th>Runs on</th><th/></tr></thead>
        <tbody>{rows.map(w => { const state = workerState(w); return <tr key={w.id}>
          <td><strong>{w.name}</strong>{w.synthetic && <span className="ws-chip" data-tone="faint">synthetic</span>}</td>
          <td><StateChip tone={tones[state]}>{state}</StateChip></td>
          <td>{names(w.projectIds)}</td><td>{w.maxActive}</td><td>{w.lastSeen ? when(w.lastSeen) : 'never'}</td><td>{place(w.location)}</td>
          <td><span className="server-inline">
            {state === 'active' && <button type="button" className="settings-button secondary" disabled={busy} onClick={() => act(() => server.invoke('server.workers.pause', { id: w.id }), `${w.name} is paused.`)}>Pause</button>}
            {state === 'paused' && <button type="button" className="settings-button secondary" disabled={busy} onClick={() => act(() => server.invoke('server.workers.resume', { id: w.id }), `${w.name} is running again.`)}>Resume</button>}
            {state !== 'revoked' && <button type="button" className="settings-button secondary" disabled={busy} onClick={() => setConfirming(w.id)}>Revoke</button>}
          </span></td></tr>; })}</tbody></table>
        : rows && <p className="projects-empty">No workers yet.</p>}
      {asking && <p className="server-link" role="group" aria-label={`Revoke ${asking.name}`}>Revoke {asking.name}? It stops at once and its credential cannot be used again.
        <button type="button" className="settings-button" disabled={busy} onClick={() => act(() => server.invoke('server.workers.revoke', { id: asking.id }).finally(() => setConfirming(null)), `${asking.name} was revoked.`)}>Confirm revoke</button>
        <button type="button" className="settings-button secondary" onClick={() => setConfirming(null)}>Cancel</button></p>}
    </>}
    {error && <p role="alert" className="settings-error">{error}</p>}
  </section>;
}
