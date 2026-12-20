import {AgentPortrait,AvatarPicker} from './AgentPortrait';
import {agentAvatarKey} from '../../shared/agent-avatars';
import {AgentComputer} from './AgentComputer';
import {browserScopeProfile,agentBrowserOwner} from '../../shared/browser-protocol';
import {isWebHost} from '../webHost';
import {HostedAssistantLink} from './HostedAssistantLink';
import {AssistantReadiness} from './AssistantReadiness';
import {Popover} from '@base-ui/react/popover';
import React,{useRef,useState} from 'react';
import {CalendarClock,Pencil,Check,Bot,Globe,Plus,Smartphone,ChevronDown,ArrowUpRight} from 'lucide-react';
import type {Chat} from '../../shared/protocol';
import {invoke} from '../bridge';
import {closeNewChat} from '../newChatDraft';
import {openAssistantRoutine,updateChat,selectChat,openTab,activateTab,getState,notifyError,openAppSettings} from '../store';
import {ModalSheet} from './ModalSheet';
import './assistant-home.css';
import {assistantSourceRows,safeAssistantHealth,type AssistantMonitoringHealth} from '../../shared/assistant-monitoring';

export function AssistantHome({people,current}:{people:Chat[];current?:string|null}){
  const [open,setOpen]=useState(false),[name,setName]=useState(''),[busy,setBusy]=useState(false);
  const [avatar,setAvatar]=useState<string>();
  const field=useRef<HTMLInputElement>(null);
  const show=(id:string)=>{closeNewChat();void selectChat(id).catch(notifyError);};
  const create=async()=>{
    if(busy||!name.trim())return;
    setBusy(true);
    try{
      const chat=await invoke('chat.create',{assistantName:name.trim(),assistantAvatar:agentAvatarKey(name,avatar)});
      setName('');setAvatar(undefined);setOpen(false);show(chat.id);
    }catch(error){notifyError(error);}finally{setBusy(false);}
  };
  return <>
    <div className="assistant-list">
      {people.map(person=><button type="button" key={person.id} className={'tool-button'+(current===person.id?' is-active':'')} aria-current={current===person.id?'page':undefined} onClick={()=>show(person.id)}>
        <AgentPortrait name={person.title} avatar={person.assistantAvatar} size={23}/><span>{person.title}</span>{person.unread&&<span className="assistant-unread" aria-label="Unread"/>}
      </button>)}
      <button type="button" className="tool-button" onClick={()=>setOpen(true)}>{people.length?<Plus size={15}/>:<Bot size={16}/>}<span>New agent</span></button>
    </div>
    <ModalSheet open={open} title="Name your agent" className="team-dialog assistant-dialog" initialFocus={field} onClose={()=>{if(!busy)setOpen(false);}}>
      <form onSubmit={e=>{e.preventDefault();void create();}}>
        <input className="ws-input" ref={field} autoComplete="off" maxLength={48} aria-label="Assistant name" placeholder="Mira" value={name} onChange={e=>setName(e.target.value)}/>
        <AvatarPicker name={name} value={avatar} onChange={setAvatar} disabled={busy}/>
        <p>One continuous conversation across this computer and your paired devices. Local work pauses while this computer sleeps.</p>
        <button disabled={!name.trim()||busy} className="settings-button">{busy?'Creating…':'Create agent'}</button>
      </form>
    </ModalSheet>
  </>;
}

export function AssistantProfile({chat}:{chat:Chat}){
  const [open,setOpen]=useState(false);
  const [name,setName]=useState<string|null>(null);
  const [job,setJob]=useState<string|null>(null);
  const [choosing,choose]=useState(false);
  const [saving,setSaving]=useState(false);
  const [monitoring,setMonitoring]=useState<AssistantMonitoringHealth>();
  const [unavailable,setUnavailable]=useState(false);
  React.useEffect(()=>{
    setMonitoring(undefined);
    setUnavailable(false);
    if(!open)return;
    let stopped=false;
    // Read once on open, then again only when the runtime reports a change. An idle profile does no work.
    async function refresh(){
      try{
        const health=await invoke('automations.monitoring',{chatId:chat.id});
        if(!stopped){setMonitoring(health.sources.length?safeAssistantHealth(health):undefined);setUnavailable(false);}
      }catch{if(!stopped){setMonitoring(undefined);setUnavailable(true);}}
    }
    void refresh();
    const off=window.muster?.subscribe(event=>{if(event.type==='automationsChanged')void refresh();});
    return ()=>{stopped=true;off?.();};
  },[open,chat.id]);
  const browser=()=>{
    const profile=browserScopeProfile(chat),id=agentBrowserOwner(chat.id);
    if(getState().tabs.some(tab=>tab.id===id))activateTab(id);
    else openTab({id,kind:'browser',chatId:chat.id,title:chat.title+'’s browser',browserProfileId:profile,url:'about:blank'});
    setOpen(false);
  };
  return <Popover.Root open={open} onOpenChange={value=>{setOpen(value);choose(false);setName(null);setJob(null);}}>
    <Popover.Trigger className="assistant-profile-trigger"><AgentPortrait name={chat.title} avatar={chat.assistantAvatar} size={25}/><span>{chat.title}</span><ChevronDown size={14}/></Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="center" sideOffset={8} className="resource-add-positioner">
        <Popover.Popup className="assistant-profile" data-native-preview-overlay aria-label="Assistant profile">
          <header>
            <button className="agent-portrait-edit" aria-label="Change avatar" aria-expanded={choosing} onClick={()=>choose(!choosing)}>
              <AgentPortrait name={chat.title} avatar={chat.assistantAvatar} size={54}/><Pencil size={17}/>
            </button>
            <div>{name===null?<strong>{chat.title}</strong>:<form onSubmit={event=>{
              event.preventDefault();if(!name.trim())return;
              void updateChat(chat.id,{title:name.trim()}).then(()=>setName(null),notifyError);
            }}><input className="ws-input" aria-label="New agent name" autoFocus maxLength={48} value={name} onChange={e=>setName(e.target.value)}/>
              <button type="submit" className="icon-button" aria-label="Save name" disabled={!name.trim()}><Check size={16}/></button></form>}
              <p>{chat.status==='running'?'Working now':'Last active '+new Date(chat.updatedAt).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</p>
            </div>
            {name===null&&<button className="icon-button" aria-label="Rename agent" onClick={()=>setName(chat.title)}><Pencil size={15}/></button>}
          </header>
          {choosing&&<AvatarPicker name={chat.title} value={chat.assistantAvatar} disabled={saving} onChange={avatar=>{
            setSaving(true);
            void invoke('chat.update',{id:chat.id,assistantAvatar:avatar}).then(()=>choose(false),notifyError).finally(()=>setSaving(false));
          }}/>}
          {open&&<AssistantReadiness key={chat.id} chat={chat}/>}
          {open&&!isWebHost()&&<AgentComputer key={chat.id} chat={chat} onOpen={()=>setOpen(false)}/>}
          <details className="assistant-monitoring">
            <summary className="assistant-monitoring-title">
              <Globe size={16}/>Connections
              <small>{unavailable?'Unavailable':monitoring?.sources.length?monitoring.sources.filter(r=>r.state==='connected').length+' connected':'View apps'}</small>
              <ChevronDown size={14}/>
            </summary>
            {unavailable?<p className="assistant-monitoring-empty">Connection status unavailable. It refreshes when something changes.</p>:assistantSourceRows(monitoring).map(source=>
              <details className="agent-account" key={source.source+':'+source.account}>
                <summary className="assistant-source">
                  <span className={'assistant-source-dot is-'+source.state} aria-hidden="true"/>
                  <span>{source.label}{source.account?' · '+source.account:''}</span>
                  <small>{source.state==='connected'?(source.queueDepth?source.queueDepth+' queued':'Connected'):source.state==='stale'?'Stale':source.state==='error'?'Check connection':source.account?'Disconnected':'How to connect'}</small>
                </summary>
                <p>{source.detail}</p>
                {source.lastSuccessAt&&<p>Last checked {new Date(source.lastSuccessAt).toLocaleString()}</p>}
              </details>)}
          </details>
          {job===null?<button className="assistant-link" onClick={()=>setJob(chat.assistantInstructions??'')}><Pencil size={16}/>{chat.assistantInstructions?'Edit responsibilities':'Set responsibilities'}</button>:
            <section className="assistant-job"><label>Responsibilities<textarea autoFocus value={job} rows={4} maxLength={4000} placeholder="What should I look after?" onChange={e=>setJob(e.target.value)}/></label>
            <button type="button" className="settings-button secondary" onClick={()=>setJob(null)}>Cancel</button>
            <button type="button" className="settings-button" disabled={saving} onClick={()=>{
              setSaving(true);
              void invoke('chat.update',{id:chat.id,assistantInstructions:job}).then(()=>setJob(null),notifyError).finally(()=>setSaving(false));
            }}>Save</button></section>}
          <button className="assistant-link" onClick={()=>{setOpen(false);openAssistantRoutine(chat.id);}}><CalendarClock size={17}/>Schedule a routine<ArrowUpRight size={15}/></button>
          {isWebHost()?<HostedAssistantLink origin={window.location.origin}/>:<>
          <button className="assistant-link" onClick={browser}><Globe size={17}/>Open private browser<ArrowUpRight size={15}/></button>
          <button className="assistant-link" onClick={()=>{setOpen(false);openAppSettings(getState().settings['integrations.phoneAccess']?'phone':'general');}}><Smartphone size={17}/>Connected devices<ArrowUpRight size={15}/></button>
          </>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
