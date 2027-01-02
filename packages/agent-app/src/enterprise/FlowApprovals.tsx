import React, { useEffect, useId, useRef, useState } from 'react';
import {startActiveInterval} from '../renderer/windowActivity';
import type { FlowRow } from '../main/enterprise/session';
import { CheckCircle2, ClipboardCheck, XCircle } from 'lucide-react';
import './FlowApprovals.css';

type Decision = 'approve' | 'deny';
const statusLabels: Record<string, string> = { pending: 'Pending', applied: 'Applied', denied: 'Declined', expired: 'Expired' };
function preview(details: string, pending: boolean): [string,string][] {
  let data: unknown;
  try { data = JSON.parse(details); } catch { return [['Details', details]]; }
  if (data == null) return [];
  if (typeof data !== 'object') return [[pending ? 'Details' : 'Record', String(data)]];
  const pairs: [string,string][] = [];
  function add(obj: Record<string, unknown>) {
    for (const [key, value] of Object.entries(obj)) {
      if (key === 'arguments' && value && typeof value === 'object') { add(value as Record<string, unknown>); continue; }
      const label = (key.slice(0, 1).toUpperCase() + key.slice(1)).replaceAll('_', ' ');
      const text = Array.isArray(value) ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value);
      pairs.push([label, text === '' ? 'Clear this field' : text]);
    }
  }
  add(data as Record<string, unknown>);
  return pairs;
}

/** An automatic order's merge request: the same card, with merge wording and a link to the pull request. */
export const MERGE_TOOL = 'muster__merge_pull_request';
const pullRequest = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/pull\/\d{1,9}$/;

const staleMessage = 'This request changed before your decision was saved. The list has been refreshed; review it again.';

export function FlowApprovals({ workspace }: { workspace: string }) {
  const [rows, setRows] = useState<FlowRow[]>([]);
  const [confirm, setConfirm] = useState<{ row: FlowRow; decision: Decision } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const current = useRef(workspace);
  current.current = workspace;
  const titleId = useId();
  const bodyId = useId();

  async function load() {
    const id = ++version.current;
    const target = workspace;
    try {
      const result = (await window.entry.run('flow_pending', { workspace: target })) as { rows: FlowRow[] };
      if (id !== version.current || target !== current.current) return;
      setRows(result.rows);
    } catch {
      if (id !== version.current || target !== current.current) return;
      setRows([]);
    }
  }

  useEffect(() => {
    setRows([]);
    setConfirm(null);
    setError('');
    setBusy(false);
    void load();
    const refresh = () => { if (document.visibilityState === 'visible' && !document.querySelector('.flow-approval-confirm')) void load(); };
    window.addEventListener('focus', refresh);
    const stopTimer = startActiveInterval(refresh, 30000, 'visible');
    return () => {
      stopTimer();
      window.removeEventListener('focus', refresh);
      version.current++;
    };
  }, [workspace]);

  async function decide(row: FlowRow, decision: Decision) {
    const id = ++version.current;
    const target = workspace;
    setBusy(true);
    setError('');
    try {
      const result = (await window.entry.run('flow_decide', { workspace: target, request_id: row.request_id, decision })) as {
        rows: FlowRow[];
      };
      if (id !== version.current || target !== current.current) return;
      const receipt = result.rows.find((item) => item.request_id === row.request_id);
      if (!receipt || receipt.status === 'pending') throw new Error('No decision receipt');
      setRows((items) => items.map((item) => item.request_id === row.request_id
        ? { ...receipt, title: item.title, tool: item.tool, created: item.created } : item));
      setConfirm(null);
      setBusy(false);
    } catch {
      if (id !== version.current || target !== current.current) return;
      setConfirm(null);
      setBusy(false);
      setError(staleMessage);
      void load();
    }
  }

  if (!rows.length && !error) return null;
  return (
    <section className="flow-approvals" aria-label="Flow change approvals">
      <h3 className="flow-approvals-title">{rows.some(r => r.status === 'pending') ? 'Needs your review' : 'Reviewed changes'}</h3>
      {error && (
        <p className="flow-approvals-error" role="alert">
          {error}
        </p>
      )}
      <ul className="flow-approvals-list">
        {rows.map((row) => {
          const fields = preview(row.details, row.status === 'pending');
          const Icon = row.status === 'pending' ? ClipboardCheck : row.status === 'applied' ? CheckCircle2 : XCircle;
          const asking = confirm?.row.request_id === row.request_id ? confirm : null;
          const merge = row.tool === MERGE_TOOL;
          return (
            <li key={row.request_id} className="flow-approval">
              <div className="flow-approval-head">
                <Icon aria-hidden="true" size={19} /><strong>{row.title}</strong>
                <span className={'flow-approval-status flow-approval-' + row.status}>{statusLabels[row.status]}</span>
              </div>
              <small className="flow-approval-meta">
                {merge ? 'Automatic order' : 'Frappe Flow'}{row.created ? ' · ' + row.created.slice(0, 16).replace('T',' ') : ''}
              </small>
              {fields.length > 0 && (
                <dl className="flow-approval-preview">
                  {fields.map(([key, value], index) => (
                    <div key={index}><dt>{key}</dt><dd>{merge && pullRequest.test(value)
                      ? <button type="button" className="flow-approval-link"
                          onClick={() => void window.entry.run('openPullRequest', {url: value})}>{value}</button>
                      : value}</dd></div>
                  ))}
                </dl>
              )}
              {row.status === 'pending' && !asking && (
                <div className="flow-approval-actions">
                  <button type="button" disabled={busy || !!confirm} onClick={() => setConfirm({ row, decision: 'approve' })}>
                    Approve
                  </button>
                  <button type="button" disabled={busy || !!confirm} onClick={() => setConfirm({ row, decision: 'deny' })}>
                    Decline
                  </button>
                </div>
              )}
              {asking && (
                <div className="flow-approval-confirm" role="alertdialog" aria-labelledby={titleId} aria-describedby={bodyId}>
                  <p id={titleId}>
                    <strong>{asking.decision === 'approve' ? (merge ? 'Approve' : 'Apply') : 'Decline'} “{row.title}”?</strong>
                  </p>
                  <p id={bodyId}>
                    {merge
                      ? asking.decision === 'approve'
                        ? 'The pull request will be merged into main and released. The model review already passed.'
                        : 'The pull request stays open and nothing is merged.'
                      : asking.decision === 'approve'
                        ? 'The proposed Flow changes will be applied to this workspace.'
                        : 'The proposed Flow changes will be discarded.'}
                  </p>
                  <div className="flow-approval-actions">
                    <button type="button" disabled={busy} onClick={() => void decide(row, asking.decision)}>
                      {asking.decision === 'approve' ? (merge ? 'Merge' : 'Apply changes') : (merge ? 'Decline merge' : 'Decline changes')}
                    </button>
                    <button type="button" autoFocus disabled={busy} onClick={() => setConfirm(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
