import './Connections.css';
import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  RefreshCw,
  DraftingCompass,
  MessageCircle,
  ExternalLink,
  FolderClosed,
  GitPullRequest,
  LockKeyhole,
  Mail,
  Search,
  X,
} from 'lucide-react';
import type { Result, Space } from '../main/enterprise/session';

const services = {
  mattermost: {
    name: 'Mattermost',
    icon: MessageCircle,
    provider: 'Mattermost',
    scope: 'Read threads and send messages in approved channels from Inbox.',
  },
  whatsapp: {
    name: 'WhatsApp',
    icon: MessageCircle,
    provider: 'Frappe',
    scope: 'Search the latest 100 messages from assigned groups in Frappe. Ask your administrator to change groups. No phone pairing is needed.',
  },
  email: {name:'Work email',icon:Mail,provider:'Frappe',scope:'Search messages received by your linked mailbox.'},
  outlook: {name:'Outlook',icon:Mail,provider:'Microsoft 365',scope:'Search messages synced to your work inbox.'},
  gmail: { name: 'Gmail', icon: Mail, provider: 'Google', scope: 'Search mail and read matching snippets. Read-only access to Gmail.' },
  gchat: {
    name: 'Google Chat',
    icon: MessageCircle,
    provider: 'Google',
    scope: 'Event Watch can read new messages in your spaces. Search is unavailable here.',
  },
  drive: { name: 'Google Drive', icon: FolderClosed, provider: 'Google', scope: 'Search file names and metadata. This connection cannot read file contents.' },
  atlassian: {name:'Atlassian',icon:GitPullRequest,provider:'Atlassian',scope:'Search Jira issues and Confluence pages in your assigned project.'},
  github: {
    name: 'GitHub',
    icon: GitPullRequest,
    provider: 'GitHub',
    scope: 'Search issues and pull requests in the assigned repository.',
  },
  autodesk: {
    name: 'Autodesk Docs',
    icon: DraftingCompass,
    provider: 'Autodesk',
    scope: 'Find AutoCAD drawings and review versions in your assigned folder.',
  },
};
type Service = keyof typeof services;
export function allowedServices(space: Space) {
  return (Object.keys(services) as Service[]).filter((service) => space[service]);
}

type Props = { space: Space; user?: string; rows: Result['rows']; refresh: () => void | Promise<void> };

export function Connections({ space, user, rows, refresh }: Props) {
  // The status refresh remounts each service panel to discard its search state.
  // Keep an unconfirmed revocation visible after that refresh.
  const [warnings, setWarnings] = useState<Record<string, boolean>>({});
  async function changeConnection(service: Service, connected: boolean, account?:string) {
    const result = (await window.entry.run(connected ? 'disconnect' : 'connect', {
      workspace: space.id,
      service, ...(account ? {account} : {}),
    })) as { revoked?: boolean } | undefined;
    setWarnings((previous) => ({ ...previous, [account || service]: connected && result?.revoked !== true }));
  }
  return (
    <section className="connections">
      <div className="connection-account">
        <LockKeyhole aria-hidden />
        <div>
          <strong>{space.name}</strong>{user && <span> · {user}</span>}
          <small>Only apps approved for this workspace appear here. Your searches and results are private to you.</small>
        </div>
      </div>
      {allowedServices(space).flatMap((service) => {
        const entries=rows.filter(row=>row.service===service);
        const reports=service==='gmail' && entries.length ? entries : [entries[0]];
        return reports.map(report=>{
        const account=service==='gmail' ? report?.account : undefined;
        const status = report?.connected;
        return (
          <ServicePanel
            key={JSON.stringify([space.id, user, service, status,account,report?.address,account==="new"?entries.length:0])}
            hosts={space.browser ? space.browser_hosts : []}
            workspace={space.id}
            service={service}
            connected={status === 'yes'}
            report={report}
            refresh={refresh}
            changeConnection={() => changeConnection(service, status === 'yes',account)}
            unconfirmed={warnings[account || service]}
          />
        );
        });
      })}
    </section>
  );
}

function ServicePanel({
  hosts,
  workspace,
  service,
  connected,
  report,
  refresh,
  changeConnection,
  unconfirmed,
}: {
  hosts: string[];
  workspace: string;
  service: Service;
  connected: boolean;
  report?: Result['rows'][number];
  changeConnection: () => Promise<void>;
  unconfirmed?: boolean;
  refresh: Props['refresh'];
}) {
  const { name: original, icon: Icon, provider, scope } = services[service];
  const additional=service==='gmail' && report?.account==='new';
  const name=additional?'Another Gmail account':service==='gmail' && report?.address ? 'Gmail · '+report.address : original;
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Result['rows']>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<'idle' | 'confirm' | 'opening' | 'waiting' | 'removing' | 'checking'>('idle');
  const available = report?.connected === 'yes' || report?.connected === 'no';
  const managed = service === 'whatsapp';
  const lastReport = useRef(report);
  useLayoutEffect(() => {
    if (lastReport.current === report) return;
    lastReport.current = report;
    // Status changes remount this panel. A new report with the same status permits a manual retry.
    if (phase === 'checking') {
      setPhase('idle');
      setError('This workspace still shows a connection. Try disconnecting again.');
    }
  }, [report, phase]);
  const searchable = connected && service !== 'mattermost' && service !== 'gchat' && phase === 'idle';
  const status = !available ? 'Status unavailable' : managed ? (connected ? 'Managed by your organisation' : 'Setup required')
    : phase === 'opening' ? 'Opening browser…' : phase === 'waiting' ? 'Awaiting approval'
    : phase === 'removing' ? 'Disconnecting…' : phase === 'checking' ? (busy ? 'Checking connection…' : 'Check required')
    : connected ? 'Connected' : 'Not connected';
  const request = useRef(0);
  const field = useRef<HTMLInputElement>(null);
  // Navigation and a changed link both unmount this panel. Never refresh the next workspace from a late reply.
  useLayoutEffect(
    () => () => {
      request.current++;
    },
    []
  );
  function reset(value: string) {
    request.current++;
    setResults(undefined);
    setQuery(value);
    setError('');
    setBusy(false);
  }
  async function check() {
    const current = ++request.current;
    setBusy(true);
    setError('');
    try {
      await refresh();
      // A changed server status remounts this panel. With no change, leave a way to retry.
      if (current === request.current && phase === 'waiting') {
        setError('Approval hasn’t reached this workspace yet. Finish in your browser or start again.');
      }
    } catch {
      if (current === request.current) setError('Couldn’t check the connection. Try again.');
    } finally {
      if (current === request.current) setBusy(false);
    }
  }
  async function link() {
    reset('');
    const current = request.current;
    setBusy(true);
    setPhase(connected ? 'removing' : 'opening');
    try {
      await changeConnection();
      if (current !== request.current) return;
      if (!connected) {
        setPhase('waiting');
        return;
      }
      setPhase('checking');
      await refresh();
    } catch {
      if (current !== request.current) return;
      setPhase(connected ? 'checking' : 'idle');
      setError(connected
        ? 'Couldn’t confirm disconnection. Check the connection before trying again.'
        : 'Couldn’t open sign-in. Check your default browser and try Connect again.');
    } finally {
      if (current === request.current) setBusy(false);
    }
  }
  async function search(term = query.trim()) {
    const current = ++request.current;
    setBusy(true);
    setResults(undefined);
    setError('');
    try {
      const value = (await window.entry.run('search', { workspace, service, query: term, ...(service==='gmail' && report?.account ? {account:report.account} : {}) })) as Result;
      if (current === request.current) setResults(value.rows);
    } catch {
      if (current !== request.current) return;
      setError('Search failed. Check your connection and try again.');
      void refresh();
    } finally {
      if (current === request.current) setBusy(false);
    }
  }
  async function open(url: string) {
    const current = request.current;
    setError('');
    try {
      const target = await window.entry.run('source', { url });
      if (typeof target === 'string' && current === request.current) {
        if (!hosts.includes(new URL(target).host)) {
          setError('This website is unavailable in the work pane. Ask your administrator to allow its domain.');
          return;
        }
        window.dispatchEvent(new CustomEvent('muster:work-link', { detail: { url: target, workspace } }));
      }
    } catch {
      if (current === request.current) setError('Couldn’t open this result in your browser.');
    }
  }
  return (
    <section className="connection" aria-label={name}>
      <div className="connection-info">
        <i>
          <Icon />
        </i>
        <div>
          <h3>{name}</h3>
          <small className="connection-status" role="status" data-ready={connected && phase === 'idle'}>
            {connected && phase === 'idle' && <CheckCircle2 aria-hidden />}{status}
          </small>
        </div>
        {available && !managed && !(connected && (service==='email'||service==='outlook')) && phase === 'idle' && (
          <button type="button" className={connected ? 'disconnect' : 'primary'}
            aria-label={(connected ? 'Disconnect ' : 'Connect ') + name}
            disabled={busy}
            onClick={() => connected ? setPhase('confirm') : void link()}>
            {connected ? 'Disconnect' : <>Connect <ExternalLink aria-hidden /></>}
          </button>
        )}
      </div>
      <small className="connection-scope" id={(report?.account || service) + '-scope'}>
        {managed && <strong>Read only · </strong>}{scope}
      </small>
      {phase === 'confirm' && (
        <div className="connection-step">
          <p>Disconnect {name} from this workspace? You’ll need to approve access again to reconnect.</p>
          <div>
            <button type="button" onClick={() => setPhase('idle')}>Cancel</button>
            <button type="button" className="disconnect" onClick={() => void link()}>Confirm disconnect</button>
          </div>
        </div>
      )}
      {(phase === 'waiting' || phase === 'checking' || !available || (managed && !connected)) && (
        <div className="connection-step">
          {phase === 'waiting' && <p>Check the account shown by {provider} in your browser. Approve access, then return here to check the connection.</p>}
          {managed && !connected && <p>Ask your administrator to link your project groups in Frappe.</p>}
          <div>
            <button type="button" className="primary" disabled={busy} onClick={() => void check()}>
              <RefreshCw aria-hidden />{busy ? 'Checking…' : 'Check connection'}
            </button>
            {phase === 'waiting' && <button type="button" disabled={busy} onClick={() => void link()}>Start again <ExternalLink aria-hidden /></button>}
          </div>
        </div>
      )}
      {unconfirmed && !connected && (
        <p role="alert">
          {name} is disconnected here. {provider} hasn’t confirmed removal. Check your {provider} account
          and revoke Muster’s access there.
        </p>
      )}
      {managed && searchable && (
        <button type="button" className="recent-messages" disabled={busy}
          onClick={() => { setQuery(''); void search('*'); }}>Show recent messages</button>
      )}
      {searchable && (
        <form
          role="search"
          aria-label={name}
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim() && !busy) void search();
          }}
        >
          <div>
            <input
              type="text"
              ref={field}
              maxLength={200}
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              placeholder={'Search ' + name}
              aria-label={'Search ' + name}
              aria-describedby={scope ? (report?.account || service) + '-scope' : undefined}
              value={query}
              onChange={(e) => reset(e.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label={'Clear ' + name + ' search'}
                onClick={() => {
                  reset('');
                  field.current?.focus();
                }}
              >
                <X />
              </button>
            )}
          </div>
          <button className="primary" aria-label={'Search in ' + name} disabled={busy || !query.trim()}>
            <Search />
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {searchable && (
        <div role="status">
          {busy
            ? 'Searching…'
            : results
              ? results.length
                ? results.length + (results.length === 1 ? ' result' : ' results')
                : 'No results. Try a different search.'
              : ''}
        </div>
      )}
      {searchable && results?.map((row, index) => (
        <div key={row.url || index}>
          {managed ? <div className="group-message"><strong>{row.title}</strong><p>{row.detail}</p></div> : <button
            className="source"
            disabled={!row.url}
            onClick={() => void open(row.url)}
          >
            <span>
              {row.title}
              <small>{row.detail}</small>
            </span>
            {row.url && <ExternalLink />}
          </button>}
          {service === 'autodesk' && row.url && <DrawingHistory workspace={workspace} url={row.url} />}
        </div>
      ))}
    </section>
  );
}

function DrawingHistory({ workspace, url }: { workspace: string; url: string }) {
  const [versions, setVersions] = useState<Result['rows']>();
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(false);
  const generation = useRef(0);
  useLayoutEffect(
    () => () => {
      generation.current++;
    },
    []
  );
  async function check() {
    const id = ++generation.current;
    setBusy(true);
    fail(false);
    setVersions(undefined);
    try {
      const item = new URL(url).searchParams.get('entityId');
      if (!item) throw Error();
      const result = (await window.entry.run('cad_versions', { workspace, item })) as Result;
      if (generation.current === id) setVersions(result.rows);
    } catch {
      if (generation.current === id) fail(true);
    } finally {
      if (generation.current === id) setBusy(false);
    }
  }
  return (
    <div className="cad-versions">
      <button disabled={busy} onClick={() => void check()}>
        {busy ? 'Checking…' : versions ? 'Check for changes' : 'Preview and revisions'}
      </button>
      {error && <p role="alert">Couldn’t verify this drawing. Refresh the folder and try again.</p>}
      {versions?.map((row) => (
        <div key={row.version}>
          {row.current === 'yes' &&
            (row.image ? (
              <img alt={row.title + ' preview'} src={'data:image/png;base64,' + row.image} />
            ) : (
              <small>No preview published for this version.</small>
            ))}
          <strong>
            V{row.version}
            {row.current === 'yes' ? ' · Current' : ''}
          </strong>{' '}
          {row.title} <small>{row.updated}</small>
        </div>
      ))}
    </div>
  );
}
