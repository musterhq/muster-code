import React, { useEffect, useRef, useState } from 'react';
import type { Result } from '../main/enterprise/session';
import { feedKey, postTime } from './mattermost-view';

type Row = Result['rows'][number];

function initials(name = '') {
  const parts = name.split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts[1]?.[0] || '')).toUpperCase();
}

export function Mattermost({ workspace }: { workspace: string }) {
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<Row>();
  const [root, setRoot] = useState('');
  const [feed, setFeed] = useState<{ key: string; rows: Row[] }>({ key: '', rows: [] });
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState({ key: '', text: '' });
  const [account, setAccount] = useState(workspace);
  if (account !== workspace) {
    setAccount(workspace);
    setChannel(undefined);
    setRoot('');
    setDraft('');
    setFeed({ key: '', rows: [] });
    setFailure({ key: '', text: '' });
  }
  const [refresh, setRefresh] = useState(0);
  const sending = useRef(false);
  const destination = { workspace, channel: channel?.id || '', root };
  const key = feedKey(workspace, open, destination.channel, root);
  const rows = feed.key === key ? feed.rows : [];
  const error = failure.key === key ? failure.text : '';
  const setError = (text: string) => setFailure({ key, text });
  const go = (next: () => void) => {
    setFeed({ key: '', rows: [] });
    setFailure({ key: '', text: '' });
    setDraft('');
    next();
  };

  useEffect(() => {
    let live = true, pending = false;
    if (!open) return;
    async function read() {
      if (pending || sending.current || document.visibilityState === 'hidden') return;
      pending = true;
      setBusy(true);
      try {
        const data = (await window.entry.run('mattermost_read', destination)) as Result;
        if (live) {
          setFeed({ key, rows: Array.isArray(data?.rows) ? data.rows : [] });
          setError('');
        }
      } catch {
        if (live) {
          setFeed({ key, rows: [] });
          setError('Couldn’t load Mattermost. Check My connections and your channel membership.');
        }
      } finally {
        pending = false;
        if (live) setBusy(false);
      }
    }
    void read();
    const timer = setInterval(read, 30000);
    window.addEventListener('focus', read);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', read);
    };
  }, [workspace, channel, root, open, refresh]);

  async function send() {
    if (busy || sending.current || !channel || !draft.trim()) return;
    sending.current = true;
    setBusy(true);
    try {
      await window.entry.run('mattermost_send', { ...destination, body: draft.trim() });
      setDraft('');
      setRefresh((n) => n + 1);
    } catch {
      setFeed({ key, rows: [] });
      setError('Send unconfirmed. Refresh the conversation before sending again. Your draft is here.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const locked = busy || !!draft;
  return (
    <section className="source-feed mattermost" aria-label="Mattermost">
      <div>
        <button aria-pressed={open} disabled={locked} onClick={() => go(() => {
          setOpen(!open);
          setChannel(undefined);
          setRoot('');
        })}>Mattermost</button>
        {open && channel && <button disabled={locked} onClick={() => go(() => root ? setRoot('') : setChannel(undefined))}>
          {root ? 'Back to #' + channel.title : 'All channels'}
        </button>}
        {open && <button disabled={busy} onClick={() => setRefresh((n) => n + 1)}>Refresh</button>}
      </div>
      {open && <>
        <small>{channel ? '#' + channel.title + (root ? ' · Thread' : ' · Recent messages') : 'Approved channels'}</small>
        {error ? <p role="alert">{error}</p> : !rows.length && <p>{busy ? 'Checking…' : channel ? 'No messages yet' : 'No available channels'}</p>}
        {rows.map((item) => !channel ? (
          <button className="inbox-open" key={item.id} onClick={() => go(() => setChannel(item))}>#{item.title}</button>
        ) : (
          <article className="inbox-item" key={item.id}>
            <span className="mm-initials" aria-hidden>{initials(item.author)}</span>
            <div>
              <small>
                <b>@{item.author}</b>
                {postTime(item.creation) && <time dateTime={postTime(item.creation)!.toISOString()} title={postTime(item.creation)!.toLocaleString()}>
                  {postTime(item.creation)!.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                </time>}
              </small>
              <span className="inbox-description">{item.body}</span>
            </div>
            {!root && <button disabled={locked} onClick={() => go(() => setRoot(item.root))}>Open thread</button>}
          </article>
        ))}
        {channel && <footer>
          <textarea value={draft} disabled={sending.current} maxLength={4000}
            aria-label={root ? 'Reply in thread' : 'Message channel'}
            placeholder={root ? 'Reply in thread' : 'Message #' + channel.title}
            onChange={(e) => setDraft(e.target.value)} />
          <div className="mm-actions">
          {draft && <button disabled={busy} onClick={() => setDraft('')}>Discard</button>}
          <button className="primary" disabled={busy || !!error || !draft.trim()} onClick={() => void send()}>
            {root ? 'Send reply' : 'Send message'}
          </button>
          </div>
        </footer>}
      </>}
    </section>
  );
}
