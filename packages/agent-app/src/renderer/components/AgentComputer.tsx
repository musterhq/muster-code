import React,{useEffect,useState} from 'react';
import {Monitor,RefreshCw,TerminalSquare} from 'lucide-react';
import type {Chat} from '../../shared/protocol';
import type {ScopedComputerStatus} from '../../shared/scoped-computer-protocol';
import type {ChatEnvironmentStatus} from '../../shared/domains/sandbox-protocol';
import {invoke} from '../bridge';
import {openComputerTab} from '../store';
import './AgentComputer.css';

export function AgentComputer({chat,onOpen}:{chat:Chat;onOpen:()=>void}){
  const scope={kind:'chat' as const,id:chat.id};
  const [status,setStatus]=useState<ScopedComputerStatus>();
  const [environment,setEnvironment]=useState<ChatEnvironmentStatus>();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[revision,refresh]=useState(0);
  useEffect(()=>{
    if(busy)return;
    let live=true;
    Promise.all([invoke('computer.inspect',{scope:{kind:'chat',id:chat.id}}),invoke('sandbox.chatEnvironment.get',{chatId:chat.id})])
      .then(([computer,env])=>{if(live){setStatus(computer);setEnvironment(env);}})
      .catch(cause=>{if(live)setError(cause instanceof Error?cause.message:'Computer unavailable.');});
    return()=>{live=false;};
  },[chat.id,busy,revision]);
  const start=async()=>{
    if(busy||!chat.assistant||chat.projectId)return;
    setBusy(true);setError('');
    try{
      const computer=await invoke('computer.start',{scope});
      setStatus(computer);
      if(computer.state!=='running'||computer.durability!=='durable')throw Error(computer.reason||'The private workspace is unavailable.');
      const env=await invoke('sandbox.chatEnvironment.set',{chatId:chat.id,env:'sandbox',mode:'copy'});
      setEnvironment(env);
      if(!env.ready)throw Error(env.reason||'This agent cannot use its computer yet.');
    }catch(cause){setError(cause instanceof Error?cause.message:'The computer could not start.');}
    finally{setBusy(false);}
  };
  const attached=environment?.env==='sandbox';
  const ready=attached&&environment.ready&&status?.state==='running';
  const label=ready?'Running privately':attached?'Private computer paused':environment?'Using this computer':'Checking…';
  return <section className="agent-computer" aria-label="Agent computer">
    <header><Monitor size={16}/><div><strong>Computer</strong><small>{label}</small></div>
      <button className="agent-computer-icon" disabled={busy} aria-label="Refresh computer status" onClick={()=>{setError('');refresh(n=>n+1);}}><RefreshCw size={15}/></button>
    </header>
    {!ready&&<div className="agent-computer-empty">
      {status?.reason||environment?.reason||'Use a private Linux workspace for commands and files. Host access becomes read-only. Browser sign-ins stay on this device.'}
      <button className="settings-button" disabled={!status||busy||!!chat.projectId||!chat.assistant||chat.status==='running'||chat.status==='stopping'||status.state==='recovery-needed'}
        onClick={()=>void start()}>{busy?'Starting…':attached?'Resume computer':'Use private computer'}</button>
    </div>}
    {!!status&&<div className="agent-computer-actions"><button onClick={()=>{onOpen();openComputerTab(scope,chat.title);}}><TerminalSquare size={15}/>Files and terminal</button></div>}
    {error&&<p role="alert" className="agent-computer-error">{error}</p>}
  </section>;
}
