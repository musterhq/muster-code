import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Building2,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  ExternalLink,
  FolderClosed,
  LockKeyhole,
  LogOut,
  MessagesSquare,
  RefreshCw,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { BrandMark } from '../renderer/components/BrandMark';
import type { Home, Result, Space } from '../main/enterprise/session';
import './entry.css';

declare global {
  interface Window {
    entry: { run: (op: string, args?: Record<string, string>) => Promise<unknown> };
  }
}
type Tab = 'Private' | 'Team' | 'Orders';
const tabs = {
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
  return (['Team', 'Private', 'Orders'] as const).filter((t) =>
    t === 'Team' ? w.team : t === 'Private' ? w.private : w.orders
  );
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
      const result = (await window.entry.run('signin', { site })) as Home;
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
                  <small>Open the workspaces your team has shared with you.</small>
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
            <p>Enter the address you use to open Frappe or ERPNext at work.</p>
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

function Workspace({ home, signOut }: { home: Home; signOut: () => void }) {
  const [account, setAccount] = useState(home);
  const [selected, setSelected] = useState(home.workspaces[0]?.id);
  const [tab, setTab] = useState<Tab | undefined>();
  const [rows, setRows] = useState<Result['rows']>([]);
  const [draft, setDraft] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const space = account.workspaces.find((w) => w.id === selected) ?? account.workspaces[0];
  const options = space ? available(space) : [];
  const active = tab && options.includes(tab) ? tab : options[0];
  const detail = active && tabs[active];
  const epoch = useRef(0),
    list = useRef<HTMLDivElement>(null);
  async function load(send = false, refresh = false) {
    const current = ++epoch.current;
    setBusy(true);
    setError('');
    try {
      if (refresh) {
        const next = (await window.entry.run('home')) as Home;
        if (epoch.current !== current) return;
        setAccount(next);
        if (!next.workspaces.some((w) => w.id === space?.id && active && available(w).includes(active))) {
          setRows([]);
          setDraft('');
          setTab(undefined);
          return;
        }
      }
      if (!space || !active) return;
      const result = (await window.entry.run(active === 'Orders' ? 'orders' : send ? 'post' : 'messages', {
        workspace: space.id,
        visibility: active,
        body: send ? draft.trim() : '',
      })) as Result;
      if (epoch.current !== current) return;
      setRows(result.rows);
      if (send) setDraft('');
    } catch {
      if (epoch.current !== current) return;
      setRows([]);
      setAccount({ ...home, workspaces: [] });
      setDraft('');
      setTab(undefined);
      setError(
        send
          ? 'Couldn’t confirm delivery. Refresh to check before sending again.'
          : 'Couldn’t verify your access. Refresh or sign in again.'
      );
    } finally {
      if (epoch.current === current) setBusy(false);
    }
  }
  useEffect(() => {
    setRows([]);
    setDraft('');
    if (space && active) void load();
    return () => {
      epoch.current++;
    };
  }, [space?.id, active]);
  useEffect(() => {
    const check = () => {
      if (!busy && document.visibilityState === 'visible') void load(false, true);
    };
    const timer = setInterval(check, 30000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [space?.id, active, busy]);
  useEffect(() => {
    if (list.current && active !== 'Orders') list.current.scrollTop = list.current.scrollHeight;
  }, [active, rows.length, space?.id]);
  return (
    <div className="shell">
      <aside>
        <Brand />
        <h2>{account.name}</h2>
        <small>Workspaces</small>
        <nav>
          {account.workspaces.map((w) => (
            <button
              key={w.id}
              aria-current={w.id === space?.id}
              onClick={() => {
                if (w.id !== space?.id) {
                  setRows([]);
                  setDraft('');
                  setSelected(w.id);
                  setTab(undefined);
                }
              }}
            >
              <FolderClosed />
              <span>{w.name}</span>
            </button>
          ))}
        </nav>
        <div className="account">
          <span title={account.user}>{account.user}</span>
          <button title="Sign out" aria-label="Sign out" onClick={signOut}>
            <LogOut />
          </button>
        </div>
      </aside>
      <article>
        <header>
          <h2>{space?.name ?? 'Your workspaces'}</h2>
          <button title="Refresh" aria-label="Refresh" disabled={busy} onClick={() => void load(false, true)}>
            <RefreshCw className={busy ? 'spin' : ''} />
          </button>
        </header>
        {space && detail && active ? (
          <>
            <div className="tabs">
              {options.map((t) => {
                const Icon = tabs[t].icon;
                return (
                  <button
                    key={t}
                    aria-pressed={active === t}
                    onClick={() => {
                      if (active !== t) {
                        setRows([]);
                        setDraft('');
                        setTab(t);
                      }
                    }}
                  >
                    <Icon />
                    {tabs[t].title}
                  </button>
                );
              })}
            </div>
            <div className="thread" ref={list}>
              {!rows.length ? (
                <div className="empty">
                  <i>
                    <detail.icon />
                  </i>
                  <h2>{busy ? 'Loading…' : detail.empty}</h2>
                  <p>{detail.hint}</p>
                </div>
              ) : (
                rows.map((row, index) =>
                  active === 'Orders' ? (
                    <div className="order" key={row.name}>
                      <ClipboardList />
                      {row.name}
                      <small>{row.transaction_date}</small>
                      <strong>{row.status}</strong>
                    </div>
                  ) : (
                    <div
                      className={row.owner === account.user ? 'mine' : 'theirs'}
                      key={row.creation + index}
                    >
                      <small>
                        {row.owner === account.user ? 'You' : row.owner} · {row.creation.slice(0, 16)}
                      </small>
                      <div>{row.body}</div>
                    </div>
                  )
                )
              )}
            </div>
            {active !== 'Orders' && (
              <form
                className="composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!busy && draft.trim()) void load(true);
                }}
              >
                <div>
                  <input
                    maxLength={4000}
                    placeholder={detail.placeholder}
                    aria-label={detail.placeholder}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                  />
                  <button
                    className="primary"
                    aria-label={active === 'Private' ? 'Save note' : 'Send'}
                    disabled={!draft.trim() || busy}
                  >
                    <ArrowUp />
                  </button>
                </div>
                <small>
                  {active === 'Private' ? <LockKeyhole /> : <UsersRound />}
                  {active === 'Private' ? 'Private to you' : 'Shared with ' + space.name}
                </small>
              </form>
            )}
          </>
        ) : (
          <div className="empty">
            <i>
              <Building2 />
            </i>
            <h2>
              {error ? 'Check your access' : space ? 'No tools assigned' : 'No workspaces assigned yet'}
            </h2>
            <p>{error || 'Ask your team administrator to add you to a workspace, then refresh here.'}</p>
            <button className="back" onClick={signOut}>
              Use a different account
              <ArrowRight />
            </button>
          </div>
        )}
      </article>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
