import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Pause,Play,Plug,ShieldOff,Check} from 'lucide-react';
import type {Chat} from '../../shared/protocol';
import type {AssistantStatus} from '../../shared/assistant-monitoring';
import {assistantStatusText} from '../../shared/assistant-monitoring';
import {invoke} from '../bridge';
import {notifyError} from '../store';
import './assistant-readiness.css';

type Made={url:string|null;secret:string|null};
/** Whether this agent can really receive work, from what is connected, with one next step. It reads once on open and again only when something changes. */
export function AssistantReadiness({chat}:{chat:Chat}){
  const [status,setStatus]=useState<AssistantStatus>(),[failed,setFailed]=useState(false),[busy,setBusy]=useState(false);
  const [made,setMade]=useState<Made>();
  const alive=useRef(true);
  const read=useCallback(()=>invoke('automations.assistant.status',{chatId:chat.id}).then(next=>{if(alive.current){setStatus(next);setFailed(false);}},()=>{if(alive.current)setFailed(true);}),[chat.id]);
  useEffect(()=>{
    alive.current=true;setStatus(undefined);setMade(undefined);setFailed(false);
    void read();
    const off=window.muster?.subscribe(event=>{if(event.type==='automationsChanged')void read();});
    return()=>{alive.current=false;off?.();};
  },[chat.id,read]);
  // One timer at the moment "working" would stop being true. Nothing runs while the answer cannot change.
  const until=status?.canReceive?status.freshUntil:undefined;
  useEffect(()=>{
    if(!until)return;
    const wait=Math.max(1000,Date.parse(until)-Date.now()+1000);
    const timer=setTimeout(()=>void read(),Math.min(wait,2_147_000_000));
    return()=>clearTimeout(timer);
  },[until,read]);
  const act=async(work:()=>Promise<unknown>)=>{
    if(busy)return;setBusy(true);
    try{await work();await read();}catch(error){notifyError(error);}finally{if(alive.current)setBusy(false);}
  };
  if(failed&&!status)return <section className="assistant-ready" aria-label="Readiness"><p role="alert">Readiness unavailable. It refreshes when something changes.</p></section>;
  if(!status)return <section className="assistant-ready" aria-label="Readiness" aria-busy="true"><p>Checking…</p></section>;
  const tone=status.state==='working'?'ok':status.state==='attention'?'warn':'idle';
  return <section className="assistant-ready" aria-label="Readiness">
    <header><span className={'assistant-ready-dot is-'+tone} aria-hidden="true"/><strong>{assistantStatusText(status)}</strong>
      <small>{status.canReceive?'Can receive work':'Cannot receive work'}</small></header>
    <p className="assistant-ready-step" role="status">{status.nextStep}</p>
    {status.sources.length>0&&<ul className="assistant-ready-sources">{status.sources.map(src=><li key={src.source+':'+src.account}>
      <span>{src.label} · {src.account}</span><small>{src.state==='revoked'?'Revoked':src.state==='connected'?(src.queueDepth?src.queueDepth+' queued':'Connected'):src.state==='stale'?'Not reporting':src.state==='error'?'Check connection':'Disconnected'}</small>
      {src.state!=='revoked'&&<button type="button" className="icon-button" aria-label={'Revoke '+src.label+' '+src.account} disabled={busy} onClick={()=>void act(()=>invoke('automations.assistant.connection',{chatId:chat.id,source:src.source,account:src.account,revoked:true}))}><ShieldOff size={14}/></button>}
      {src.state==='revoked'&&<button type="button" className="icon-button" aria-label={'Restore '+src.label+' '+src.account} disabled={busy} onClick={()=>void act(()=>invoke('automations.assistant.connection',{chatId:chat.id,source:src.source,account:src.account,revoked:false}))}><Plug size={14}/></button>}
    </li>)}</ul>}
    <p className="assistant-ready-host">{status.host.note}{status.model?' Model: '+status.model.model+'.':''}</p>
    {made?.secret&&<div className="assistant-ready-made"><p>Give this to the watcher once. It is not shown again.</p>
      <input readOnly aria-label="Connection address" value={made.url??''}/><input readOnly aria-label="Connection secret" value={made.secret}/>
      <button type="button" className="settings-button secondary" onClick={()=>setMade(undefined)}><Check size={14}/>Done</button></div>}
    <div className="assistant-ready-actions">
      {!status.enabled&&<button type="button" className="settings-button" disabled={busy} onClick={()=>void act(async()=>setMade(await invoke('automations.assistant.enable',{chatId:chat.id})))}>Set up inbox</button>}
      {status.enabled&&!status.paused&&<button type="button" className="settings-button secondary" disabled={busy} onClick={()=>void act(()=>invoke('automations.assistant.pause',{chatId:chat.id}))}><Pause size={14}/>Pause</button>}
      {status.paused&&<button type="button" className="settings-button" disabled={busy} onClick={()=>void act(()=>invoke('automations.assistant.resume',{chatId:chat.id}))}><Play size={14}/>Resume</button>}
      {status.enabled&&!made&&<button type="button" className="settings-button secondary" disabled={busy} onClick={()=>void act(async()=>setMade(await invoke('automations.assistant.enable',{chatId:chat.id,rotate:true})))}>New connection secret</button>}
    </div>
  </section>;
}
