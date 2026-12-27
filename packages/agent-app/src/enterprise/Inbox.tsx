import React, { useEffect, useRef, useState } from 'react';
import { Bell, Check, Circle, Inbox as Mailbox, RefreshCw, ExternalLink } from 'lucide-react';
import type { Space, Result } from '../main/enterprise/session';
import type { Preview } from './Documents';
import { AgentAvatar } from './AgentAvatar';
import { Mattermost } from './Mattermost';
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
  const [expandedId, setSelected] = useState('');
  // A delivery receipt opens the existing Task. Its channel never makes it a new request.
  const selected = rows.find(
    (row) => row.id === expandedId && !(row.record_type === 'Task' && row.record_id),
  )?.id;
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
      {space.mattermost && <Mattermost key={space.id} workspace={space.id} />}
      <SourceFeed space={space} />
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

const outside = {
  gmail: ['Gmail', 'in:inbox'],
  whatsapp: ['WhatsApp', '*'],
  autodesk: ['AutoCAD', '.dwg'],
} as const;
type Channel = keyof typeof outside;
function SourceFeed({ space }: { space: Space }) {
  const [selected, select] = useState<Channel>();
  const [items, show] = useState<Item[]>();
  const [notice, note] = useState('');
  const choices = (Object.keys(outside) as Channel[]).filter((k) => space[k]);
  useEffect(() => {
    let live = true,
      pending = false;
    show(undefined);
    note('');
    if (!selected || !space[selected]) return;
    const service = selected;
    async function load() {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const result = (await window.entry.run('search', {
          workspace: space.id,
          service,
          query: outside[service][1],
        })) as Result;
        if (live) {
          show(result.rows);
          note('');
        }
      } catch {
        if (live) {
          show(undefined);
          note('Check your account in My connections and try again.');
        }
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = setInterval(load, 30000);
    window.addEventListener('focus', load);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [selected, space.id]);
  if (!choices.length) return null;
  async function open(row: Item) {
    if (!row.url || selected === 'whatsapp') return;
    try {
      const target = await window.entry.run('source', { url: row.url });
      if (typeof target !== 'string' || !space.browser || !space.browser_hosts.includes(new URL(target).host))
        throw Error();
      window.dispatchEvent(
        new CustomEvent('muster:work-link', { detail: { url: target, workspace: space.id } })
      );
    } catch {
      note('Your organisation hasn’t enabled this website in the work pane.');
    }
  }
  return (
    <section className="source-feed">
      <div>
        {choices.map((source) => (
          <button
            key={source}
            aria-pressed={selected === source}
            onClick={() => {
              show(undefined);
              select(selected === source ? undefined : source);
            }}
          >
            {outside[source][0]}
          </button>
        ))}
      </div>
      {selected && (
        <>
          <small>
            {notice ||
              (items
                ? items.length
                  ? 'Recent results · Read only'
                  : 'No matching updates'
                : 'Checking for updates…')}
          </small>
          {items?.map((r, i) => (
            <button key={i} type="button" className="inbox-open" disabled={!r.url} onClick={() => void open(r)}>
              <span>
                {r.title}
                <small>{r.detail}</small>
              </span>
              {r.url && <ExternalLink />}
            </button>
          ))}
        </>
      )}
    </section>
  );
}
