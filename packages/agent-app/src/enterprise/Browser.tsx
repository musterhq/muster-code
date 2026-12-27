import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Cookie, Globe2, Plus, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type { Space } from '../main/enterprise/session';
import type { ManagedBrowserState } from '../main/enterprise/browser';
import './Browser.css';

type EntryEvents = { onBrowser?: (listener: (value: unknown) => void) => () => void };
type Command = (action: string, args?: Record<string, string>) => void;

export function Browser({ space }: { space: Space }) {
  const [version, setVersion] = useState(0);
  return (
    <BrowserPanel
      key={JSON.stringify([space.id, version])}
      space={space}
      retry={() => setVersion((v) => v + 1)}
    />
  );
}

function BrowserPanel({ space, retry }: { space: Space; retry: () => void }) {
  const [state, setState] = useState<ManagedBrowserState>();
  const [denied, setDenied] = useState(false);
  const [address, setAddress] = useState('');
  const stage = useRef<HTMLDivElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const command = useRef<Command>(() => {});
  const previous = useRef(space);
  const editing = useRef(false);
  const tab = state?.tabs.find((item) => item.id === state.active);
  useEffect(() => {
    if (previous.current !== space) {
      previous.current = space;
      command.current('check');
    }
  }, [space]);
  useLayoutEffect(() => {
    const node = stage.current!;
    const lease = crypto.randomUUID();
    const entry = window.entry as typeof window.entry & EntryEvents;
    let live = true,
      resizeTimer = 0,
      failed = false;
    const envelope = { workspace: space.id, lease };
    function fail() {
      if (!live || failed) return;
      failed = true;
      setDenied(true);
      setState(undefined);
      setAddress('');
      void entry.run('browser', { ...envelope, action: 'unmount' }).catch(() => {});
    }
    function accept(value: unknown) {
      const next = value as ManagedBrowserState & { denied?: boolean };
      if (!live || failed || !next || next.lease !== lease) return;
      if (next.denied) {
        fail();
        return;
      }
      setState(next);
    }
    const off = entry.onBrowser?.(accept);
    const send: Command = (action, args = {}) => {
      if (!live || failed) return;
      void entry.run('browser', { ...envelope, action, ...args }).then(accept, fail);
    };
    command.current = send;
    function bounds() {
      if (document.hidden || document.querySelector('dialog[open],.document-pane') || !node.isConnected)
        return;
      const { x, y, width, height } = node.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      return { x: String(x), y: String(y), width: String(width), height: String(height) };
    }
    let last = bounds();
    send('mount', { ...last, url: space.browser_home || '' });
    function align() {
      const next = bounds();
      if (JSON.stringify(next) === JSON.stringify(last)) return;
      last = next;
      clearTimeout(resizeTimer);
      send('hide');
      // Do not send an authorization request for every frame of a window drag.
      if (next) resizeTimer = window.setTimeout(() => send('position', next), 90);
    }
    const resize = new ResizeObserver(align);
    resize.observe(node);
    const changes = new MutationObserver(align);
    changes.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    document.addEventListener('visibilitychange', align);
    window.addEventListener('resize', align);
    return () => {
      live = false;
      off?.();
      command.current = () => {};
      clearTimeout(resizeTimer);
      resize.disconnect();
      changes.disconnect();
      document.removeEventListener('visibilitychange', align);
      window.removeEventListener('resize', align);
      void entry.run('browser', { ...envelope, action: 'unmount' }).catch(() => {});
    };
  }, []);
  useEffect(() => {
    editing.current = false;
    stage.current
      ?.closest('.managed-browser')
      ?.querySelector('.web-tab[data-active="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    setAddress(tab?.url ?? '');
    if (tab && !tab.url) addressInput.current?.focus();
  }, [tab?.id]);
  useEffect(() => {
    if (!editing.current) setAddress(tab?.url ?? '');
  }, [tab?.url, state]);
  const message =
    state?.notice || (tab?.failed ? 'This page couldn’t open. Check the address or reload.' : '');
  function navigate(url: string) {
    editing.current = false;
    setAddress(url);
    command.current('navigate', { url });
  }
  if (denied)
    return (
      <div className="empty" role="alert">
        <ShieldCheck />
        <h2>Browser access changed</h2>
        <p>Check your connection and try again.</p>
        <button className="back" onClick={retry}>
          Try again
        </button>
      </div>
    );
  return (
    <section className="managed-browser" aria-label="Workspace browser">
      <div className="web-tabs">
        <div className="web-tab-list" role="group" aria-label="Browser tabs">
          {state?.tabs.map((item) => {
            const title = item.url ? item.title || item.url : 'New tab';
            return (
              <div className="web-tab" key={item.id} data-active={item.id === state.active}>
                <button
                  title={title}
                  aria-label={item.url ? title : 'Blank tab'}
                  aria-pressed={item.id === state.active}
                  onClick={() => command.current('select', { id: item.id })}
                >
                  {item.loading ? <RefreshCw className="spin" /> : <Globe2 />}
                  <span>{title}</span>
                </button>
                <button
                  title="Close tab"
                  aria-label={'Close tab ' + title}
                  onClick={() => command.current('close', { id: item.id })}
                >
                  <X />
                </button>
              </div>
            );
          })}
        </div>
        <button
          title="New tab"
          aria-label="New tab"
          disabled={!state || state.tabs.length >= 8}
          onClick={() => command.current('new')}
        >
          <Plus />
        </button>
      </div>
      <form
        className="web-tools"
        onSubmit={(e) => {
          e.preventDefault();
          if (address.trim()) navigate(address.trim());
        }}
      >
        <button
          type="button"
          title="Back"
          aria-label="Back"
          disabled={!tab?.back}
          onClick={() => command.current('back')}
        >
          <ArrowLeft />
        </button>
        <button
          type="button"
          title="Forward"
          aria-label="Forward"
          disabled={!tab?.forward}
          onClick={() => command.current('forward')}
        >
          <ArrowRight />
        </button>
        <button
          type="button"
          title={tab?.loading ? 'Stop' : 'Reload'}
          aria-label={tab?.loading ? 'Stop' : 'Reload'}
          disabled={!tab?.url}
          onClick={() => command.current(tab?.loading ? 'stop' : 'reload')}
        >
          {tab?.loading ? <X /> : <RefreshCw />}
        </button>
        <div className="web-address">
          <input
            aria-label="Website address"
            ref={addressInput}
            required
            disabled={!state}
            maxLength={8192}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Website address"
            value={address}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              editing.current = true;
              setAddress(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                editing.current = false;
                setAddress(tab?.url ?? '');
              }
            }}
          />
          <button title="Go" aria-label="Go" disabled={!address.trim() || !state}>
            <ArrowRight />
          </button>
        </div>
        <button
          type="button"
          title="Clear workspace cookies and browsing data"
          aria-label="Clear workspace cookies"
          disabled={!state}
          onClick={() => command.current('clearCookies')}
        >
          <Cookie />
        </button>
      </form>
      {message && (
        <small role="status" className="web-notice">
          {message}
        </small>
      )}
      <div ref={stage} className="web-viewport">
        {!state ? (
          <small role="status">Checking browser access…</small>
        ) : (
          !tab?.url && (
            <section className="web-sites">
              <ShieldCheck />
              <h2>Workspace websites</h2>
              <p>Choose an approved site. Sign-ins stay in this browser until you leave it.</p>
              {state.hosts.map((host) => (
                <button key={host} onClick={() => navigate(host)}>
                  <Globe2 />
                  <span>{host}</span>
                  <ArrowRight />
                </button>
              ))}
            </section>
          )
        )}
      </div>
    </section>
  );
}
