import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, Cookie, Ellipsis, Globe, Plus, RotateCw, Search, Shield, ShieldCheck, Square, UserRound, X } from 'lucide-react';
import type { Space } from '../main/enterprise/session';
import type { ManagedBrowserState } from '../main/enterprise/browser';
import {Menu, MenuPopup} from '../renderer/components/AppMenu';
import {OVERLAY_SELECTOR} from '../renderer/overlayObserver';
import '../renderer/components/resource-tabs.css';
import '../renderer/components/browser-tab.css';
import './Browser.css';

type EntryEvents = { onBrowser?: (listener: (value: unknown) => void) => () => void };
type Command = (action: string, args?: Record<string, string>) => void;

type BrowserProps = { space: Space; browserUse?: boolean; onReviewPage?: () => void; onAsk?: (text: string) => void };

export function Browser({ space, onAsk, browserUse, onReviewPage }: BrowserProps) {
  const [version, setVersion] = useState(0);
  return (
    <BrowserPanel
      key={JSON.stringify([space.id, version])}
      space={space}
      onAsk={onAsk}
      browserUse={browserUse}
      onReviewPage={onReviewPage}
      retry={() => setVersion((v) => v + 1)}
    />
  );
}

function BrowserPanel({ space, retry, onAsk, browserUse, onReviewPage }: BrowserProps & { retry: () => void }) {
  const [state, setState] = useState<ManagedBrowserState>();
  const [denied, setDenied] = useState(false);
  const [address, setAddress] = useState('');
  const stage = useRef<HTMLDivElement>(null);
  const [showTools, setShowTools] = useState(false);
  const panelId = React.useId();
  const focusTab = useRef(false);
  const [tools, setTools] = useState(false);
  const [query, setQuery] = useState('');
  const previousQuery = useRef('');
  const ask = useRef(onAsk);
  const canObserve = useRef(false);
  useLayoutEffect(() => { canObserve.current = !!space.agent && browserUse === true && !!onReviewPage; }, [space.agent, browserUse, onReviewPage]);
  const addressInput = useRef<HTMLInputElement>(null);
  const command = useRef<Command>(() => {});
  const previous = useRef(space);
  const editing = useRef(false);
  const tab = state?.tabs.find((item) => item.id === state.active);
  useLayoutEffect(() => { ask.current = space.agent ? onAsk : undefined; }, [space.agent, onAsk]);
  useEffect(() => {
    setQuery('');
    previousQuery.current = '';
    setTools(false);
  }, [tab?.id, tab?.url]);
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
    let latest: ManagedBrowserState | undefined;
    function accept(value: unknown) {
      const next = value as ManagedBrowserState & { denied?: boolean };
      if (!live || failed || !next || next.lease !== lease) return;
      if (next.denied) {
        fail();
        return;
      }
      latest = next;
      setState(next);
    }
    const off = entry.onBrowser?.(accept);
    let operation = 0;
    const send: Command = (action, args = {}) => {
      if (!live || failed) return;
      if (!['check', 'position'].includes(action)) operation++;
      const pending = operation;
      void entry.run('browser', { ...envelope, action, ...args }).then(value => {
        if (action !== 'askSelection' || !value) return accept(value);
        const {selection, ...snapshot} = value as ManagedBrowserState & {selection?: string};
        if (!live || failed || pending !== operation || snapshot.lease !== lease || snapshot.active !== args.id ||
            !bounds() || !snapshot.tabs.some(item => item.id === args.id && item.url === args.url)) return;
        accept(snapshot);
        if (selection) ask.current?.(selection);
      }, fail);
    };
    command.current = send;
    function bounds() {
      if (document.hidden || document.querySelector('dialog[open],.document-pane') ||
          Array.from(document.querySelectorAll(OVERLAY_SELECTOR)).some(el => el.getClientRects().length) || !node.isConnected)
        return;
      const { x, y, width, height } = node.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      return { x: String(x), y: String(y), width: String(width), height: String(height) };
    }
    // The chat asks for one preview. Never retain the observation in tab state or send it as a message.
    const observe = async (event: Event) => {
      const request = (event as CustomEvent<{workspace: string; requestId: string}>).detail;
      if (!request || request.workspace !== envelope.workspace || typeof request.requestId !== 'string' ||
          !request.requestId || request.requestId.length > 128) return;
      const reply = (result: {text: string} | {error: string}) => {
        window.dispatchEvent(new CustomEvent('muster:work-browser-observed', {
          detail: {workspace: envelope.workspace, requestId: request.requestId, ...result},
        }));
      };
      const tab = latest?.tabs.find(item => item.id === latest?.active);
      if (!canObserve.current || failed || !bounds() || !tab?.url || tab.failed || tab.loading) {
        return reply({error: 'Open a workspace page and wait for it to load.'});
      }
      const pending = ++operation;
      try {
        const value = await entry.run('browser', {...envelope, action: 'observe',
          id: tab.id, url: tab.url, revision: String(tab.revision)}) as ManagedBrowserState & {observation?: string};
        if (!live || failed || pending !== operation || !canObserve.current || !bounds() ||
            value.lease !== lease || value.active !== tab.id || latest?.active !== tab.id ||
            !latest.tabs.some(item => item.id === tab.id && item.url === tab.url && item.revision === tab.revision)) {
          return reply({error: 'The page changed. Review it again.'});
        }
        const text = value.observation;
        reply(typeof text === 'string' && text.trim() && text.length <= 1500
          ? {text} : {error: 'No readable text on this page. Check that it is visible and try again.'});
      } catch {
        reply({error: 'Check workspace browser access and try again.'});
      }
    };
    window.addEventListener('muster:work-browser-observe', observe);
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
      attributeFilter: ['open', 'hidden', 'aria-hidden', 'role'],
    });
    document.addEventListener('visibilitychange', align);
    window.addEventListener('resize', align);
    return () => {
      live = false;
      off?.();
      window.removeEventListener('muster:work-browser-observe', observe);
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
    const current = stage.current?.closest('.managed-browser')?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    setAddress(tab?.url ?? '');
    if (focusTab.current) current?.focus();
    else if (tab && !tab.url) addressInput.current?.focus();
    focusTab.current = false;
  }, [tab?.id]);
  useEffect(() => {
    if (!editing.current) setAddress(tab?.url ?? '');
  }, [tab?.url, state]);
  function navigate(url: string) {
    editing.current = false;
    setAddress(url);
    command.current('navigate', { url });
  }
  const page = tab && !tab.loading && !tab.failed && tab.url ? { id: tab.id, url: tab.url } : undefined;
  function find(back = false) {
    if (!page || !query.trim()) return;
    command.current('find', {...page, query, direction: back ? 'back' : 'forward',
      repeat: query === previousQuery.current ? '1' : '0'});
    previousQuery.current = query;
  }
  function toggleTools() {
    if (tools && page && previousQuery.current) command.current('stopFind', page);
    previousQuery.current = '';
    setQuery('');
    setTools(!tools);
  }
  const publicWeb = state?.publicWeb === true;
  const search = publicWeb || state?.hosts.some(host => host === 'html.duckduckgo.com');
  const tabs = state?.tabs ?? [];
  function navigateTabs(event: React.KeyboardEvent, index: number) {
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : event.key === 'ArrowRight' ? (index + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : -1;
    if (next < 0 || index === next) return;
    event.preventDefault();
    focusTab.current = true;
    command.current('select', {id: tabs[next].id});
  }
  if (denied) return (
    <div className="browser-empty" role="alert">
      <ShieldCheck />
      <h2>Browser access changed</h2>
      <p>Check your connection and try again.</p>
      <button onClick={retry}>Reopen browser</button>
    </div>
  );
  return (
    <section className="managed-browser" aria-label="Workspace browser">
      <div className="workspace-head">
        <div className="workspace-tabs-shell">
          <div className="workspace-tabs" role="tablist" aria-label="Browser tabs">
            {tabs.map((item, index) => {
              const title = item.url ? item.title || item.url : 'New tab';
              const selected = item.id === state?.active;
              const close = () => command.current('close', {id: item.id});
              return (
                <div key={item.id} className={'workspace-tab' + (selected ? ' is-active' : '')}>
                  <button type="button" className="workspace-tab-label" title={title} role="tab"
                    id={panelId + item.id} aria-selected={selected} tabIndex={selected ? 0 : -1}
                    aria-controls={panelId} onKeyDown={event => navigateTabs(event, index)}
                    onAuxClick={event => { if (event.button === 1) { event.preventDefault(); close(); } }}
                    onClick={() => command.current('select', {id: item.id})}>
                    {item.loading ? <RotateCw className="workspace-tab-icon spin" /> : <Globe className="workspace-tab-icon" />}
                    <span className="workspace-tab-title">{title}</span>
                  </button>
                  <button type="button" className="workspace-tab-close" title="Close tab" aria-label={'Close tab ' + title} onClick={close}>
                    <X size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
        <button className="resource-add-trigger" title="New tab" aria-label="New tab"
          disabled={!state || tabs.length >= 8} onClick={() => command.current('new')}><Plus size={15} /></button>
      </div>
      <div className="browser-tab" role="tabpanel" id={panelId} aria-labelledby={tab && panelId + tab.id}>
        <div className="browser-toolbar">
          <div className="browser-navigation" role="group" aria-label="Browser navigation">
            <button className="browser-icon" title="Go back" aria-label="Go back"
              disabled={!tab?.back} onClick={() => command.current('back')}><ArrowLeft size={15}/></button>
            <button className="browser-icon" title="Go forward" aria-label="Go forward"
              disabled={!tab?.forward} onClick={() => command.current('forward')}><ArrowRight size={15}/></button>
            <button className="browser-icon" title={tab?.loading ? 'Stop loading' : 'Reload page'}
              aria-label={tab?.loading ? 'Stop loading' : 'Reload page'} disabled={!tab?.url}
              onClick={() => command.current(tab?.loading ? 'stop' : 'reload')}>
              {tab?.loading ? <Square size={13}/> : <RotateCw size={14}/>}
            </button>
          </div>
          <form className="browser-address-form" onSubmit={event => {
            event.preventDefault();
            if (address.trim()) navigate(address.trim());
          }}>
            <Globe size={14} aria-hidden />
            <input aria-label="Website address" ref={addressInput} required disabled={!state}
              maxLength={8192} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
              placeholder={search ? 'DuckDuckGo or web address' : 'Enter a website address'}
              value={address} onFocus={event => event.currentTarget.select()}
              onChange={event => { editing.current = true; setAddress(event.target.value); }}
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  editing.current = false;
                  setAddress(tab?.url ?? '');
                  event.currentTarget.blur();
                }
              }}/>
            <button type="submit" disabled={!state || !address.trim()} aria-label="Navigate to website">Go</button>
          </form>
          <button className="browser-icon browser-more" aria-label="Toggle page tools" title="Page tools"
            aria-expanded={showTools} onClick={() => { if (tools) toggleTools(); setShowTools(!showTools); }}>
            <Ellipsis size={17}/>
          </button>
          <div className="browser-tools" role="group" aria-label="Page tools" hidden={!showTools}>
            <button className={'browser-icon browser-menu-button' + (tools ? ' is-on' : '')}
              aria-label="Find on page" aria-expanded={tools} disabled={!page} onClick={toggleTools}>
              <Search size={14}/> Find on page <ChevronDown size={11}/>
            </button>
            <Menu.Root>
              <Menu.Trigger className="browser-icon browser-menu-button" disabled={!state}
                aria-label={'Browser profile: ' + space.name} title={'Browser profile: ' + space.name}>
                <UserRound size={14}/><span className="browser-profile-name">{space.name}</span><ChevronDown size={11}/>
              </Menu.Trigger>
              <MenuPopup align="end" className="browser-menu managed-profile-menu" positionerClassName="managed-menu-layer" aria-label="Workspace browser profile">
                <p className="browser-menu-note">{space.name} · Sign-ins stay in this workspace browser until you close it.</p>
                <Menu.Separator className="browser-menu-separator"/>
                <Menu.Item aria-label="Clear workspace cookies" onClick={() => command.current('clearCookies')}>
                  <Cookie size={14}/><span className="browser-menu-label">Clear site data…</span>
                </Menu.Item>
              </MenuPopup>
            </Menu.Root>
          </div>
        </div>
        {tab?.url && <div className="browser-load-status" role="status" aria-live="polite">
          <Globe size={12} aria-hidden/><span className="browser-title">{tab.loading ? 'Loading page…' : tab.title || tab.url}</span>
        </div>}
        {browserUse && space.agent && onReviewPage && <div className="browser-bar managed-review">
          <span>Only visible text will be added to your draft.</span>
          <button type="button" disabled={!page} onClick={onReviewPage}>Review page text</button>
        </div>}
        {tab?.failed && <div className="browser-error" role="alert">
          <p>This page couldn’t open. Check the address or reload.</p>
          <div className="browser-actions"><button onClick={() => command.current('reload')}>Retry page</button></div>
        </div>}
        {tools && page && <div className="browser-bar managed-find">
          <form role="search" onSubmit={event => { event.preventDefault(); find(); }}
            onKeyDown={event => {
              if (event.key === 'Escape') { event.stopPropagation(); toggleTools(); }
              if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); find(true); }
            }}>
            <Search size={14}/>
            <input autoFocus aria-label="Find on page" placeholder="Find on page" maxLength={200}
              autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} />
            <button type="button" aria-label="Previous match" disabled={!query.trim()} onClick={() => find(true)}><ChevronUp size={14}/></button>
            <button type="submit" aria-label="Next match" disabled={!query.trim()}><ChevronDown size={14}/></button>
          </form>
          {space.agent && onAsk && <button aria-label="Ask about selection" title="Add the selected text to your draft for review"
            onClick={() => command.current('askSelection', page)}>Ask about selection</button>}
        </div>}
        {state?.notice && <p className="browser-notice" role="status">{state.notice}</p>}
        <div ref={stage} className="browser-surface" role="region" aria-label="Website content" aria-busy={!!tab?.loading}>
          {!state ? <div className="browser-empty" role="status"><Globe size={26}/><p>Opening browser…</p></div>
          : !tab?.url && <div className="browser-empty browser-start">
            <button onClick={() => addressInput.current?.focus()}><Globe size={26}/>Browse a website</button>
            <span>{publicWeb ? 'Enter a public HTTPS address or search with DuckDuckGo.'
              : search ? 'Search with DuckDuckGo or enter an approved address.'
              : 'Enter an approved website address.'}</span>
            {search && <span>Keep private details out of public searches.</span>}
            {!!state.hosts.length && <div className="browser-actions">{state.hosts.map(host =>
              <button key={host} onClick={() => navigate(host)}>{host}</button>)}</div>}
          </div>}
        </div>
        <footer className="browser-profile"><Shield size={12} aria-hidden/>
          <span>{space.name} profile</span><span>History lasts for this tab</span>
        </footer>
      </div>
    </section>
  );
}
