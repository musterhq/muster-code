import React, { useCallback, useEffect, useState } from 'react';
import { notifySuccess } from '../../store';
import type { ServerBridge } from '../../webHost.ts';
import { StateChip } from '../HubParts';
import { useServerAction } from './serverAction';

/**
 * Settings › Server › Tool rules (administrators only, 13-1260C): the rules that decide what a run nobody is watching may do.
 * What is shown is `server.policy.get`; a change is `server.policy.set`, which checks the whole list and either saves it or refuses it with a
 * reason. A refused save changes nothing: the rules shown stay as they were and the draft stays in the box so it can be fixed.
 */
export interface PolicyViewRow { status: 'ok' | 'missing' | 'unloadable'; reason?: string; mode: 'enforce' | 'dry-run'; rules: Array<Record<string, unknown>>; defaults: Array<{ id: string; text: string }>; facts: string[]; actions: string[] }
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const usable = (v: unknown): v is PolicyViewRow => !!v && Array.isArray((v as PolicyViewRow).rules) && Array.isArray((v as PolicyViewRow).defaults);
const pretty = (rules: unknown) => JSON.stringify(rules, null, 2);
const list = (v: unknown) => Array.isArray(v) ? v.join(', ') : String(v);
const describe = (r: Record<string, unknown>) => {
  const when = r.when && typeof r.when === 'object' ? Object.entries(r.when as Record<string, unknown>).map(([k, v]) => `${k} ${v && typeof v === 'object' && !Array.isArray(v) ? `is not ${list((v as { not: unknown }).not)}` : `is ${list(v)}`}`).join(' and ') : '';
  return `${r.effect === 'permit' ? 'Allow' : 'Refuse'} ${r.action === '*' ? 'any action' : list(r.action)}${when ? ` when ${when}` : ''}.`;
};

/** `server.policy.replay` (13-1440D): the rules tried against the recorded tool decisions; nothing is saved. */
export interface PolicyReplayRow { replayed: number; mode: 'enforce' | 'dry-run'; draft: boolean; allowed: number; refused: number; noted: number; changed: number;
  examples: Array<{ tool: string; initiator: string; action: string; before: string; after: string; rule: string; at: string }> }
const calls = (n: number) => `${n} ${n === 1 ? 'call' : 'calls'}`;

/** Replay before rollout (13-1440E): the draft in the box, tried against what the server recorded, before anyone saves it. */
function ReplayResult({ r }: { r: PolicyReplayRow }): React.ReactElement {
  if (!r.replayed) return <p className="project-edit-hint ws-settings-hint" role="status">No tool decisions are recorded yet, so there is nothing to replay.</p>;
  return <div className="server-replay" role="status" aria-label="Replay result">
    <p className="project-edit-hint ws-settings-hint">Of the last {calls(r.replayed)} the rules decided, {r.draft ? 'this draft' : 'the saved rules'} would allow {r.allowed}, refuse {r.refused}{r.noted ? ` and only note ${r.noted} (dry run)` : ''}. {r.changed ? `${calls(r.changed)} would be decided differently from what happened.` : 'Nothing would be decided differently.'} Nothing was saved.</p>
    {r.examples.length > 0 && <ul className="server-rule-list">{r.examples.map((e, i) => <li key={i} data-replay-example><strong>{e.tool}</strong> by a {e.initiator} ({e.action}): {e.before}, would be {e.after}{e.rule !== 'none' ? <span className="ws-faint"> · {e.rule}</span> : null}</li>)}</ul>}
  </div>;
}

export function ToolRulesPanel({ server }: { server: ServerBridge }): React.ReactElement {
  const [view, setView] = useState<PolicyViewRow | null>(null), [draft, setDraft] = useState(''), [error, setError] = useState(''), [dirty, setDirty] = useState(false);
  const [replay, setReplay] = useState<PolicyReplayRow | null>(null);
  const { busy, guarded } = useServerAction();
  const load = useCallback(() => {
    server.invoke<PolicyViewRow>('server.policy.get').then(v => { if (!usable(v)) { setError('The server did not return its tool rules.'); return; } setView(v); setError(''); setDirty(d => { if (!d) setDraft(pretty(v.rules)); return d; }); }, e => setError(errorText(e)));
  }, [server]);
  useEffect(load, [load]);
  const save = (input: { mode?: PolicyViewRow['mode']; rules?: unknown }, done: string) => void guarded(() => server.invoke<PolicyViewRow>('server.policy.set', input).then(v => {
    if (!usable(v)) { setError('The server did not return its tool rules.'); return; }
    setView(v); setError(''); if (input.rules !== undefined) { setDraft(pretty(v.rules)); setDirty(false); } notifySuccess(done);
  }, e => setError(errorText(e))));
  const saveRules = () => {
    let rules: unknown;
    try { rules = JSON.parse(draft); } catch { setError('The rules are not valid JSON. Nothing was saved.'); return; }
    save({ rules }, 'Rules saved.');
  };
  const replayDraft = () => {
    let rules: unknown;
    try { rules = JSON.parse(draft); } catch { setError('The rules are not valid JSON. Nothing was replayed.'); setReplay(null); return; }
    void guarded(() => server.invoke<PolicyReplayRow>('server.policy.replay', { rules }).then(r => { setReplay(r); setError(''); }, e => { setReplay(null); setError(errorText(e)); }));
  };
  const dry = view?.mode === 'dry-run';
  return <section aria-label="Tool rules" id="server-tool-rules" tabIndex={-1}>
    <h3 className="preference-group-title">Tool rules</h3>
    <p className="project-edit-hint ws-settings-hint">These rules decide what a run nobody is watching may do: automations, channel messages, hand-offs and workers. A person at the keyboard is asked as usual. Muster’s built-in rules always apply.</p>
    {view && view.status !== 'ok' && <p className="project-edit-hint ws-settings-hint" role="status">{view.status === 'missing' ? 'No rule table is saved yet. The built-in rules apply.' : `The saved rules could not be read${view.reason ? `: ${view.reason}` : ''}. Save a valid list to replace them.`}</p>}
    {view && <>
      <div className="preference-group"><div className="preference-row"><span className="preference-copy"><strong>Dry run</strong>
        <span>{dry ? 'Rules are only recorded: a call that would be refused is allowed and noted in the audit log.' : 'Rules are enforced: a call a rule refuses is stopped.'}</span></span>
        <span className="preference-control server-inline"><StateChip tone={dry ? 'warn' : 'ok'}>{dry ? 'Dry run' : 'Enforcing'}</StateChip>
          <input type="checkbox" role="switch" aria-label="Dry run" checked={dry} disabled={busy} onChange={e => save({ mode: e.target.checked ? 'dry-run' : 'enforce' }, e.target.checked ? 'Dry run is on.' : 'Rules are enforced.')}/></span></div></div>
      <h4 className="preference-group-title">Your rules</h4>
      {view.rules.length > 0 ? <ul className="server-rule-list">{view.rules.map((r, i) => <li key={String(r.id ?? i)} data-rule><strong>{String(r.id ?? `Rule ${i + 1}`)}</strong> {describe(r)}{r.note ? <span className="ws-faint"> {String(r.note)}</span> : null}</li>)}</ul> : <p className="projects-empty">No rules of your own yet.</p>}
      <h4 className="preference-group-title">Built in</h4>
      <ul className="server-rule-list">{view.defaults.map(d => <li key={d.id} data-default>{d.text}</li>)}</ul>
      <div className="preference-group server-stack"><div className="preference-row"><span className="preference-copy"><strong>Edit your rules</strong>
        <span>A list in JSON. The server checks every rule before it saves any; if one is wrong nothing changes. Facts: {(view.facts ?? []).join(', ')}. Actions: {(view.actions ?? []).join(', ')}.</span></span>
        <span className="preference-control server-inline"><button type="button" className="settings-button secondary" disabled={busy} onClick={replayDraft}>Replay before rollout</button>
          <button type="button" className="settings-button" disabled={busy || !dirty} onClick={saveRules}>Save rules</button></span></div>
        <textarea className="ws-input server-rule-editor" aria-label="Rules (JSON)" rows={8} spellCheck={false} value={draft} onChange={e => { setDraft(e.target.value); setDirty(true); setReplay(null); }}/>
        {replay && <ReplayResult r={replay}/>}</div>
    </>}
    {error && <p role="alert" className="settings-error">{error}</p>}
  </section>;
}
