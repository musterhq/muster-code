import React, { useEffect, useRef, useState } from 'react';
import {startActiveInterval} from '../renderer/windowActivity';
import { Bell, Check, Circle, Inbox as Mailbox, RefreshCw, ExternalLink } from 'lucide-react';
import type { Space, Result } from '../main/enterprise/session';
import type { Preview } from './Documents';
import { AgentAvatar } from './AgentAvatar';
import { Mattermost } from './Mattermost';
import { FlowApprovals } from './FlowApprovals';
import './Inbox.css';

type Item = Result['rows'][number];

export function Inbox({
  space,
  open,
  observe,
  canReview=true,
  workspaces = [],
  go,
}: {
  space: Space;
  open: (item: Preview) => void;
  canReview?:boolean;
  observe: (items: Item[]) => void;
  workspaces?: Space[];
  go?: (workspace: string, conversation: string, task?: string) => void;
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
  const saving = useRef(false);
  async function reload(row?: Item) {
    if (saving.current) return false;
    saving.current = !!row;
    const id = ++version.current;
    setBusy(true);
    try {
      const result = (await window.entry.run(row ? 'mark' : 'inbox', {
        workspace: space.id,
        ...(row ? { item: row.id, read: row.read === '1' ? '0' : '1' } : {}),
      })) as Result;
      if (id !== version.current) return false;
      setRows(result.rows);
      observe(result.rows);
      setError(false);
      return true;
    } catch {
      if (id === version.current) {
        setRows([]);
        setError(true);
      }
    } finally {
      if (id === version.current) {
        saving.current = false;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    setRows([]);
    setSelected('');
    const refresh = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    void reload();
    const stopTimer = startActiveInterval(refresh, 30000, 'visible');
    window.addEventListener('focus', refresh);
    return () => {
      version.current++;
      saving.current = false;
      stopTimer();
      window.removeEventListener('focus', refresh);
    };
  }, [space.id]);
  const visible = unread ? rows.filter((r) => r.read !== '1' || r.id === selected) : rows;
  return (
    <div className="inbox-list">
      {space.mattermost && <Mattermost key={space.id} workspace={space.id} />}
      {canReview ? <FlowApprovals key={space.id} workspace={space.id} /> :
        <p className="work-approval-note">Sign in with your own employee account to review proposed changes. The shared Administrator account can’t approve them.</p>}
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
        visible.map((r) => {
          const thread = r.source === 'Agent' && !r.record_id && space.agent && go ? r.conversation : undefined;
          const label = r.origin || (r.source === 'Agent' ? r.title : r.source);
          const detail = r.source === 'Agent' ? r.detail.replace(/\*\*([^*\n]+)\*\*/g, '$1') : r.detail;
          const lead = r.record_id || (r.source === 'Agent' ? (selected === r.id ? detail : detail.slice(0, 85)) : r.title);
          let body = (detail || '').trim();
          if (lead && body.startsWith(lead)) body = body.slice(lead.length).replace(/^[\s:·,.-]+/, '');
          if (body === label) body = '';
          return [
          <div className="inbox-item" key={r.id}>
            <button
              className="inbox-open"
              aria-expanded={thread ? undefined : selected === r.id}
              title={thread ? 'Open chat' : undefined}
              disabled={saving.current}
              onClick={async () => {
                const expanding = selected !== r.id;
                if (expanding && r.read === '0' && !(await reload(r))) return;
                if (thread && go) {
                  go(space.id, thread);
                  return;
                }
                if (r.record_id && space.record_types.includes(r.record_type))
                  open({ kind: 'record', doctype: r.record_type, id: r.record_id, title: r.title });
                setSelected(selected === r.id ? '' : r.id);
              }}
            >
              {r.source === 'Agent' ? <AgentAvatar avatar={space.agent_avatar} /> : <Bell />}
              <span>
                <small>
                  <span className="inbox-source">{label}</span>
                  {r.sender && <span className="inbox-sender"> · From {r.sender}</span>} · {r.creation.slice(0, 16)}
                </small>
                {lead && lead !== label && <span className={r.read === '1' ? 'seen' : 'unseen'}>{lead}</span>}
                {body && (selected === r.id || r.record_id || r.source !== 'Agent') && (
                  <span className="inbox-description">{body}</span>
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
          </div>,
          selected === r.id && go && supported(r) ? (
            <TaskOffer key={space.id + ':' + r.id} space={space} row={r} workspaces={workspaces} go={go} />
          ) : null,
          ];
        })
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
    const stopTimer = startActiveInterval(load, 30000, 'visible');
    window.addEventListener('focus', load);
    return () => {
      live = false;
      stopTimer();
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

const sources = /\b(gmail|whatsapp|mattermost|google chat)\b/i;
function supported(row: Item) {
  return sources.test(row.origin || '') || sources.test(row.source || '');
}
type Phase = 'checking' | 'hidden' | 'offer' | 'starting' | 'started' | 'error';
const labels: Record<string, string> = {
  queued: 'Queued',
  running: 'In progress',
  review: 'Ready for review',
  failed: 'Failed',
  blocked: 'Blocked',
};
const steps = ['queued', 'running', 'review'] as const;
export function TaskOffer({
  space,
  row,
  workspaces,
  go,
}: {
  space: Space;
  row: Item;
  workspaces: Space[];
  go: (workspace: string, conversation: string, task?: string) => void;
}) {
  const eligible = workspaces.filter((w) => w.projects && w.agent);
  const grants = useRef(workspaces);
  grants.current = workspaces;
  const granted = (id?: string) => !!id && grants.current.some((w) => w.id === id && w.projects && w.agent);
  const [target, setTarget] = useState(
    eligible.some((w) => w.id === space.id) ? space.id : eligible[0]?.id ?? ''
  );
  const [title, setTitle] = useState('');
  const [phase, setPhase] = useState<Phase>('checking');
  const [task, setTask] = useState<Item>();
  const [failed, setFailed] = useState<'preview' | 'start' | 'poll'>();
  const generation = useRef(0);
  const sending = useRef(false);
  const ask = (destination: string, start: '0' | '1', name = '') =>
    window.entry.run('inbox_task', {
      workspace: space.id,
      item: row.id,
      target: destination,
      title: name,
      start,
    }) as Promise<Result>;
  async function preview(destination = target) {
    const id = ++generation.current;
    setPhase('checking');
    setTask(undefined);
    setFailed(undefined);
    if (!destination) return setPhase('hidden');
    try {
      let found = (await ask(destination, '0')).rows[0];
      // A private Inbox can be a permitted source without being a task destination.
      // Only probe current workspace grants. Never turn a preview into a write.
      for (const other of eligible) {
        if (id !== generation.current) return;
        if (found?.state !== 'blocked' || found.task) break;
        if (other.id === destination || !granted(other.id)) continue;
        found = (await ask(other.id, '0')).rows[0];
        if (id !== generation.current || !granted(other.id)) return;
        if (found?.state === 'proposal') {
          destination = other.id;
          setTarget(destination);
        }
      }
      if (id !== generation.current) return;
      if (!found || !found.state) return setPhase('hidden');
      if (found.state === 'proposal') {
        setTitle((current) => current || found.title.slice(0, 115));
        setPhase('offer');
      } else if (found.task) {
        const where = found.target || destination;
        if (!granted(where)) return setPhase('hidden');
        setTask({ ...found, target: where });
        setPhase('started');
      } else setPhase('hidden');
    } catch {
      if (id !== generation.current) return;
      setFailed('preview');
      setPhase('error');
    }
  }
  useEffect(() => {
    void preview();
    return () => {
      generation.current++;
    };
  }, []);
  const polling = phase === 'started' && (task?.state === 'queued' || task?.state === 'running');
  const allowed = eligible.map((w) => w.id).join('\n');
  useEffect(() => {
    if (phase === 'started' || phase === 'starting' || !target || granted(target)) return;
    const next = eligible.some((w) => w.id === space.id) ? space.id : eligible[0]?.id ?? '';
    setTarget(next);
    void preview(next);
  }, [allowed]);
  useEffect(() => {
    if (!polling || !task) return;
    const id = generation.current;
    const destination = task.target || target;
    let pending = false;
    const stopTimer = startActiveInterval(async () => {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const next = (await ask(destination, '0')).rows[0];
        if (id !== generation.current) return;
        if (next?.task !== task.task) return;
        const where = next.target || destination;
        if (where !== destination || !granted(where)) {
          generation.current++;
          setTask(undefined);
          setPhase('hidden');
          return;
        }
        setFailed(undefined);
        setTask({ ...next, target: where });
      } catch {
        if (id !== generation.current) return;
        setFailed('poll');
      } finally {
        pending = false;
      }
    }, 2500, 'visible');
    return stopTimer;
  }, [polling, task?.task]);
  async function start() {
    const name = title.trim();
    if (sending.current || phase !== 'offer' || !name || !target) return;
    sending.current = true;
    const id = ++generation.current;
    setPhase('starting');
    setFailed(undefined);
    try {
      const made = (await ask(target, '1', name)).rows[0];
      if (id !== generation.current) return;
      if (!made?.task || made.state === 'proposal' || !made.state) throw Error();
      if ((made.target && made.target !== target) || !granted(target)) throw Error();
      setTask({ ...made, target: made.target || target });
      setPhase('started');
    } catch {
      if (id !== generation.current) return;
      setFailed('start');
      setPhase('error');
    } finally {
      sending.current = false;
    }
  }
  if (phase === 'hidden' || phase === 'checking' || !eligible.length) return null;
  const destination = task?.target || target;
  if (phase === 'started' && !granted(destination)) return null;
  const open = (conversation: string, id?: string) => {
    if (granted(destination)) go(destination, conversation, id);
  };
  const current = steps.indexOf(task?.state as (typeof steps)[number]);
  return (
    <section className="inbox-task" aria-label="Start a task">
      {phase === 'started' && task ? (
        <>
          <header className="inbox-task-head">
            <strong>
              {task.task} · {labels[task.state] || task.state}
            </strong>
            {task.title && <span>{task.title}</span>}
          </header>
          <ol className="inbox-task-phases" aria-label="Task progress">
            {steps.map((step, index) => (
              <li
                key={step}
                data-state={current < 0 ? 'todo' : index < current ? 'done' : index === current ? 'current' : 'todo'}
                aria-current={index === current ? 'step' : undefined}
              >
                {labels[step]}
              </li>
            ))}
          </ol>
          {task.stage && task.stage !== labels[task.state] && <small className="inbox-task-note">{task.stage.replace(/^Agensh · /, '')}</small>}
          {task.result && <small className="inbox-task-note">{task.result}</small>}
          {failed === 'poll' && <small role="alert">Couldn’t refresh progress. Retrying…</small>}
          <div className="inbox-task-actions">
            <button type="button" className="primary" onClick={() => open('', task.task)}>
              Open task
            </button>
            {task.conversation && (
              <button type="button" className="subdued" onClick={() => open(task.conversation)}>
                {task.state === 'review' ? 'Review work' : 'Open chat'}
              </button>
            )}
          </div>
        </>
      ) : phase === 'error' ? (
        <div className="inbox-task-actions">
          <span role="alert">
            {failed === 'start' ? 'The task could not be started.' : 'Couldn’t check this message.'}
          </span>
          <button type="button" className="subdued" onClick={() => void preview()}>
            Retry
          </button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void start();
          }}
        >
          <header className="inbox-task-head">
            <strong>Start a task?</strong>
          </header>
          <div className="inbox-task-fields">
          <label>
            Task title
            <input
              required
              maxLength={115}
              value={title}
              disabled={phase === 'starting'}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label>
            Project
            <select
              value={target}
              disabled={phase === 'starting'}
              onChange={(event) => {
                setTarget(event.target.value);
                void preview(event.target.value);
              }}
            >
              {eligible.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          </div>
          <div className="inbox-task-actions">
            <button type="submit" className="primary" disabled={phase !== 'offer' || !title.trim()}>
              {phase === 'starting' ? 'Starting…' : 'Yes, start task'}
            </button>
            <button type="button" className="subdued" disabled={phase === 'starting'} onClick={() => setPhase('hidden')}>
              Not now
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
