import { Browser } from './Browser';
import {
  PanelRight,
  PanelLeft,
  X as ClosePanel,
  Maximize2,
  Minimize2,
  ArrowLeft as ReturnIcon,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Building2,
  ChevronRight,
  BookOpen,
  MessageCircle,
  CircleAlert,
  ClipboardList,
  ExternalLink,
  Files,
  FilePenLine,
  Inbox as InboxIcon,
  FolderClosed,
  Link2,
  LockKeyhole,
  LogOut,
  MessagesSquare,
  RefreshCw,
  ShieldCheck,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { BrandMark } from '../renderer/components/BrandMark';
import type { Home, Result, Space } from '../main/enterprise/session';
import { AgentAvatar } from './AgentAvatar';
import { Appearance } from './Appearance';
import { Connections, allowedServices } from './Connections';
import { Records } from './Records';
import { attachment, canReadRecord, FileCard, DocumentPane, type Preview } from './Documents';
import { Drafts, type DraftSession } from './Drafts';
import { Inbox } from './Inbox';
import { Orders } from './Orders';
import { Memory } from './Memory';
import './entry.css';

declare global {
  interface Window {
    entry: {
      onBrowser?: (listener: (result: unknown) => void) => () => void;
      run: (op: string, args?: Record<string, string>) => Promise<unknown>;
    };
  }
}
type Tab =
  | 'Agent'
  | 'Private'
  | 'Team'
  | 'Orders'
  | 'Memory'
  | 'Connections'
  | 'Records'
  | 'Drafts'
  | 'Inbox';
const tabs = {
  Agent: {
    title: 'Agent chat',
    icon: MessageCircle,
    empty: 'How can I help?',
    hint: 'Ask a question about your work.',
    placeholder: 'Ask a question',
  },
  Inbox: { title: 'Inbox', icon: InboxIcon, empty: 'Inbox is empty', hint: '', placeholder: '' },
  Drafts: { title: 'Drafts', icon: FilePenLine, empty: 'No drafts yet', hint: '', placeholder: '' },
  Records: {
    title: 'Records',
    icon: Files,
    empty: 'No records',
    hint: '',
    placeholder: '',
  },
  Connections: {
    title: 'My connections',
    icon: Link2,
    empty: 'No connections available',
    hint: 'Refresh to check which services you can connect.',
    placeholder: '',
  },
  Memory: {
    title: 'Workspace memory',
    icon: BookOpen,
    empty: 'No suggestions yet',
    hint: 'Suggest something the agent should remember for this workspace.',
    placeholder: '',
  },
  Private: {
    title: 'My notes',
    icon: LockKeyhole,
    empty: 'Keep a note for yourself',
    hint: 'Only you can read these notes in Muster.',
    placeholder: 'Write a private note',
  },
  Team: {
    title: 'Team chat',
    icon: MessagesSquare,
    empty: 'Start a conversation',
    hint: 'Everyone assigned to this workspace can read and reply.',
    placeholder: 'Message the team',
  },
  Orders: {
    title: 'Purchase orders',
    icon: ClipboardList,
    empty: 'No purchase orders yet',
    hint: 'Orders you can view in this project will appear here.',
    placeholder: '',
  },
};
function available(w: Space): Tab[] {
  const grants = {
    Agent: w.agent,
    Inbox: w.inbox,
    Drafts: w.drafts,
    Team: w.team,
    Private: w.private,
    Orders: w.orders,
    Records: w.records && !!w.record_types?.length,
    Memory: w.learning,
    Connections: allowedServices(w).length > 0,
  };
  return (Object.keys(grants) as Tab[]).filter((tab) => grants[tab]);
}
// Exclude names and content. Reordering a workspace or record type does not change access.
function accessKey(space: Space) {
  return JSON.stringify([
    space.id,
    available(space),
    allowedServices(space),
    space.documents,
    space.annotations,
    space.reviewer,
    space.records,
    [...(space.record_types ?? [])].sort(),
  ]);
}

function Brand() {
  return (
    <div className="brand">
      <BrandMark size={26} />
      Muster
    </div>
  );
}
function App() {
  const [stage, setStage] = useState<'pick' | 'site' | 'wait'>('pick');
  const [site, setSite] = useState(''),
    [error, setError] = useState('');
  const [home, setHome] = useState<Home>();
  const version = useRef(0);
  const [alongside, setAlongside] = useState<boolean>();
  useEffect(() => {
    void window.entry.run('alongside').then((value) => {
      if (value) setStage('site');
      setAlongside(!!value);
    });
  }, []);
  function back(next: 'pick' | 'site' = 'pick') {
    version.current++;
    void window.entry.run('clear');
    setError('');
    setHome(undefined);
    setStage(next);
  }
  async function signIn() {
    const current = ++version.current;
    setError('');
    setStage('wait');
    try {
      const result = (await window.entry.run('signin', { site: site.trim() })) as Home;
      if (version.current === current) setHome(result);
    } catch {
      if (current === version.current) {
        setStage('site');
        setError(
          'We couldn’t sign you in. Check the address and try again. Your IT team can check that Muster is installed and your account has access.'
        );
      }
    }
  }
  if (alongside === undefined) return null;
  if (home)
    return (
      <Workspace
        home={home}
        signOut={() => {
          setSite('');
          back(alongside ? 'site' : 'pick');
        }}
      />
    );
  return (
    <main>
      <header>
        <Brand />
      </header>
      <section key={stage} className="welcome">
        {stage === 'pick' ? (
          <>
            <h1>Welcome to Muster</h1>
            <p>How would you like to work?</p>
            <div className="choices">
              <button onClick={() => setStage('site')}>
                <i>
                  <Building2 />
                </i>
                <span>
                  Sign in to your organisation
                  <small>Join your team. Personal chats stay separate.</small>
                </span>
                <ChevronRight />
              </button>
              <button onClick={() => void window.entry.run('personal')}>
                <i>
                  <UserRound />
                </i>
                <span>
                  Continue as an individual<small>Use personal chats and folders on this device.</small>
                </span>
                <ChevronRight />
              </button>
            </div>
          </>
        ) : stage === 'site' ? (
          <>
            <button className="back" onClick={() => (alongside ? void window.entry.run('personal') : back())}>
              <ArrowLeft />
              {alongside ? 'Back to personal work' : 'Back'}
            </button>
            <h1>Find your organisation</h1>
            <p>Use the address of your organisation’s Frappe or ERPNext site.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void signIn();
              }}
            >
              <label htmlFor="site">Work site address</label>
              <input
                id="site"
                autoFocus
                autoCapitalize="none"
                autoCorrect="off"
                maxLength={512}
                aria-invalid={!!error}
                spellCheck={false}
                placeholder="erp.company.com"
                value={site}
                required
                onChange={(e) => {
                  setSite(e.target.value);
                  setError('');
                }}
              />
              {error && (
                <div role="alert">
                  <CircleAlert />
                  {error}
                </div>
              )}
              <button className="primary" disabled={!site.trim()}>
                Continue in your browser <ExternalLink />
              </button>
            </form>
            <small className="tip">
              <LockKeyhole />
              Enter your password only on your organisation’s site.
            </small>
          </>
        ) : (
          <>
            <i className="pulse">
              <Building2 />
            </i>
            <h1>Finish signing in</h1>
            <p role="status">
              Check your browser for <strong>{site}</strong>. After you approve access, your workspaces will
              open here.
            </p>
            <button className="back" onClick={() => back('site')}>
              <ArrowLeft />
              Change address or try again
            </button>
          </>
        )}
      </section>
    </main>
  );
}

type Mutation = { op: 'post' | 'propose' | 'review'; args: Record<string, string> };
function Workspace({ home, signOut }: { home: Home; signOut: () => void }) {
  const [account, setAccount] = useState(home);
  const [accessChange, setAccessChange] = useState<number>();
  const access = React.useMemo(() => JSON.stringify(account.workspaces.map(accessKey).sort()), [account]);
  useEffect(() => {
    if (!accessChange) return;
    const timer = setTimeout(() => setAccessChange(undefined), 6000);
    return () => clearTimeout(timer);
  }, [accessChange]);
  const [selected, setSelected] = useState(home.workspaces[0]?.id);
  const [tab, setTab] = useState<Tab>();
  const [rows, setRows] = useState<Result['rows']>([]);
  const [busy, setBusy] = useState<'loading' | 'sending' | 'refreshing'>();
  const [error, setError] = useState('');
  const space = account.workspaces.find((w) => w.id === selected) ?? account.workspaces[0];
  const options = space ? available(space) : [];
  const active = tab && options.includes(tab) ? tab : options[0];
  const detail = active && tabs[active];
  const [preview, setPreview] = useState<Preview>();
  const [expanded, setExpanded] = useState(false);
  const [folded, setFolded] = useState(false);
  const [web, setWeb] = useState<{ url: string; workspace: string; key: number }>();
  const webOpen = !!(web && space?.browser && web.workspace === space.id);
  const browserSpace = React.useMemo(
    () => (space && webOpen ? { ...space, browser_home: web?.url } : null),
    [space, webOpen, web?.url]
  );
  const [badge, setBadge] = useState<{ space: string; count: number }>();
  const [alert, setAlert] = useState(false);
  const lastUpdate = useRef<{ space: string; id: string } | undefined>(undefined);
  const observeInbox = React.useCallback(
    (items: Result['rows']) => {
      if (!space?.inbox) return;
      const previous = lastUpdate.current;
      const id = items[0]?.id || '';
      if (
        id &&
        previous?.space === space.id &&
        previous.id !== id &&
        items[0].read === '0' &&
        active !== 'Inbox'
      )
        setAlert(true);
      lastUpdate.current = { space: space.id, id };
      setBadge({ space: space.id, count: items.filter((r) => r.read === '0').length });
    },
    [space, active]
  );
  useEffect(() => {
    let live = true;
    if (!space?.inbox || active === 'Inbox') {
      setAlert(false);
      return;
    }
    void window.entry
      .run('inbox', { workspace: space.id })
      .then((result) => {
        if (live) observeInbox((result as Result).rows);
      })
      .catch(() => {
        if (live) setBadge(undefined);
      });
    return () => {
      live = false;
    };
  }, [space, active, observeInbox]);
  useEffect(() => {
    setAlert(false);
  }, [space?.id]);
  const closeWeb = () => {
    setWeb(undefined);
    setExpanded(false);
  };
  useEffect(() => {
    function visit(e: Event) {
      const { url, workspace } = (e as CustomEvent<{ url: string; workspace: string }>).detail;
      if (!space?.browser || workspace !== space.id) return;
      const target = new URL(url);
      if (!space.browser_hosts.includes(target.host)) return;
      setExpanded(false);
      setWeb({ url: target.href, workspace, key: Date.now() });
    }
    window.addEventListener('muster:work-link', visit);
    return () => window.removeEventListener('muster:work-link', visit);
  }, [space]);
  useEffect(() => {
    if (web && !webOpen) closeWeb();
  }, [web, webOpen]);
  function showPreview(value?: Preview) {
    setWeb(undefined);
    setPreview(value);
    setExpanded(false);
  }
  const epoch = useRef(0);
  const drafts = useRef(new Map<string, string>());
  const editors = useRef(new Map<string, DraftSession>());
  const scope = JSON.stringify([space?.id, active]);
  const [draft, setDraft] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const composer = useRef<HTMLTextAreaElement>(null);

  function select(id: string, next?: Tab) {
    if (busy === 'sending' || (space?.id === id && (!next || active === next))) return;
    epoch.current++;
    setRows([]);
    setBusy(undefined);
    setDraft('');
    showPreview();
    setSelected(id);
    setTab(next);
  }

  async function load(change?: Mutation, refresh = false) {
    const current = ++epoch.current;
    if (change) follow.current = true;
    setBusy(change ? 'sending' : refresh ? 'refreshing' : 'loading');
    setError('');
    try {
      if (refresh) {
        const next = (await window.entry.run('home')) as Home;
        if (epoch.current !== current) return;
        if (next.user !== home.user || next.site_id !== home.site_id) {
          signOut();
          return;
        }
        if (JSON.stringify(next.workspaces.map(accessKey).sort()) !== access) setAccessChange(current);
        const granted = new Set(
          next.workspaces.flatMap((w) => available(w).map((t) => JSON.stringify([w.id, t])))
        );
        for (const key of drafts.current.keys()) if (!granted.has(key)) drafts.current.delete(key);
        for (const id of editors.current.keys())
          if (!granted.has(JSON.stringify([id, 'Drafts']))) editors.current.delete(id);
        const nextSpace = next.workspaces.find((w) => w.id === space?.id);
        if (active === 'Connections' && space && (!nextSpace || accessKey(space) !== accessKey(nextSpace))) {
          setRows([]);
        }
        if (active === 'Memory' && space?.reviewer && !nextSpace?.reviewer) {
          setRows([]);
        }
        setPreview((current) => {
          if (!current) return;
          if (current.kind === 'document') return nextSpace?.documents ? current : undefined;
          return nextSpace && canReadRecord(nextSpace, current.doctype) ? current : undefined;
        });
        setAccount(next);
        if (!granted.has(scope)) {
          showPreview();
          setRows([]);
          setDraft('');
          setTab(undefined);
          return;
        }
        // Newly granted tools must not redirect an open conversation or its draft.
        setTab(active);
      }
      if (!space || !active || active === 'Records' || active === 'Drafts' || active === 'Inbox') return;
      const op =
        change?.op ??
        (active === 'Connections'
          ? 'connections'
          : active === 'Orders'
          ? 'orders'
          : active === 'Memory'
          ? 'lessons'
          : 'messages');
      const result = (await window.entry.run(op, {
        workspace: space.id,
        ...(op === 'messages' || op === 'post' ? { visibility: active } : {}),
        ...change?.args,
      })) as Result;
      if (epoch.current !== current) return;
      if (active === 'Agent') {
        const latest = result.rows.at(-1);
        const item = latest && attachment(latest, space);
        if (
          change?.op === 'post' &&
          item &&
          !rows.some(
            (row) =>
              row.creation === latest?.creation &&
              row.document_id === latest?.document_id &&
              row.record_id === latest?.record_id
          )
        )
          showPreview(item);
        else
          setPreview((current) =>
            current && result.rows.some((row) => attachment(row, space)?.id === current.id)
              ? current
              : undefined
          );
      }
      if (change?.op === 'post') {
        drafts.current.delete(scope);
        setDraft('');
        follow.current = true;
        composer.current?.focus();
      }
      setRows(result.rows);
    } catch {
      if (epoch.current !== current) return;
      showPreview();
      drafts.current.clear();
      editors.current.clear();
      setRows([]);
      setAccount({ ...home, workspaces: [] });
      setDraft('');
      setTab(undefined);
      setError(
        change
          ? 'We couldn’t confirm your change. Refresh to check before trying again.'
          : 'We couldn’t verify your access. Check your connection and refresh, or sign in again.'
      );
    } finally {
      if (epoch.current === current) setBusy(undefined);
    }
  }

  useEffect(() => {
    follow.current = true;
    setDraft(drafts.current.get(scope) ?? '');
    if (space && active) void load();
    return () => {
      epoch.current++;
    };
  }, [scope]);
  useEffect(() => {
    const check = () => {
      if (!busy && document.visibilityState === 'visible') void load(undefined, true);
    };
    const timer = setInterval(check, 30000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [scope, busy, access]);
  const chat = active === 'Agent' || active === 'Private' || active === 'Team';
  useEffect(() => {
    if (chat && follow.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [rows, chat, busy]);

  return (
    <div
      className={[
        'shell',
        preview || webOpen ? 'with-preview' : '',
        expanded ? 'expanded' : '',
        folded ? 'sidebar-folded' : '',
      ].join(' ')}
    >
      <aside>
        <div className="managed-brand">
          <Brand />
          <button title="Hide sidebar" aria-label="Hide sidebar" onClick={() => setFolded(true)}>
            <PanelLeft />
          </button>
        </div>
        <h2 title={account.name}>{account.name}</h2>
        <small>Workspaces</small>
        <nav aria-label="Workspaces">
          {account.workspaces.map((w) => (
            <React.Fragment key={w.id}>
              <button
                className="workspace"
                title={w.name}
                aria-current={w.id === space?.id}
                disabled={busy === 'sending'}
                onClick={() => select(w.id)}
              >
                <FolderClosed />
                <span>{w.name}</span>
              </button>
              {w.id === space?.id && (
                <div className="tabs" role="group" aria-label={w.name}>
                  {options.map((t) => {
                    const Icon = tabs[t].icon;
                    return (
                      <button
                        key={t}
                        aria-label={tabs[t].title}
                        title={t === 'Agent' ? w.agent_name : undefined}
                        aria-description={t === 'Agent' ? w.agent_name : undefined}
                        aria-pressed={active === t}
                        disabled={busy === 'sending'}
                        onClick={() => select(w.id, t)}
                      >
                        {t === 'Agent' ? (
                          <>
                            <AgentAvatar avatar={w.agent_avatar} />
                            <span>{w.agent_name || tabs[t].title}</span>
                          </>
                        ) : (
                          <>
                            <Icon />
                            {tabs[t].title}
                            {t === 'Inbox' && badge?.space === w.id && badge.count > 0 && (
                              <small className="unread-count">{badge.count}</small>
                            )}
                          </>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </React.Fragment>
          ))}
        </nav>
        <div className="account">
          <Appearance home={account} />
          <button title="Sign out" aria-label="Sign out" onClick={signOut}>
            <LogOut />
          </button>
        </div>
      </aside>
      <article>
        <header>
          {folded && (
            <button title="Show sidebar" aria-label="Show sidebar" onClick={() => setFolded(false)}>
              <PanelLeft />
            </button>
          )}
          {active === 'Agent' && space && <AgentAvatar avatar={space.agent_avatar} />}
          <div className="workspace-title" title={active === 'Agent' ? space?.agent_description : undefined}>
            <small>{[space?.name, space?.industry].filter(Boolean).join(' · ') || account.name}</small>
            <div className="view-title">
              <h2>
                {active === 'Agent' ? space?.agent_name || detail?.title : detail?.title ?? 'Your workspaces'}
              </h2>
              {active === 'Agent' && space?.model && <small title={space.model}>Model · {space.model}</small>}
            </div>
          </div>
          {space?.browser && !preview && (
            <button
              title={webOpen ? 'Close work pane' : 'Open work pane'}
              aria-label={webOpen ? 'Close work pane' : 'Open work pane'}
              aria-pressed={webOpen}
              onClick={() =>
                webOpen ? closeWeb() : setWeb({ workspace: space.id, url: '', key: Date.now() })
              }
            >
              <PanelRight />
            </button>
          )}
          <button
            title="Refresh"
            aria-label="Refresh"
            disabled={!!busy}
            onClick={() => void load(undefined, true)}
          >
            <RefreshCw className={busy && busy !== 'sending' ? 'spin' : ''} />
          </button>
        </header>
        <div role="status" className="access-update">
          {alert && space?.inbox && !accessChange && (
            <button onClick={() => select(space.id, 'Inbox')}>New inbox update · View</button>
          )}
          {accessChange && (
            <>
              <ShieldCheck />
              Your workspace access changed.
            </>
          )}
        </div>
        {space && active && detail ? (
          <React.Fragment key={scope}>
            <div
              className="thread"
              ref={list}
              tabIndex={0}
              aria-label={detail.title}
              role={chat ? 'log' : 'region'}
              onScroll={(e) => {
                const node = e.currentTarget;
                follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 60;
              }}
            >
              {active === 'Drafts' ? (
                <Drafts space={space} cache={editors.current} />
              ) : active === 'Inbox' ? (
                <Inbox key={space.id} space={space} open={showPreview} observe={observeInbox} />
              ) : active === 'Records' ? (
                <Records
                  key={JSON.stringify(space.record_types)}
                  space={space}
                  open={showPreview}
                  close={() => showPreview()}
                />
              ) : active === 'Connections' && rows.length ? (
                <Connections
                  key={accessKey(space)}
                  space={space}
                  rows={rows}
                  refresh={() => void load(undefined, true)}
                />
              ) : active === 'Memory' && busy !== 'loading' ? (
                <Memory
                  rows={rows}
                  user={account.user}
                  reviewer={space.reviewer}
                  busy={!!busy}
                  submit={(op, args) => void load({ op, args })}
                />
              ) : active === 'Orders' && rows.length ? (
                <Orders workspace={space.id} rows={rows} open={space.documents ? showPreview : undefined} />
              ) : !rows.length && busy !== 'sending' ? (
                <div className="empty">
                  {active === 'Agent' ? (
                    <AgentAvatar avatar={space.agent_avatar} />
                  ) : (
                    <i>
                      <detail.icon />
                    </i>
                  )}
                  <h2>{busy === 'loading' ? 'Loading…' : detail.empty}</h2>
                  <p>
                    {active === 'Agent' && space.agent_description ? space.agent_description : detail.hint}
                  </p>
                </div>
              ) : (
                rows.map((row, index) => {
                  const item = active === 'Agent' ? attachment(row, space) : undefined;
                  const mine = !row.author && row.owner === account.user;
                  return (
                    <div className={mine ? 'mine' : 'theirs'} key={row.creation + index}>
                      <small className={active === 'Agent' && row.author ? 'agent-author' : undefined}>
                        {active === 'Agent' && row.author && <AgentAvatar avatar={space.agent_avatar} />}
                        {row.author || (mine ? 'You' : row.owner)} · {row.creation.slice(0, 16)}
                      </small>
                      {row.body && <div>{row.body}</div>}
                      {item && <FileCard item={item} open={showPreview} />}
                    </div>
                  );
                })
              )}
              {busy === 'sending' && chat && (
                <>
                  <div className="mine">
                    <small>You</small>
                    <div>{draft.trim()}</div>
                  </div>
                  <small role="status">
                    {active === 'Agent'
                      ? 'Waiting for a reply…'
                      : active === 'Private'
                      ? 'Saving…'
                      : 'Sending…'}
                  </small>
                </>
              )}
            </div>
            {chat && (
              <form
                className="composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!busy && draft.trim())
                    void load({ op: 'post', args: { body: draft.trim(), request_id: crypto.randomUUID() } });
                }}
              >
                <div>
                  <textarea
                    ref={composer}
                    maxLength={4000}
                    rows={1}
                    placeholder={detail.placeholder}
                    aria-label={detail.placeholder}
                    aria-describedby="audience"
                    value={busy === 'sending' ? '' : draft}
                    readOnly={busy === 'sending'}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                    onChange={(e) => {
                      drafts.current.set(scope, e.target.value);
                      setDraft(e.target.value);
                    }}
                  />
                  <button
                    className="primary"
                    aria-label={active === 'Private' ? 'Save note' : 'Send'}
                    disabled={!draft.trim() || !!busy}
                  >
                    <ArrowUp />
                  </button>
                </div>
                <small id="audience">
                  {active === 'Team' ? <UsersRound /> : <LockKeyhole />}
                  {active === 'Team'
                    ? 'Shared with ' + space.name
                    : active === 'Agent'
                    ? 'Private chat with ' + (space.agent_name || 'your agent')
                    : 'Private to you'}
                </small>
              </form>
            )}
          </React.Fragment>
        ) : (
          <div className="empty" role="status">
            <i>
              <Building2 />
            </i>
            <h2>
              {error ? 'Check your access' : space ? 'No tools assigned' : 'No workspaces assigned yet'}
            </h2>
            <p>
              {error ||
                (space
                  ? 'Ask your administrator for access to tools in this workspace.'
                  : 'Ask your administrator to add you to a workspace, then refresh here.')}
            </p>
            <button className="back" onClick={signOut}>
              Use a different account
              <ArrowRight />
            </button>
          </div>
        )}
      </article>
      {webOpen && web && space && (
        <section className="work-web" aria-label="Work pane">
          <div className="work-tools">
            {preview && (
              <button title="Return to record" onClick={closeWeb}>
                <ReturnIcon />
                Back to record
              </button>
            )}
            <span>{space.name}</span>
            <button
              title={expanded ? 'Restore split view' : 'Open full width'}
              aria-label={expanded ? 'Restore split view' : 'Open full width'}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </button>
            <button aria-label="Close website" title="Close website" onClick={closeWeb}>
              <ClosePanel />
            </button>
          </div>
          {browserSpace && <Browser key={web.key} space={browserSpace} />}
        </section>
      )}
      {!webOpen && preview && space && (
        <DocumentPane
          key={JSON.stringify([scope, preview, space.documents, space.orders, space.record_types])}
          space={space}
          item={preview}
          expanded={expanded}
          toggle={() => setExpanded((value) => !value)}
          close={() => showPreview()}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
