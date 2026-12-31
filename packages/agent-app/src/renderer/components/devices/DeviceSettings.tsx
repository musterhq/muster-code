/**
 * Settings › Integrations › Devices (#363): check the tools, turn devices on (which downloads the pinned helper after
 * saying how big it is and where it comes from), and, separately, let agents use devices.
 */
import React, {useEffect, useId, useState} from 'react';
import {startActiveInterval} from '../../windowActivity';
import {CircleCheck, CircleAlert} from 'lucide-react';
import type {DeviceSetup, PlatformCheck} from '../../../shared/device-protocol';
import {device as hostDevice} from '../../../shared/device-noun';
import {invoke} from '../../bridge';
import {closeSettings, getState, notifyError, openTab} from '../../store';
import {DEVICES_TAB_ID, devicesAvailable, setDeviceSetup, useDeviceUi, wireDeviceEvents} from '../../deviceSessions';
import './devices.css';

function Toggle({label, checked, disabled, onChange}: {label: string; checked: boolean; disabled?: boolean; onChange(value: boolean): void}) {
  return <button type="button" role="switch" className="preference-switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}><span/></button>;
}
function Row({title, description, children}: {title: string; description: React.ReactNode; children?: React.ReactNode}) {
  const id = useId();
  return <div className="preference-row" role="group" aria-labelledby={id}><span className="preference-copy"><strong id={id}>{title}</strong><span>{description}</span></span>{children && <span className="preference-control">{children}</span>}</div>;
}
function Check({label, check}: {label: string; check: PlatformCheck}) {
  return <li className={`device-check${check.available ? ' is-ok' : ''}`}>
    {check.available ? <CircleCheck size={14} aria-hidden="true"/> : <CircleAlert size={14} aria-hidden="true"/>}
    <span><strong>{label}</strong> {check.available ? check.detail ?? 'Ready' : check.reason}
      {!check.available && check.fix?.length ? <ol className="device-fix">{check.fix.map(step => <li key={step}>{step}</li>)}</ol> : null}
      {!check.available && check.detail ? <span className="device-check-detail">{check.detail}</span> : null}</span>
  </li>;
}
function AndroidWorkspaceControl() {
  const [phones,setPhones]=useState<Array<{serial:string;name:string}>>([]),[apps,setApps]=useState<string[]>([]),[serial,setSerial]=useState(''),[app,setApp]=useState(''),[active,setActive]=useState<{active:boolean;chatId?:string;app?:string}>({active:false}),[busy,setBusy]=useState(false);
  const chat=getState().snapshot?.chats.find(item=>item.id===getState().activeChatId);
  useEffect(()=>{let live=true;void invoke('devices.androidWorkspace',{action:'list'}).then(result=>{if(live)setPhones(result.phones??[]);},notifyError);return()=>{live=false;};},[]);
  useEffect(()=>{if(!serial){setApps([]);return;}let live=true;void invoke('devices.androidWorkspace',{action:'list',serial}).then(result=>{if(live)setApps(result.apps??[]);},notifyError);return()=>{live=false;};},[serial]);
  useEffect(()=>{let live=true;const poll=()=>void invoke('devices.androidWorkspace',{action:'status'}).then(result=>{if(live)setActive(result);},()=>undefined);poll();const stop=startActiveInterval(poll,2000);return()=>{live=false;stop();};},[]);
  const run=async(action:'start'|'stop')=>{setBusy(true);try{const result=await invoke('devices.androidWorkspace',{action,serial:serial||undefined,app:app||undefined,chatId:chat?.id});setActive(result);}catch(cause){notifyError(cause);}finally{setBusy(false);}};
  return <div className="android-workspace-control" role="group" aria-label="Android workspace">
    <div className="android-workspace-heading"><div><strong>Android workspace</strong><span>Share the selected phone with the active chat.</span></div><span className={`device-status ${active.active?'is-live':''}`}>{active.active?'Running':'Stopped'}</span></div>
    <p className="android-workspace-warning">The agent can see and change app data on this phone. Choose a phone and app before starting.</p>
    <label className="android-workspace-field">Phone<select aria-label="Android phone" value={serial} onChange={event=>{setSerial(event.target.value);setApp('');}}><option value="">Choose a phone</option>{phones.map(phone=><option key={phone.serial} value={phone.serial}>{phone.name}</option>)}</select></label>
    <label className="android-workspace-field">App<select aria-label="Android app" value={app} onChange={event=>setApp(event.target.value)} disabled={!serial}><option value="">Choose an app</option>{apps.map(item=><option key={item} value={item}>{item}</option>)}</select></label>
    <div className="android-workspace-chat">Active chat <strong>{chat?.title??'No chat selected'}</strong></div>
    <div className="android-workspace-actions"><button type="button" className="pip-action is-primary" disabled={busy||active.active||!serial||!app||!chat} onClick={()=>void run('start')}>Start</button><button type="button" className="pip-action" disabled={busy||!active.active} onClick={()=>void run('stop')}>Stop</button></div>
  </div>;
}

export function DeviceSettings(): React.ReactElement {
  useEffect(() => wireDeviceEvents(), []);
  const {setup} = useDeviceUi();
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (devicesAvailable()) void invoke('devices.setup', undefined).then(setDeviceSetup, notifyError); }, []);
  if (!devicesAvailable()) return <><h3 className="preference-group-title">Devices</h3><p className="project-edit-hint ws-settings-hint">iOS Simulators and Android Emulators are available in the Muster desktop app.</p></>;
  const run = async (work: () => Promise<DeviceSetup>) => { setBusy(true); try { setDeviceSetup(await work()); } catch (cause) { notifyError(cause); } finally { setBusy(false); } };
  const enable = (on: boolean) => run(async () => {
    const next = await invoke('devices.configure', {enabled: on});
    return on && next.helper.state !== 'installed' && next.node.available ? invoke('devices.installHelper', undefined) : next;
  });
  const noun = hostDevice();
  const helper = setup?.helper;
  return <>
    <h3 className="preference-group-title">Devices</h3>
    <p className="project-edit-hint ws-settings-hint">See and use iOS Simulators and Android Emulators beside your chats: a live screen with touch, keyboard and hardware buttons. Off until you turn it on.</p>
    {!setup ? <p className="project-edit-hint" role="status" aria-busy="true">Checking Xcode and the Android SDK…</p> : <>
      <ul className="device-checks" aria-label="Device tools on this computer">
        {setup.host === 'darwin' ? <Check label="iOS Simulators" check={setup.ios}/> : <li className="device-check"><CircleAlert size={14} aria-hidden="true"/><span><strong>iOS Simulators</strong> need a Mac with Xcode, so they are not shown on {noun.lower}.</span></li>}
        <Check label="Android Emulators" check={setup.android}/>
        <Check label="Node.js" check={setup.node}/>
      </ul>
      <div className="preference-group">
      <Row title="Use devices in Muster" description={<>Downloads the Expo Device Hub helper {helper?.version} (about {helper?.downloadMB} MB, from the npm registry) to {noun.lower} the first time. It runs only while a device is open, reachable from {noun.lower} only.</>}>
        <Toggle label="Use devices in Muster" checked={setup.enabled} disabled={busy || (!setup.enabled && !setup.node.available)} onChange={on => void enable(on)}/>
      </Row>
      {setup.enabled && helper && helper.state !== 'installed' && <div className={`device-helper-state is-${helper.state}`} role={helper.state === 'failed' ? 'alert' : 'status'}>
        {helper.state === 'installing' ? <><span className="device-spinner" aria-hidden="true"/>{helper.progress ?? 'Downloading the device helper…'}</>
          : helper.state === 'failed' ? <><span>The helper could not be installed. {helper.error}</span><button type="button" className="pip-action" disabled={busy} onClick={() => void run(() => invoke('devices.installHelper', undefined))}>Try again</button></>
          : <><span>The helper is not installed yet.</span><button type="button" className="pip-action is-primary" disabled={busy || !setup.node.available} onClick={() => void run(() => invoke('devices.installHelper', undefined))}>Download helper</button></>}
      </div>}
      <Row title="Let agents use devices" description="Agents in Agent mode can list devices, open one (you watch it live), take screenshots, tap and type. Read-only chats can only look. Project tool rules and approvals apply, and Take control pauses an agent at any time.">
        <Toggle label="Let agents use devices" checked={setup.agentControl} disabled={busy || !setup.enabled} onChange={on => void run(() => invoke('devices.configure', {agentControl: on}))}/>
      </Row>
      {setup.enabled&&setup.agentControl?<AndroidWorkspaceControl/>:null}
      </div>
      <div className="preference-group"><Row title="Realistic device models in 3D" description={<>Downloads device models from apple.com the first time a 3D view needs one, checks each file and converts it on {noun.lower}; Muster never ships them. Off, or offline: Muster's own device shapes.{setup.appleModels && setup.models.some(model => model.state === 'failed') ? <span className="device-check-detail">{setup.models.find(model => model.state === 'failed')?.error}</span> : null}</>}>
        <Toggle label="Realistic device models in 3D" checked={setup.appleModels} disabled={busy || !setup.enabled} onChange={on => void run(() => invoke('devices.configure', {appleModels: on}))}/>
      </Row></div>
      {setup.enabled && helper?.state === 'installed' && <p className="project-edit-hint"><button type="button" className="pip-action" onClick={() => { closeSettings(); openTab({id: DEVICES_TAB_ID, kind: 'device', title: 'Devices'}); }}>Open Devices</button></p>}
    </>}
  </>;
}
