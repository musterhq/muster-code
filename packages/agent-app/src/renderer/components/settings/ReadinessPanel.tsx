import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ServerBridge } from '../../webHost.ts';
import { StateChip } from '../HubParts';
import { useServerAction } from './serverAction';

/**
 * Settings › Server › Readiness (administrators only, 13-1260A): one line per thing a server needs before people rely on it.
 * Everything shown is what `server.readiness` answers; the server builds it without paths, keys or tokens and refuses everyone
 * but owners and admins. This view only presents it and asks again.
 */
export interface ReadinessCheck { id: string; name: string; status: 'ok' | 'warn' | 'fail'; detail: string }
export interface ReadinessReport { ok: boolean; checkedAt: string; checks: ReadinessCheck[] }
const tones = { ok: 'ok', warn: 'warn', fail: 'danger' } as const;
const words = { ok: 'Ready', warn: 'Check', fail: 'Needs attention' } as const;
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

export function ReadinessPanel({ server }: { server: ServerBridge }): React.ReactElement {
  const [report, setReport] = useState<ReadinessReport | null>(null), [error, setError] = useState('');
  const { busy, guarded } = useServerAction();
  const run = useCallback(() => guarded(() => server.invoke<ReadinessReport>('server.readiness').then(r => { if (Array.isArray(r?.checks)) { setReport(r); setError(''); } else setError('The server did not return a readiness report.'); }, e => setError(errorText(e)))), [server, guarded]);
  useEffect(() => { void run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const bad = report?.checks.filter(c => c.status === 'fail').length ?? 0, warn = report?.checks.filter(c => c.status === 'warn').length ?? 0;
  const summary = !report ? 'Checking…' : bad ? `${bad} ${bad === 1 ? 'thing needs' : 'things need'} attention${warn ? `, ${warn} to check` : ''}.` : warn ? `Ready to use. ${warn} ${warn === 1 ? 'thing is' : 'things are'} worth a look.` : 'Everything checked is ready.';
  return <section aria-label="Readiness" id="server-readiness" tabIndex={-1}>
    <h3 className="preference-group-title">Readiness</h3>
    <div className="preference-group"><div className="preference-row"><span className="preference-copy"><strong data-readiness-summary role="status">{summary}</strong>
      <span>{report ? `Checked ${new Date(report.checkedAt).toLocaleString()}.` : 'Asks this server about its storage, sign-in, secure connection, audit log, tool rules, channels, workers and backups.'}</span></span>
      <span className="preference-control"><button type="button" className="settings-button secondary" disabled={busy} onClick={() => void run()}><RefreshCw size={13} aria-hidden="true"/> Check again</button></span></div></div>
    {report && <table className="server-table server-table-names"><thead><tr><th>Check</th><th>State</th><th>What it found</th></tr></thead>
      <tbody>{report.checks.map(c => <tr key={c.id} data-check={c.id}><td><strong>{c.name}</strong></td><td><StateChip tone={tones[c.status]}>{words[c.status]}</StateChip></td><td>{c.detail}</td></tr>)}</tbody></table>}
    {error && <p role="alert" className="settings-error">{error}</p>}
  </section>;
}
