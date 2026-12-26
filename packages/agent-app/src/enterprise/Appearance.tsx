import React, { useLayoutEffect, useRef, useState } from 'react';
import { Bell, Check, Lock, MessageSquare, Palette, Plug, Search, Settings2, UserRound, X } from 'lucide-react';
import type { Home } from '../main/enterprise/session';
import { defaults, preferenceKey, restore, sections, type Preferences, type SectionId } from './preferences';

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
    dataset.density = value.compact ? 'compact' : 'comfortable';
    dataset.motion = value.reducedMotion ? 'reduced' : 'system';
    dataset.text = value.textSize;
    return () => {
      delete dataset.theme;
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
  prefs: ReturnType<typeof usePreferences>;
  connections: boolean;
  openConnections: () => void;
};

function Choice<T extends string>(props: {
  label: string;
  hint?: string;
  value: T;
  options: [T, string][];
  set: (v: T) => void;
}) {
  return (
    <label className="setting">
      <span>
        {props.label}
        {props.hint && <small>{props.hint}</small>}
      </span>
      <select value={props.value} onChange={(e) => props.set(e.target.value as T)}>
        {props.options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function Toggle(props: { label: string; hint?: string; checked: boolean; set: (v: boolean) => void }) {
  return (
    <label className="setting">
      <span>
        {props.label}
        {props.hint && <small>{props.hint}</small>}
      </span>
      <input className="switch" type="checkbox" role="switch" checked={props.checked} onChange={(e) => props.set(e.target.checked)} />
    </label>
  );
}

const icons: Record<SectionId, React.ReactNode> = {
  appearance: <Palette aria-hidden />,
  chat: <MessageSquare aria-hidden />,
  notifications: <Bell aria-hidden />,
  account: <UserRound aria-hidden />,
  connections: <Plug aria-hidden />,
};

function ThemeTiles(props: { value: Preferences['theme']; set: (v: Preferences['theme']) => void }) {
  const options: [Preferences['theme'], string][] = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];
  return (
    <fieldset className="setting theme-tiles">
      <legend>Theme</legend>
      <div>
        {options.map(([v, text]) => (
          <label key={v} className="theme-tile">
            <input type="radio" name="theme" value={v} checked={props.value === v} onChange={() => props.set(v)} />
            <span className="theme-preview" data-preview={v} aria-hidden>
              <i />
              <b />
              <b />
            </span>
            <span className="theme-name">
              {props.value === v && <Check aria-hidden />}
              {text}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Appearance({ home, prefs, connections, openConnections }: Props) {
  const { value, change, temporary } = prefs;
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState<SectionId>('appearance');
  const visible = sections(query, connections);
  const shown = visible.some((s) => s.id === current) ? current : visible[0]?.id;
  const scope = `Saved for ${home.user} at ${home.name} on this device only.`;
  const body: Record<SectionId, React.ReactNode> = {
    appearance: (
      <>
        <ThemeTiles value={value.theme} set={(theme) => change({ theme })} />
        <Choice
          label="Text size"
          value={value.textSize}
          options={[['small', 'Small'], ['default', 'Default'], ['large', 'Large']]}
          set={(textSize) => change({ textSize })}
        />
        <Choice
          label="Spacing"
          value={value.compact ? 'compact' : 'comfortable'}
          options={[['comfortable', 'Comfortable'], ['compact', 'Compact']]}
          set={(v) => change({ compact: v === 'compact' })}
        />
        <Toggle
          label="Reduce motion"
          hint="Turn off animations and transitions."
          checked={value.reducedMotion}
          set={(reducedMotion) => change({ reducedMotion })}
        />
      </>
    ),
    chat: (
      <Choice
        label="Enter key"
        hint={value.enter === 'send' ? 'Shift+Enter adds a new line.' : 'Cmd/Ctrl+Enter sends.'}
        value={value.enter}
        options={[['send', 'Enter sends'], ['newline', 'Enter adds a new line']]}
        set={(enter) => change({ enter })}
      />
    ),
    notifications: (
      <Toggle
        label="Mute inbox banners"
        hint="Hides the in-app update banner. Unread counts still show."
        checked={value.muteBanners}
        set={(muteBanners) => change({ muteBanners })}
      />
    ),
    account: (
      <>
        <div className="setting">
          <span>
            {home.user}
            <small>{home.name}</small>
          </span>
        </div>
        <div className="setting locked" data-locked>
          <Lock aria-hidden />
          <span>
            Access and permissions
            <small>Managed by {home.name}. Ask your administrator to change them.</small>
          </span>
        </div>
        <div className="setting">
          <span>
            Reset settings
            <small>Restore the defaults for this site on this device.</small>
          </span>
          <button onClick={() => change('reset')}>Reset</button>
        </div>
      </>
    ),
    connections: (
      <div className="setting">
        <span>
          My connections
          <small>Connect or disconnect your personal accounts.</small>
        </span>
        <button
          onClick={() => {
            dialog.current?.close();
            openConnections();
          }}
        >
          Open
        </button>
      </div>
    ),
  };
  return (
    <>
      <button
        className="preferences"
        title={home.user}
        aria-label="Settings"
        onClick={() => {
          dialog.current?.showModal();
          field.current?.focus();
        }}
      >
        <Settings2 aria-hidden />
        <span>Settings</span>
      </button>
      <dialog className="appearance settings" ref={dialog} aria-labelledby="settings-title" onClose={() => setQuery('')}>
        <header>
          <h2 id="settings-title">Settings</h2>
          <button className="settings-close" aria-label="Done" title="Done" onClick={() => dialog.current?.close()}>
            <X aria-hidden />
          </button>
        </header>
        <div className="settings-layout">
          <nav aria-label="Settings sections">
            <label className="settings-search">
              <Search aria-hidden />
              <input
                ref={field}
                type="search"
                placeholder="Search settings"
                aria-label="Search settings"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            {visible.map((s) => (
              <button key={s.id} aria-current={s.id === shown ? 'page' : undefined} onClick={() => setCurrent(s.id)}>
                {icons[s.id]}
                <span>{s.title}</span>
              </button>
            ))}
          </nav>
          <section aria-labelledby="settings-section">
            {shown ? (
              <>
                <h3 id="settings-section">{visible.find((s) => s.id === shown)!.title}</h3>
                <p>{scope}</p>
                {body[shown]}
              </>
            ) : (
              <p role="status">No settings match “{query}”.</p>
            )}
            {temporary && <p role="alert">Your changes will only last until you sign out.</p>}
          </section>
        </div>
      </dialog>
    </>
  );
}
