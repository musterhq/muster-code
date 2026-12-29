import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Bell, Building2, Lock, MessageSquare, Palette, Plug, Search, Settings2, UserRound, X } from 'lucide-react';
import { PairingQr } from '../renderer/components/settings/PairingQr';
import { createPortal } from 'react-dom';
import '../renderer/components/preferences-screen.css';
import './Appearance.css';
import type { Home } from '../main/enterprise/session';
import { defaults, preferenceKey, restore, sections, workLabel, type Preferences, type SectionId } from './preferences';

export function usePreferences(home: Home) {
  const key = preferenceKey(home.site_id, home.user);
  const [value, setValue] = useState(() => {
    try {
      return restore(localStorage.getItem(key));
    } catch {
      return { ...defaults };
    }
  });
  const [temporary, setTemporary] = useState(false);
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.theme = value.theme;
    dataset.font = value.font;
    dataset.density = value.compact ? 'compact' : 'comfortable';
    dataset.motion = value.reducedMotion ? 'reduced' : 'system';
    dataset.text = value.textSize;
    return () => {
      delete dataset.theme;
      delete dataset.font;
      delete dataset.density;
      delete dataset.motion;
      delete dataset.text;
    };
  }, [value]);
  function change(update: Partial<Preferences> | 'reset') {
    const next = update === 'reset' ? { ...defaults } : { ...value, ...update };
    setValue(next);
    try {
      if (update === 'reset') localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }
  return { value, change, temporary };
}

type Props = {
  home: Home;
  origin?: string;
  prefs: ReturnType<typeof usePreferences>;
  connections: boolean;
  inbox?: boolean;
  drafts?: boolean;
  openConnections: () => void;
};

const icons: Record<SectionId, React.ReactNode> = {
  appearance: <Palette aria-hidden />,
  chat: <MessageSquare aria-hidden />,
  notifications: <Bell aria-hidden />,
  account: <UserRound aria-hidden />,
  connections: <Plug aria-hidden />,
};

// A tenant's display name and site ID are not authenticated network addresses.
function workHost(origin?: string) {
  if (!origin) return;
  try {
    const url = new URL(origin);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')) return url.host;
  } catch {
    // Older sessions may have no verified site address.
  }
}

export function Appearance({ home, origin, prefs, connections, inbox, drafts, openConnections }: Props) {
  const { value, change, temporary } = prefs;
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState<SectionId>('appearance');
  const label = (key: string, fallback: string) => workLabel(home.labels, key, fallback);
  const settings = label('settings', 'Settings');
  const settingsSearch = settings === 'Settings' ? 'Search settings' : 'Search ' + settings;
  const inboxTitle = label('inbox', 'My inbox');
  const visible = sections(query, connections, home.labels, [
    ...(inbox ? ['My inbox', inboxTitle] : []), ...(drafts ? ['My drafts'] : []),
  ]);
  const shown = visible.some((s) => s.id === current) ? current : visible[0]?.id;
  const host = workHost(origin);
  const launcher = useRef<HTMLButtonElement>(null);
  const [shell, setShell] = useState<Element | null>(null);
  useLayoutEffect(() => setShell(launcher.current?.closest('.shell') ?? null), []);
  function leave() {
    dialog.current?.close();
    launcher.current?.focus();
  }
  const body: Record<SectionId, React.ReactNode> = {
    appearance: (
      <>
        <Choice label="Theme" hint="System follows your computer’s appearance." name="theme" value={value.theme}
          options={[['system', 'System'], ['dark', 'Dark'], ['light', 'Light']]} set={(theme) => change({theme})} />
        <Choice label="Font" hint={<span className="font-preview">The quick brown fox jumps over the lazy dog.</span>}
          name="font" value={value.font} options={[['system','System'],['sans','Sans'],['serif','Serif'],['mono','Mono']]}
          set={font => change({font})} />
        <Choice label="Text size" hint="Adjust the size of text and controls." name="textSize" value={value.textSize}
          options={[['small', 'Small'], ['default', 'Default'], ['large', 'Large']]} set={(textSize) => change({textSize})} />
        <Choice label="Spacing" hint="Choose how much space appears between items." name="spacing"
          value={value.compact ? 'compact' : 'comfortable'} options={[['comfortable', 'Comfortable'], ['compact', 'Compact']]}
          set={(spacing) => change({compact: spacing === 'compact'})} />
        <Toggle label="Reduce motion" hint="Turn off slide and fade animations." checked={value.reducedMotion}
          set={(reducedMotion) => change({reducedMotion})} />
        {(inbox || drafts) && <h2 className="widget-heading">Personal widgets</h2>}
        {inbox && <Toggle label={inboxTitle} hint="Show my inbox on this device." checked={value.widgetInbox}
          set={widgetInbox => change({widgetInbox})} />}
        {drafts && <Toggle label="My drafts" hint="Show my private drafts on this device." checked={value.widgetDrafts}
          set={widgetDrafts => change({widgetDrafts})} />}
      </>
    ),
    chat: (
      <Choice label="Enter key" name="enter" hint={value.enter === 'send' ? 'Shift+Enter adds a new line.' : 'Cmd/Ctrl+Enter sends.'}
        value={value.enter} options={[['send', 'Send'], ['newline', 'New line']]} set={(enter) => change({enter})} />
    ),
    notifications: (
      <Toggle label="Mute inbox banners" hint="Hide the in-app update banner. Unread counts still show."
        checked={value.muteBanners} set={(muteBanners) => change({muteBanners})} />
    ),
    account: (
      <>
        <Row title={label('account', 'Work account')} hint={<><bdi>{home.user}</bdi><br/><bdi>{host ?? home.name}</bdi></>} />
        {host && origin?.startsWith('https://') && (
          <details className="work-phone">
            <summary>Connect a phone</summary>
            <p>On your phone, choose Sign in to your organisation → Scan work QR code. Check the site address, then sign in with your own account.</p>
            <PairingQr text={'muster://work?site=' + encodeURIComponent('https://' + host)} />
            <small>{host}</small>
          </details>
        )}
        <Row title="Access and permissions" locked hint={<>Managed by <bdi>{home.name}</bdi>. Ask your administrator to change them.</>}>
          <Lock aria-hidden />
        </Row>
        <Row title="Reset settings" hint="Restore the defaults for this site on this device.">
          <button className="settings-button secondary" onClick={() => change('reset')}>Reset</button>
        </Row>
      </>
    ),
    connections: (
      <Row title={label('connections', 'My connections')} hint="Connect or disconnect your personal accounts.">
        <button className="settings-button secondary" onClick={() => { leave(); openConnections(); }}>Open</button>
      </Row>
    ),
  };
  const group = (id: SectionId) => id === 'account' || id === 'connections' ? 'Workspace' : 'Preferences';
  const screen = (
    <dialog className="settings work-settings" ref={dialog} aria-labelledby="settings-title"
      onClose={() => setQuery('')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (query) { setQuery(''); field.current?.focus(); }
        else leave();
      }}>
      <div className="settings-sidebar">
        <div className="settings-sidebar-inner">
          <button type="button" className="settings-back settings-sidebar-back" onClick={leave}>
            <ArrowLeft size={15} aria-hidden />Back to app
          </button>
          <nav className="settings-nav" aria-label={settings + ' sections'}>
            <label className="settings-search">
              <Search size={13} aria-hidden />
              <input ref={field} type="search" placeholder={settingsSearch} aria-label={settingsSearch}
                spellCheck={false} autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
              {query && <button type="button" className="icon-button" aria-label="Clear search"
                onClick={() => { setQuery(''); field.current?.focus(); }}><X size={12} aria-hidden /></button>}
            </label>
            <div className="settings-nav-list">
              {visible.map((section, index) => (
                <React.Fragment key={section.id}>
                  {(!index || group(visible[index-1]!.id) !== group(section.id)) &&
                    <h2 className="settings-nav-group">{group(section.id) === 'Workspace' ? label('workspace', 'Workspace') : 'Preferences'}</h2>}
                  <button type="button" data-section={section.id} className="settings-nav-item"
                    aria-current={section.id === shown ? 'page' : undefined} tabIndex={section.id === shown ? 0 : -1}
                    onKeyDown={(event) => {
                      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
                      if (!step) return;
                      event.preventDefault();
                      const next = visible[(index + step + visible.length) % visible.length]!;
                      setCurrent(next.id);
                      dialog.current?.querySelector<HTMLButtonElement>(`[data-section="${next.id}"]`)?.focus();
                    }}
                    onClick={() => setCurrent(section.id)}>
                    {icons[section.id]}<span>{section.title}</span>
                  </button>
                </React.Fragment>
              ))}
            </div>
          </nav>
          <div className="settings-identity">
            <strong><Building2 aria-hidden /> {label('account', 'Work account')}</strong>
            <bdi>{home.user}</bdi>
            <bdi dir={host ? 'ltr' : 'auto'}>{host ?? home.name}</bdi>
          </div>
        </div>
      </div>
      <section className="settings-screen" aria-label={label('settings', 'App settings')}>
        <header className="settings-topbar">
          <span id="settings-title">{settings}</span>
          {shown && <select className="prefs-jump" aria-label={settings + ' section'} value={shown}
            onChange={(event) => { setQuery(''); setCurrent(event.target.value as SectionId); }}>
            {visible.map(section => <option key={section.id} value={section.id}>{section.title}</option>)}
          </select>}
          <button className="settings-close" aria-label="Done" title="Done" onClick={leave}><X aria-hidden /></button>
        </header>
        <div className="settings-shell">
          <div className="settings-pane">
            <div className="settings-scroll" key={shown}>
              <div className="settings-content">
                {shown ? <>
                  <div className="settings-title">
                    <div><h1>{visible.find(section => section.id === shown)!.title}</h1><p>{descriptions[shown]}</p></div>
                  </div>
                  <div className="preference-group">{body[shown]}</div>
                </> : <p role="status">No settings match “{query}”.</p>}
                {temporary && <p role="alert">Your changes will only last until you sign out.</p>}
              </div>
            </div>
          </div>
        </div>
      </section>
    </dialog>
  );
  return (
    <>
      <button className="preferences" ref={launcher} title={home.user} aria-label={settings} onClick={() => {
        const view = dialog.current;
        if (view?.show) view.show();
        else view?.setAttribute('open', '');
        field.current?.focus();
      }}>
        <Settings2 aria-hidden />
        <span>{settings}</span>
      </button>
      {shell ? createPortal(screen, shell) : screen}
    </>
  );
}

const descriptions: Record<SectionId, string> = {
  appearance: 'Theme, text size, spacing and motion on this device.',
  chat: 'Choose how you send messages.',
  notifications: 'Choose how you hear about inbox updates.',
  account: 'Your work account and settings on this device.',
  connections: 'Manage the accounts you use for work.',
};

function Row({title, hint, children, locked}: {
  title: string; hint: React.ReactNode; children?: React.ReactNode; locked?: boolean;
}) {
  return (
    <div className="preference-row" data-locked={locked}>
      <div className="preference-copy"><strong>{title}</strong><span>{hint}</span></div>
      {children && <div className="preference-control">{children}</div>}
    </div>
  );
}

function Choice<T extends string>({label, hint, name, value, options, set}: {
  label: string; hint: React.ReactNode; name: string; value: T; options: [T, string][]; set: (v: T) => void;
}) {
  return (
    <Row title={label} hint={hint}>
      <div className="preference-segmented" role="radiogroup" aria-label={label}>
        {options.map(([v, title]) => (
          <label key={v}>
            <input type="radio" name={name} value={v} checked={value === v} onChange={() => set(v)} />
            <span>{title}</span>
          </label>
        ))}
      </div>
    </Row>
  );
}

function Toggle({label, hint, checked, set}: {
  label: string; hint: string; checked: boolean; set: (v: boolean) => void;
}) {
  return (
    <Row title={label} hint={hint}>
      <input className="switch" type="checkbox" role="switch" aria-label={label} checked={checked}
        onChange={(event) => set(event.target.checked)} />
    </Row>
  );
}
