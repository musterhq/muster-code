import React, { useEffect, useRef, useState } from 'react';
import { Bell, Check, Circle, Inbox as Mailbox, RefreshCw, ExternalLink } from 'lucide-react';
import type { Space, Result } from '../main/enterprise/session';
import type { Preview } from './Documents';
import { AgentAvatar } from './AgentAvatar';
import './Inbox.css';

type Item = Result['rows'][number];

export function Inbox({
  space,
  open,
  observe,
}: {
  space: Space;
  open: (item: Preview) => void;
  observe: (items: Item[]) => void;
}) {
  const [rows, setRows] = useState<Item[]>([]);
  const [unread, setUnread] = useState(false);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(true);
  const version = useRef(0);
  async function reload(row?: Item) {
    const id = ++version.current;
    setBusy(true);
    try {
      const result = (await window.entry.run(row ? 'mark' : 'inbox', {
        workspace: space.id,
        ...(row ? { item: row.id, read: row.read === '1' ? '0' : '1' } : {}),
      })) as Result;
      if (id !== version.current) return;
      setRows(result.rows);
      observe(result.rows);
      setError(false);
    } catch {
      if (id === version.current) {
        setRows([]);
        setError(true);
      }
    } finally {
      if (id === version.current) setBusy(false);
    }
  }
  useEffect(() => {
    setRows([]);
    setSelected('');
    const refresh = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    void reload();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => {
      version.current++;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [space.id]);
  const visible = unread ? rows.filter((r) => r.read !== '1') : rows;
  return (
    <div className="inbox-list">
      <div className="inbox-toolbar">
        <button aria-pressed={!unread} onClick={() => setUnread(false)}>
          All
        </button>
        <button aria-pressed={unread} onClick={() => setUnread(true)}>
          Unread {rows.filter((r) => r.read !== '1').length}
        </button>
        <button disabled={busy} aria-label="Check inbox" title="Check inbox" onClick={() => void reload()}>
          <RefreshCw className={busy ? 'spin' : ''} />
        </button>
      </div>
      {error ? (
        <p role="alert">Couldn’t verify your access. Check your connection and retry.</p>
      ) : visible.length === 0 ? (
        <div className="empty">
          <Mailbox />
          <h2>{busy ? 'Checking for updates…' : unread ? 'You’re caught up' : 'No updates yet'}</h2>
          <p>Assigned tasks and private agent updates for {space.name} appear here.</p>
        </div>
      ) : (
        visible.map((r) => (
          <div className="inbox-item" key={r.id}>
            <button
              className="inbox-open"
              aria-expanded={selected === r.id}
              onClick={() => {
                if (r.record_id && space.record_types.includes(r.record_type))
                  open({ kind: 'record', doctype: r.record_type, id: r.record_id, title: r.title });
                setSelected(selected === r.id ? '' : r.id);
              }}
            >
              {r.source === 'Agent' ? <AgentAvatar avatar={space.agent_avatar} /> : <Bell />}
              <span>
                <small>
                  {r.source === 'Agent' ? r.title : r.source} · {r.creation.slice(0, 16)}
                </small>
                <span className={r.read === '1' ? 'seen' : 'unseen'}>
                  {r.record_id || (r.source === 'Agent' ? r.detail.slice(0, 85) : r.title)}
                </span>
                {(selected === r.id || r.record_id || r.source !== 'Agent') && (
                  <span className="inbox-description">{r.detail}</span>
                )}
              </span>
              {r.record_id && space.record_types.includes(r.record_type) && <ExternalLink />}
            </button>
            <button
              disabled={busy}
              aria-label={r.read === '1' ? 'Mark unread' : 'Mark read'}
              title={r.read === '1' ? 'Mark unread' : 'Mark read'}
              onClick={() => void reload(r)}
            >
              {r.read === '1' ? <Check /> : <Circle size={10} fill="currentColor" />}
            </button>
          </div>
        ))
      )}
    </div>
  );
}
