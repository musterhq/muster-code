import React, { useLayoutEffect, useRef, useState } from 'react';
import {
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
    scope: 'Search the latest 100 messages from assigned project groups.',
  },
  gmail: { name: 'Gmail', icon: Mail, provider: 'Google', scope: '' },
  gchat: {
    name: 'Google Chat',
    icon: MessageCircle,
    provider: 'Google',
    scope: 'Lets Event Watch read new messages in Google Chat spaces you belong to. No search.',
  },
  drive: { name: 'Google Drive', icon: FolderClosed, provider: 'Google', scope: '' },
  github: {
    name: 'GitHub',
    icon: GitPullRequest,
    provider: 'GitHub',
    scope: 'Issues and pull requests in the selected repository.',
  },
  autodesk: {
    name: 'Autodesk Docs',
    icon: DraftingCompass,
    provider: 'Autodesk',
    scope: 'AutoCAD drawings (DWG) in your assigned folder.',
  },
};
type Service = keyof typeof services;
export function allowedServices(space: Space) {
  return (Object.keys(services) as Service[]).filter((service) => space[service]);
}

type Props = { space: Space; rows: Result['rows']; refresh: () => void };

export function Connections({ space, rows, refresh }: Props) {
  // The status refresh remounts each service panel to discard its search state.
  // Keep an unconfirmed revocation visible after that refresh.
  const [warnings, setWarnings] = useState<Partial<Record<Service, boolean>>>({});
  async function changeConnection(service: Service, connected: boolean) {
    const result = (await window.entry.run(connected ? 'disconnect' : 'connect', {
      workspace: space.id,
      service,
    })) as { revoked?: boolean } | undefined;
    setWarnings((previous) => ({ ...previous, [service]: connected && result?.revoked === false }));
  }
  return (
    <section className="connections">
      <small className="connection-privacy">
        <LockKeyhole />
        Your searches and results are private to you.
      </small>
      {allowedServices(space).map((service) => {
        const status = rows.find((row) => row.service === service)?.connected;
        if (status !== 'yes' && status !== 'no') return null;
        return (
          <ServicePanel
            key={service + status}
            hosts={space.browser ? space.browser_hosts : []}
            workspace={space.id}
            service={service}
            connected={status === 'yes'}
            refresh={refresh}
            changeConnection={() => changeConnection(service, status === 'yes')}
            unconfirmed={warnings[service]}
          />
        );
      })}
    </section>
  );
}

function ServicePanel({
  hosts,
  workspace,
  service,
  connected,
  refresh,
  changeConnection,
  unconfirmed,
}: {
  hosts: string[];
  workspace: string;
  service: Service;
  connected: boolean;
  changeConnection: () => Promise<void>;
  unconfirmed?: boolean;
  refresh: () => void;
}) {
  const { name, icon: Icon, provider, scope } = services[service];
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Result['rows']>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [instruction, setInstruction] = useState('');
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
  async function link() {
    reset('');
    const current = request.current;
    setBusy(true);
    setInstruction(connected ? 'Disconnecting…' : 'Finish connecting in your browser, then return here.');
    try {
      await changeConnection();
      if (current !== request.current) return;
      if (connected) {
        setInstruction('Checking connection…');
        refresh();
      }
    } catch {
      if (current !== request.current) return;
      setInstruction('');
      if (connected) refresh();
      setError(
        connected
          ? 'Couldn’t confirm disconnection. Refresh to check.'
          : 'Couldn’t connect. Try again or contact your administrator.'
      );
    } finally {
      if (current === request.current) setBusy(false);
    }
  }
  async function search() {
    const current = ++request.current;
    setBusy(true);
    setResults(undefined);
    setError('');
    try {
      const value = (await window.entry.run('search', { workspace, service, query: query.trim() })) as Result;
      if (current === request.current) setResults(value.rows);
    } catch {
      if (current !== request.current) return;
      setError('Search failed. Check your connection and try again.');
      refresh();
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
          <small>
            {connected ? 'Connected' : 'Not connected'}
            {scope && service !== 'mattermost' && ' · Read-only'}
          </small>
        </div>
        {service !== 'whatsapp' && (
          <button
            type="button"
            className={connected ? 'disconnect' : 'primary'}
            aria-label={(connected ? 'Disconnect ' : 'Connect ') + name}
            disabled={!!instruction && busy}
            onClick={() => void link()}
          >
            {connected ? (
              'Disconnect'
            ) : (
              <>
                Connect <ExternalLink />
              </>
            )}
          </button>
        )}
      </div>
      {scope && (
        <small className="connection-scope" id={service + '-scope'}>
          {scope}
        </small>
      )}
      {unconfirmed && (
        <p role="alert">
          Muster disconnected {name}, but {provider} hasn’t confirmed that access was removed. Check your{' '}
          {provider} account and remove Muster’s access there.
        </p>
      )}
      {instruction && <p role="status">{instruction}</p>}
      {connected && service !== 'mattermost' && service !== 'gchat' && !instruction && (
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
              aria-describedby={scope ? service + '-scope' : undefined}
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
      {connected && service !== 'mattermost' && service !== 'gchat' && !instruction && (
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
      {results?.map((row, index) => (
        <div key={row.url || index}>
          <button
            className="source"
            disabled={!row.url || service === 'whatsapp'}
            onClick={() => void open(row.url)}
          >
            <span>
              {row.title}
              <small>{row.detail}</small>
            </span>
            {row.url && <ExternalLink />}
          </button>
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
