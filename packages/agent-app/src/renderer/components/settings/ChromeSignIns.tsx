/**
 * Settings › Integrations › Browser sign-ins (#911): copy the sign-ins from a Chrome profile into the in-app browser, one store
 * per Chrome profile, so a page opens already signed in and two accounts on one site stay apart. macOS asks the person once
 * whether Muster may read Chrome's sign-in key. The cookie values are written straight into the store by the main process and
 * never come back to this screen; only counts and names do.
 */
import React, {useCallback, useEffect, useState} from 'react';
import type {BrowserChromeImport, BrowserChromeStatus} from '../../../shared/browser-protocol';
import {device} from '../../../shared/device-noun';
import {invoke} from '../../bridge';
import {agoLabel} from '../../relativeTime';
import {notifySuccess} from '../../store';
import {cleanIpcError} from '../resourceErrors';
import './forge-accounts.css';

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** What one copy did, in a sentence. A sign-in that Chrome ties to this computer cannot be copied; the sentence says so. */
export function importSummary(done: BrowserChromeImport, name: string): string {
  if (!done.cookies) return `Nothing could be copied from ${name}.`;
  const lines = [`Copied ${plural(done.sites, 'sign-in')} from ${name}.`];
  if (done.undecryptable) lines.push(`${plural(done.undecryptable, 'cookie')} are tied to ${device().lower} by Chrome, so those sites will ask you to sign in again.`);
  return lines.join(' ');
}

export function ChromeSignIns(): React.ReactElement {
  const [view, setView] = useState<BrowserChromeStatus>();
  const [busy, setBusy] = useState<{id: string; label: 'Copying…' | 'Removing…'}>();
  const [error, setError] = useState('');
  const [result, setResult] = useState<{id: string; text: string}>();
  const refresh = useCallback(async () => { try { setView(await invoke('browser.signins', undefined)); } catch (cause) { setError(cleanIpcError(cause)); } }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const copy = async (id: string, name: string) => {
    if (busy) return;
    setBusy({id, label: 'Copying…'}); setError(''); setResult(undefined);
    try {
      const done = await invoke('browser.importSignins', {profileId: id});
      const text = importSummary(done, name);
      setResult({id, text}); if (done.cookies) notifySuccess(text);
      await refresh();
    } catch (cause) { setError(cleanIpcError(cause)); }
    finally { setBusy(undefined); }
  };
  const remove = async (id: string, name: string) => {
    if (busy) return;
    setBusy({id, label: 'Removing…'}); setError(''); setResult(undefined);
    try { await invoke('browser.clearData', {profileId: id}); notifySuccess(`Removed the sign-ins copied from ${name}.`); await refresh(); }
    catch (cause) { setError(cleanIpcError(cause)); }
    finally { setBusy(undefined); }
  };
  return <section className="forge-accounts chrome-signins" aria-label="Browser sign-ins">
    {view && !view.available && <p className="forge-note">{view.reason}</p>}
    <ul className="forge-account-list" role="list">
      {view?.profiles.map(profile => {
        const label = `Chrome · ${profile.name}`, progress = busy?.id === profile.id ? busy.label : undefined;
        return <li key={profile.id} className="forge-account">
          <span className="forge-account-host">{label}{profile.email ? ` · ${profile.email}` : ''}</span>
          <span className="forge-account-meta">{progress ?? (profile.imported ? `${plural(profile.imported.sites, 'site')} · ${agoLabel(profile.imported.at)}` : 'Not copied')}</span>
          <button type="button" className="forge-button" disabled={!!busy} onClick={() => void copy(profile.id, profile.name)} aria-label={`${profile.imported ? 'Copy again' : 'Copy'} sign-ins from ${label}`}>{profile.imported ? 'Copy again' : 'Copy sign-ins'}</button>
          {profile.imported && <button type="button" className="forge-button" disabled={!!busy} onClick={() => void remove(profile.id, profile.name)} aria-label={`Remove the sign-ins copied from ${label}`}>Remove</button>}
        </li>;
      })}
    </ul>
    {result && <p className="forge-note" role="status">{result.text}</p>}
    {error && <p className="forge-error" role="alert">{error}</p>}
    <p className="forge-note">Each Chrome profile gets its own store in the in-app browser, so two accounts on one site stay apart, and a page opens in the store that holds a sign-in for it. {device().title} asks once whether Muster may read Chrome’s sign-in key; if you say no, nothing is copied. Chrome itself is not changed, and Muster keeps only the site names.</p>
  </section>;
}
