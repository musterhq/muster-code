import React, { useEffect, useRef, useState } from 'react';
import { Zap, ChevronDown, Ellipsis, MessageCircle, Pause, Play, Plus, Send, Trash2 } from 'lucide-react';
import { Menu } from '../renderer/components/AppMenu';
import { ConfirmSheet } from '../renderer/components/ConfirmSheet';
import { ModalSheet } from '../renderer/components/ModalSheet';
import { AGENT_AVATARS } from '../shared/agent-avatars';
import type { Home, Resident, Space } from '../main/enterprise/session';
import { AgentAvatar } from './AgentAvatar';
import { roomTime } from './WorkspaceRoom';
import './Residents.css';

type Allowance = Pick<Space, 'resident_limit' | 'resident_remaining' | 'residents'>;
type Row = { owner: string; body: string; author: string; creation: string };
type Change = 'pause' | 'resume' | 'delete';
const failure = 'Couldn’t update this agent. Refresh to check your access.';

export function canCreateResident(space: Allowance) {
  const limit = space.resident_limit ?? 0;
  return limit > 0 && (space.resident_remaining ?? 0) > 0 && (space.residents?.length ?? 0) < limit;
}
export function residentDraftValid(name: string, task: string, interval: string) {
  return !!name.trim() && name.trim().length <= 80 && !!task.trim() && task.trim().length <= 2000 &&
    /^[1-9]\d{0,2}$/.test(interval) && Number(interval) <= 168 && !/[\p{Cc}]/u.test(name);
}
function isHome(value: unknown, site: string): value is Home {
  return !!value && typeof value === 'object' && (value as Home).site_id === site && Array.isArray((value as Home).workspaces);
}
function transcript(value: unknown, site: string): Row[] | undefined {
  if (!value || typeof value !== 'object' || (value as { site_id?: unknown }).site_id !== site) return;
  const rows = (value as { rows?: unknown }).rows;
  return Array.isArray(rows) ? rows as Row[] : undefined;
}
const every = (interval: string) => interval === '1' ? 'Every hour' : 'Every ' + interval + ' hours';

export function Residents({ space, site, disabled, onHome }: { space: Space; site: string; disabled?: boolean; onHome(home: Home): void }) {
  const residents = space.residents ?? [];
  const [expanded, setExpanded] = useState(true);
  const live = useRef(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<{ agent: Resident; action: Change }>();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<string>('robot');
  const [task, setTask] = useState('');
  const [interval, setEvery] = useState('24');
  const [open, setOpen] = useState<Resident>();
  const [rows, setRows] = useState<Row[]>();
  const [message, setMessage] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (open && !residents.some(r => r.id === open.id)) { setOpen(undefined); setRows(undefined); }
  }, [residents, open]);
  const locked = disabled || busy;

  async function perform(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await work(); }
    catch { if (live.current) setError(failure); }
    finally { if (live.current) setBusy(false); }
  }
  function home(value: unknown) {
    if (!live.current) return;
    if (!isHome(value, site)) throw new Error('mismatch');
    onHome(value);
  }
  function change(agent: Resident, action: Change) {
    void perform(async () => {
      home(await window.entry.run('changeResident', { workspace: space.id, agent: agent.id, action }));
      if (live.current) setConfirm(undefined);
    });
  }
  function create() {
    if (!residentDraftValid(name, task, interval) || !canCreateResident(space)) return;
    void perform(async () => {
      home(await window.entry.run('createResident', { workspace: space.id, name: name.trim(), avatar, task: task.trim(), interval }));
      if (!live.current) return;
      setCreating(false);
      setName(''); setTask(''); setEvery('24'); setAvatar('robot');
    });
  }
  function read(agent: Resident) {
    setOpen(agent);
    setRows(undefined);
    setMessage('');
    void perform(async () => {
      const next = transcript(await window.entry.run('residentTurns', { workspace: space.id, agent: agent.id }), site);
      if (!live.current) return;
      if (!next) throw new Error('mismatch');
      setRows(current => current === undefined ? next : current);
    });
  }
  function send() {
    const agent = open;
    const body = message.trim();
    if (!agent || !body) return;
    void perform(async () => {
      const next = transcript(await window.entry.run('residentSend', { workspace: space.id, agent: agent.id, body, request_id: crypto.randomUUID() }), site);
      if (!live.current) return;
      if (!next) throw new Error('mismatch');
      setRows(next);
      setMessage('');
    });
  }
  const action = confirm && {
    pause: { title: 'Pause ' + confirm.agent.name + '?', description: 'Scheduled checks stop until you resume this agent.', label: 'Pause agent' },
    resume: { title: 'Resume ' + confirm.agent.name + '?', description: 'This agent will start checking on its schedule again.', label: 'Resume agent' },
    delete: { title: 'Delete ' + confirm.agent.name + '?', description: 'The schedule and its private transcript are removed. This can’t be undone.', label: 'Delete agent' },
  }[confirm.action];

  return <section className="work-residents" aria-label="24/7 agents">
    <button type="button" className="work-automations" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      <Zap size={16}/>Automations<ChevronDown size={14} aria-hidden/>
    </button>
    {expanded && <>
    <div className="work-residents-head">
      <span>24/7 agents</span>
      {canCreateResident(space) && <button type="button" className="work-residents-add" aria-label="Create 24/7 agent" title="Create 24/7 agent"
        disabled={locked} onClick={() => { setError(''); setCreating(true); }}><Plus aria-hidden/></button>}
    </div>
    {residents.length === 0 && <p className="work-residents-empty">No 24/7 agents yet.</p>}
    <ul>
      {residents.map(agent => <li key={agent.id} className="work-resident" data-paused={agent.paused || undefined}>
        <button type="button" className="work-resident-open" disabled={locked} aria-label={'Open transcript for ' + agent.name} onClick={() => read(agent)}>
          <AgentAvatar avatar={agent.avatar}/>
          <span className="work-resident-text">
            <span className="work-resident-name" dir="auto">{agent.name}</span>
            <span className="work-resident-meta">{agent.paused ? 'Paused' : every(agent.interval) + (agent.next_check ? ' · next ' + roomTime(agent.next_check) : '')}</span>
          </span>
        </button>
        <Menu.Root modal={false} disabled={locked}>
          <Menu.Trigger disabled={locked} className="work-chat-more" aria-label={'More actions for ' + agent.name}><Ellipsis aria-hidden/></Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="chat-menu-positioner work-menu-layer" side="bottom" align="end" sideOffset={4} collisionPadding={8}>
              <Menu.Popup className="ui-menu chat-menu" aria-label={'Actions for ' + agent.name}>
                <Menu.Item onClick={() => read(agent)}><MessageCircle/>Open transcript</Menu.Item>
                <Menu.Item onClick={() => setConfirm({ agent, action: agent.paused ? 'resume' : 'pause' })}>
                  {agent.paused ? <Play/> : <Pause/>}{agent.paused ? 'Resume…' : 'Pause…'}
                </Menu.Item>
                <Menu.Separator className="chat-menu-separator"/>
                <Menu.Item onClick={() => setConfirm({ agent, action: 'delete' })}><Trash2/>Delete…</Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </li>)}
    </ul>
    </>}
    {error && !creating && !open && !confirm && <p className="work-residents-error" role="alert">{error}</p>}

    <ConfirmSheet open={!!confirm} title={action?.title ?? ''} description={action?.description ?? ''} busy={busy}
      onCancel={() => { setConfirm(undefined); setError(''); }}
      actions={confirm && action ? [
        { label: 'Cancel', run: () => { setConfirm(undefined); setError(''); } },
        { label: action.label, primary: true, run: () => change(confirm.agent, confirm.action) },
      ] : []}/>
    {confirm && error && <p className="work-residents-error" role="alert">{error}</p>}

    <ModalSheet open={creating} title="Create 24/7 agent" description="It checks on your task on a schedule and keeps a private transcript."
      className="work-resident-sheet" initialFocus={nameInput} onClose={() => { if (!busy) setCreating(false); }}>
      <form className="work-resident-form" onSubmit={event => { event.preventDefault(); create(); }}>
        <label>Name<input ref={nameInput} value={name} maxLength={80} disabled={busy} onChange={event => setName(event.target.value)}/></label>
        <fieldset disabled={busy}>
          <legend>Portrait</legend>
          <div className="work-resident-avatars" role="radiogroup" aria-label="Portrait">
            {AGENT_AVATARS.map(option => <button key={option.id} type="button" role="radio" aria-checked={avatar === option.id}
              aria-label={option.label} title={option.label} onClick={() => setAvatar(option.id)}><AgentAvatar avatar={option.id}/></button>)}
          </div>
        </fieldset>
        <label>Task<textarea value={task} maxLength={2000} rows={4} disabled={busy} onChange={event => setTask(event.target.value)}/></label>
        <label>Check every (hours)<input type="number" inputMode="numeric" min={1} max={168} step={1} value={interval} disabled={busy}
          onChange={event => setEvery(event.target.value)}/></label>
        {error && <p className="work-residents-error" role="alert">{error}</p>}
        <div className="composer-confirm-actions">
          <button type="button" disabled={busy} onClick={() => setCreating(false)}>Cancel</button>
          {residentDraftValid(name, task, interval) && <button type="submit" className="is-primary" disabled={busy}>Start agent</button>}
        </div>
      </form>
    </ModalSheet>

    <ModalSheet open={!!open} title={open?.name ?? ''} description={open ? (open.paused ? 'Paused' : every(open.interval)) + ' · Private transcript' : undefined}
      className="work-resident-sheet" onClose={() => { if (!busy) { setOpen(undefined); setRows(undefined); setError(''); } }}>
      <div className="work-resident-transcript" aria-live="polite">
        {rows === undefined ? !error && <p className="work-residents-empty">Loading…</p>
          : rows.length === 0 ? <p className="work-residents-empty">No checks yet.</p>
          : rows.map((row, index) => <article key={index} className="work-resident-turn">
            <header><strong dir="auto">{row.author || row.owner}</strong>{row.creation && <time>{row.creation}</time>}</header>
            <p dir="auto">{row.body}</p>
          </article>)}
      </div>
      {error && <p className="work-residents-error" role="alert">{error}</p>}
      {rows !== undefined && <form className="work-resident-send" onSubmit={event => { event.preventDefault(); send(); }}>
        <input aria-label={'Message ' + (open?.name ?? 'agent')} value={message} maxLength={4000} disabled={busy}
          onChange={event => setMessage(event.target.value)} placeholder="Message this agent"/>
        {message.trim() && <button type="submit" aria-label="Send" disabled={busy}><Send aria-hidden/></button>}
      </form>}
    </ModalSheet>
  </section>;
}
