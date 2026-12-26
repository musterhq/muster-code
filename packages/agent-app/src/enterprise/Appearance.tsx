import React, { useLayoutEffect, useRef, useState } from 'react';
import { Settings2 } from 'lucide-react';
import type { Home } from '../main/enterprise/session';

type Appearance = {
  theme: 'system' | 'light' | 'dark';
  compact: boolean;
  reducedMotion: boolean;
};

function restore(key: string): Appearance {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
    return {
      theme: stored.theme === 'light' || stored.theme === 'dark' ? stored.theme : 'system',
      compact: stored.compact === true,
      reducedMotion: stored.reducedMotion === true,
    };
  } catch {
    return { theme: 'system', compact: false, reducedMotion: false };
  }
}

export function Appearance({ home }: { home: Home }) {
  const key = JSON.stringify(['muster.appearance', home.site_id, home.user]);
  const [value, setValue] = useState(() => restore(key));
  const [temporary, setTemporary] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.theme = value.theme;
    dataset.density = value.compact ? 'compact' : 'comfortable';
    dataset.motion = value.reducedMotion ? 'reduced' : 'system';
    return () => {
      delete dataset.theme;
      delete dataset.density;
      delete dataset.motion;
    };
  }, [value]);
  function change(update: Partial<Appearance>) {
    const next = { ...value, ...update };
    setValue(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }
  return (
    <>
      <button
        className="preferences"
        title={home.user + ' · Appearance'}
        aria-label="Appearance"
        onClick={() => dialog.current?.showModal()}
      >
        <Settings2 />
        <span>{home.user}</span>
      </button>
      <dialog className="appearance" ref={dialog} aria-labelledby="appearance-title">
        <h2 id="appearance-title">Appearance</h2>
        <p>
          These choices apply to {home.user} at {home.name} on this device.
        </p>
        <label>
          Theme
          <select
            value={value.theme}
            onChange={(e) => change({ theme: e.target.value as Appearance['theme'] })}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <label>
          Spacing
          <select
            value={value.compact ? 'compact' : 'comfortable'}
            onChange={(e) => change({ compact: e.target.value === 'compact' })}
          >
            <option value="comfortable">Comfortable</option>
            <option value="compact">Compact</option>
          </select>
        </label>
        <label>
          Reduce motion
          <input
            type="checkbox"
            checked={value.reducedMotion}
            onChange={(e) => change({ reducedMotion: e.target.checked })}
          />
        </label>
        {temporary && <p role="alert">Your changes will only last until you sign out.</p>}
        <button className="primary" onClick={() => dialog.current?.close()}>
          Done
        </button>
      </dialog>
    </>
  );
}
