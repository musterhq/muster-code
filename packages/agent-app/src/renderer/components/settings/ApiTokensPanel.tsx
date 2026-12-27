import React, { useCallback, useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { notifySuccess } from '../../store';
import type { ServerBridge } from '../../webHost.ts';
import { StateChip } from '../HubParts';
import { useServerAction } from './serverAction';

/**
 * Settings › Server › API tokens (administrators only, 13-1260B): the keys programs use to call this server as a person. The list
 * is what `server.tokens.list` answers with `all` (it never carries a token value); a new token lives in this component's state
 * until the person says they saved it. It is never listed again, stored or logged.
 */
export interface TokenRow { id: string; userId: string; name: string; prefix: string; createdAt: string; expiresAt: string | null; lastUsedAt: string | null; revokedAt: string | null }
type TokenState = 'active' | 'revoked' | 'expired';
const tones: Record<TokenState, 'ok' | 'danger' | 'faint'> = { active: 'ok', revoked: 'danger', expired: 'faint' };
const EXPIRIES = [['30d', '30 days'], ['90d', '90 days'], ['365d', '1 year']] as const;
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const when = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString() : '—';
export const tokenState = (t: Pick<TokenRow, 'revokedAt' | 'expiresAt'>, now = Date.now()): TokenState => t.revokedAt ? 'revoked' : t.expiresAt && Date.parse(t.expiresAt) <= now ? 'expired' : 'active';

export function ApiTokensPanel({ server }: { server: ServerBridge }): React.ReactElement {
  const [rows, setRows] = useState<TokenRow[] | null>(null), [names, setNames] = useState<Record<string, string>>({}), [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', ttl: '90d' }), [made, setMade] = useState<{ name: string; token: string } | null>(null), [confirming, setConfirming] = useState<string | null>(null);
  const { busy, guarded } = useServerAction();
  const reload = useCallback(() => {
    server.invoke<TokenRow[]>('server.tokens.list', { all: true }).then(list => { setRows(Array.isArray(list) ? list : []); setError(''); }, e => setError(errorText(e)));
    server.invoke<Array<{ id: string; username: string }>>('server.users.list').then(us => setNames(Object.fromEntries(us.map(u => [u.id, u.username]))), () => undefined);
  }, [server]);
  useEffect(reload, [reload]);
  const act = (run: () => Promise<unknown>, done?: string) => void guarded(() => run().then(() => { setError(''); if (done) notifySuccess(done); reload(); }, e => setError(errorText(e))));
  const create = () => act(async () => {
    const r = await server.invoke<{ token: string; record: TokenRow }>('server.tokens.create', { name: form.name.trim(), ttl: form.ttl });
    setMade({ name: r.record.name, token: r.token });
    setForm({ name: '', ttl: form.ttl });
  });
  const asking = rows?.find(t => t.id === confirming);
  return <section aria-label="API tokens" id="server-tokens" tabIndex={-1}>
    <h3 className="preference-group-title">API tokens</h3>
    <p className="project-edit-hint ws-settings-hint">An API token lets a program call this server as you. The token is shown once, when you make it. Revoke one at any time and it stops working at once.</p>
    <div className="preference-group"><div className="preference-row"><span className="preference-copy"><strong>Create a token</strong><span>It is made for your own account.</span></span>
      <span className="preference-control server-inline">
        <input type="text" className="ws-input" aria-label="Token name" placeholder="Name (nightly-report)" maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/>
        <select className="ws-select" aria-label="Token expiry" value={form.ttl} onChange={e => setForm({ ...form, ttl: e.target.value })}>{EXPIRIES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
        <button type="button" className="settings-button" disabled={busy || !form.name.trim()} onClick={create}>Create token</button>
      </span></div></div>
    {made && <div className="server-link server-worker-credential" data-token-credential role="group" aria-label={`Token ${made.name}`}>
      <p><strong>Copy this token now.</strong> It is shown once and cannot be shown again. Anyone who has it can use this server as you.</p>
      <code>{made.token}</code>
      <span className="server-inline">
        <button type="button" className="settings-button secondary" onClick={() => void navigator.clipboard.writeText(made.token).then(() => notifySuccess('Token copied.'))}><Copy size={12} aria-hidden="true"/> Copy token</button>
        <button type="button" className="settings-button" onClick={() => setMade(null)}>I have saved it</button>
      </span>
    </div>}
    {rows && rows.length > 0 ? <table className="server-table server-table-wide"><thead><tr><th>Token</th><th>Person</th><th>Starts with</th><th>Expires</th><th>Last used</th><th>State</th><th/></tr></thead>
      <tbody>{rows.map(t => { const state = tokenState(t); return <tr key={t.id}>
        <td><strong>{t.name}</strong></td><td>{names[t.userId] ? `@${names[t.userId]}` : '—'}</td><td><code>{t.prefix}…</code></td>
        <td>{t.expiresAt ? when(t.expiresAt) : 'never'}</td><td>{t.lastUsedAt ? when(t.lastUsedAt) : 'never'}</td>
        <td><StateChip tone={tones[state]}>{state}</StateChip></td>
        <td>{state === 'active' && <button type="button" className="settings-button secondary" disabled={busy} aria-label={`Revoke token ${t.name}`} onClick={() => setConfirming(t.id)}>Revoke</button>}</td></tr>; })}</tbody></table>
      : rows && <p className="projects-empty">No API tokens yet.</p>}
    {asking && <p className="server-link" role="group" aria-label={`Revoke ${asking.name}`}>Revoke the token {asking.name}? Anything using it stops working at once.
      <button type="button" className="settings-button" disabled={busy} onClick={() => act(() => server.invoke('server.tokens.revoke', { id: asking.id }).finally(() => setConfirming(null)), `${asking.name} was revoked.`)}>Confirm revoke</button>
      <button type="button" className="settings-button secondary" onClick={() => setConfirming(null)}>Cancel</button></p>}
    {error && <p role="alert" className="settings-error">{error}</p>}
  </section>;
}
