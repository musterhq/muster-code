/**
 * Settings › Integrations › Phone (#326, docs/mobile/DESIGN.md): the relay address, Pair a phone (a one-time QR and its link),
 * and the paired phones with their access (Read only by default, or Can act) and Revoke.
 */
import {Laptop,Smartphone,RefreshCw,ShieldCheck} from 'lucide-react';
import React, {useRef,useCallback, useEffect, useId, useState} from 'react';
import type {MobileDeviceView, MobilePairing, MobileStatus} from '../../../shared/domains/mobile-protocol';
import {groupCheckCode} from '../../../shared/mobile/channel';
import {device} from '../../../shared/device-noun';
import {invoke, subscribe} from '../../bridge';
import {notifyError} from '../../store';
import {qrcodegen} from '../../vendor/qrcodegen';

/** The QR as one SVG path of 1×1 squares (dark on light, with the 4-module quiet zone). */
export function PairingQr({text}: {text: string}): React.ReactElement {
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM);
  const parts: string[] = [];
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) parts.push(`M${x} ${y}h1v1h-1z`);
  const quiet = 4, side = qr.size + quiet * 2;
  return <svg role="img" aria-label="Pairing code" data-qr-size={qr.size} width={232} height={232} viewBox={`${-quiet} ${-quiet} ${side} ${side}`} shapeRendering="crispEdges">
    <rect x={-quiet} y={-quiet} width={side} height={side} fill="#ffffff"/>
    <path d={parts.join('')} fill="#000000"/>
  </svg>;
}

function Row({title, description, children}: {title: string; description: React.ReactNode; children?: React.ReactNode}) {
  const id = useId();
  return <div className="preference-row" role="group" aria-labelledby={id}><span className="preference-copy"><strong id={id}>{title}</strong><span>{description}</span></span>{children && <span className="preference-control">{children}</span>}</div>;
}
const PLATFORMS: Record<string, string> = {ios: 'iOS', android: 'Android'};
const platformName = (platform: string) => PLATFORMS[platform] ?? platform;
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}) : 'Never';

export function PhoneSettings(): React.ReactElement {
  const [status, setStatus] = useState<MobileStatus | null>(null);
  const [relay, setRelay] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [link, setLink] = useState<MobilePairing | null>(null);
  const [resetting, setResetting] = useState(false);
  const noun = device();
  const generation=useRef(0),dirty=useRef(false);
  const [problem,setProblem]=useState('');
  const [expired,setExpired]=useState(false);
  const [copied,setCopied]=useState(false);
  useEffect(()=>{
    setCopied(false);
    if(!link)return;
    const timer=setTimeout(()=>{setExpired(true);setLink(null);},Math.max(0,Date.parse(link.expiresAt)-Date.now()));
    return ()=>clearTimeout(timer);
  },[link?.expiresAt]);
  const reload = useCallback(async () => {
    const version=++generation.current;
    try {
      const next=await invoke('mobile.status',{});if(!next||generation.current!==version)return;
      setProblem('');
      if(next.pairing||next.devices.some(d=>d.connected))setExpired(false);
      setStatus(next); if(!dirty.current)setRelay(next.relayUrl??'');
      // The link (it holds the one-time code) is read only here, for the QR, while pairing is open and no phone took it.
      if(!next.pairing||next.pairing.pending){setLink(null);return;}
      const fresh=await invoke('mobile.pair.link',{});
      if(generation.current===version)setLink(fresh??null);
    } catch { if(generation.current===version){setLink(null);setProblem('Could not refresh the connection.');} }
  }, []);
  useEffect(() => {
    void reload();
    return subscribe(event => { if (event.type === 'mobileChanged') void reload(); });
  }, [reload]);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); await reload(); } catch (cause) { notifyError(cause); } finally { setBusy(false); }
  };
  const setAccess = (phone: MobileDeviceView) => run(() => invoke('mobile.devices.setAccess', {id: phone.id, access: phone.access === 'act' ? 'read-only' : 'act'}));
  const reset = () => run(async () => { setResetting(false); await invoke('mobile.reset', {}); });
  const revoke = (phone: MobileDeviceView) => run(async () => { setConfirming(null); await invoke('mobile.devices.revoke', {id: phone.id}); });

  const count=status?.devices.filter(d=>d.connected).length??0;
  return <section className="phone-panel" aria-label="Phone settings">
    {problem&&<p role="alert">{problem} <button onClick={()=>void reload()}>Retry</button></p>}
    {!status ? !problem&&<p className="project-edit-hint" role="status" aria-busy="true">Loading…</p> : <>
      <div className="phone-overview" aria-label="Connection status">
        <div aria-hidden="true" className="phone-symbol"><Laptop size={30}/><span/><Smartphone size={22}/></div>
        <div><strong>{status.desktopName||noun.title}</strong>
          <p role="status">{count?count+(count===1?' phone connected':' phones connected'):status.pairing?.pending?'Compare the codes':status.pairing?'Waiting for a scan':!status.relayUrl?'Set up your connection':status.relay==='connecting'?'Connecting…':status.relay==='offline'?'Relay offline':status.devices.length?'Phones offline':'Ready to pair'}</p>
        </div>
        <button type="button" aria-label="Refresh connection" className="icon-button" disabled={busy} onClick={()=>void reload()}><RefreshCw size={16}/></button>
      </div>
      <p className="phone-note"><ShieldCheck size={15}/>End-to-end encrypted. New phones start with read-only access.</p>
      {expired&&<p role="status">Pairing code expired. Choose Pair a phone to get a new code.</p>}
      <div className="preference-group">
        <Row title="Relay" description={<>{status.relayUrl ? status.relay === 'online' ? 'Connected.' : status.relay === 'connecting' ? 'Connecting…' : status.relayError ?? (status.relay === 'off' ? 'Not connected until you pair a phone.' : 'Not connected.') : 'Enter your own secure relay URL to pair.'}</>}>
          <input className="ws-input" aria-label="Relay address" value={relay} placeholder="wss://relay.example.com" onChange={event=>{dirty.current=true;setRelay(event.target.value);}}/>
          <button type="button" className="settings-button secondary" disabled={busy || relay.trim() === (status.relayUrl ?? '')} onClick={() => void run(async()=>{await invoke('mobile.relay.set',{url:relay.trim()||null});dirty.current=false;})}>Save</button>
        </Row>
        <Row title="On the same network" description={<>Use a direct connection on Wi-Fi. {status.lan?.enabled ? status.lan.addresses.length ? <>Phones reach {noun.lower} at <code>{status.lan.addresses.join(', ')}</code>.</> : status.relayUrl ? 'No private network address right now.' : 'Starts with phone access.' : 'Off: phones always use the relay.'}</>}>
          <button type="button" role="switch" className="preference-switch" aria-label="Connect directly on the same network" aria-checked={status.lan?.enabled !== false} disabled={busy} onClick={() => void run(() => invoke('mobile.lan.set', {enabled: status.lan?.enabled === false}))}><span/></button>
        </Row>
        <Row title="Pair a phone" description={!status.secureStorage ? `Pairing needs ${noun.secretStore}, which is not available on ${noun.lower}.` : `Scan the one-time code in Muster on your phone. It lasts five minutes.`}>
          {status.pairing
            ? <button type="button" className="settings-button secondary" disabled={busy} onClick={() => void run(() => invoke('mobile.pair.cancel', {}))}>Cancel</button>
            : <button type="button" className="settings-button" disabled={busy || !status.relayUrl || !status.secureStorage} onClick={() => void run(() => invoke('mobile.pair.start', {}))}>Pair a phone</button>}
        </Row>
      </div>
      {status.pairing?.pending ? <div className="preference-group" aria-label="Phone waiting to be added">
        <Row title={`${status.pairing.pending.name} (${platformName(status.pairing.pending.platform)}) wants to pair`} description={<>Check code <strong>{groupCheckCode(status.pairing.pending.checkCode)}</strong>. Add it only if your phone shows the same code; if it doesn’t, or you didn’t just scan the code, reject it. Key {status.pairing.pending.fingerprint}.</>}>
          <button type="button" className="settings-button" disabled={busy} onClick={() => void run(() => invoke('mobile.pair.confirm', {checkCode: status.pairing!.pending!.checkCode}))}>Add phone</button>
          <button type="button" className="settings-button danger" disabled={busy} onClick={() => void run(() => invoke('mobile.pair.reject', {}))}>Reject</button>
        </Row>
      </div> : status.pairing && link ? <div className="phone-code" aria-label="Pairing code">
        <PairingQr text={link.link}/>
        <p className="project-edit-hint">Expires at {new Date(link.expiresAt).toLocaleTimeString(undefined, {timeStyle: 'short'})}. Scan in the mobile app and compare the six digits.</p>
        <button type="button" className="settings-button secondary" onClick={()=>void Promise.resolve().then(()=>navigator.clipboard.writeText(link.link)).then(()=>setCopied(true),notifyError)}>{copied?'Copied':'Copy pairing link'}</button>
        <details><summary>Show one-time link</summary><code>{link.link}</code></details>
      </div> : null}
      {status.devices.length === 0 ? <p className="project-edit-hint">No phones paired yet.</p> : <table className="phone-devices" aria-label="Paired phones">
        <thead><tr><th>Phone</th><th>Access</th><th>Connection</th><th/></tr></thead>
        <tbody>{status.devices.map(phone => <tr key={phone.id} data-phone-id={phone.id}>
          <td><div className="paired-identity"><Smartphone size={18}/><div><strong>{phone.name}</strong><span data-active={phone.connected}>{platformName(phone.platform)} · {phone.connected?'Connected':'Offline'}</span></div></div></td>
          <td><div className="paired-access"><button type="button" role="switch" className="preference-switch" aria-label={`Let ${phone.name} act`} aria-checked={phone.access === 'act'} disabled={busy} onClick={() => void setAccess(phone)}><span/></button> {phone.access === 'act' ? 'Can act' : 'Read only'}</div></td>
          <td><details><summary>Device details</summary>Last seen {when(phone.lastSeenAt)}<br/>Paired {when(phone.pairedAt)} · Key <code>{phone.fingerprint}</code></details></td>
          <td>{confirming === phone.id
            ? <><button type="button" className="settings-button danger" disabled={busy} onClick={() => void revoke(phone)}>Revoke now</button> <button type="button" className="settings-button secondary" onClick={() => setConfirming(null)}>Keep</button></>
            : <button type="button" className="settings-button secondary" aria-label={`Revoke ${phone.name}`} onClick={() => setConfirming(phone.id)}>Revoke</button>}</td>
        </tr>)}</tbody>
      </table>}
      <div className="preference-group phone-reset">
        <Row title="Reset phone access" description={resetting ? `This makes new keys for ${noun.lower} and unpairs every phone; each must pair again. Use it if ${noun.secretStoreShort} was reset or you think a key leaked.` : 'New keys and relay route; every phone is unpaired.'}>
          {resetting
            ? <><button type="button" className="settings-button danger" disabled={busy} onClick={() => void reset()}>Reset now</button><button type="button" className="settings-button secondary" onClick={() => setResetting(false)}>Keep</button></>
            : <button type="button" className="settings-button secondary" disabled={busy} onClick={() => setResetting(true)}>Reset phone access</button>}
        </Row>
      </div>
    </>}
  </section>;
}
