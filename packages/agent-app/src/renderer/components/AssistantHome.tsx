import {isWebHost} from '../webHost';
import {HostedAssistantLink} from './HostedAssistantLink';
import {Popover} from '@base-ui/react/popover';
import React,{useRef,useState} from 'react';
import {CalendarClock,Pencil,Check,Bot,Globe,Monitor,Plus,Smartphone,ChevronDown,ArrowUpRight} from 'lucide-react';
import type {Chat} from '../../shared/protocol';
import {invoke} from '../bridge';
import {closeNewChat} from '../newChatDraft';
import {openAssistantRoutine,updateChat,selectChat,openComputerTab,openTab,activateTab,getState,notifyError,openAppSettings} from '../store';
import {ModalSheet} from './ModalSheet';
import './assistant-home.css';
import {safeAssistantHealth,type AssistantMonitoringHealth} from '../../shared/assistant-monitoring';

function Avatar({name}:{name:string}){
  return <span className="assistant-avatar" aria-hidden="true">{Array.from(name)[0]?.toLocaleUpperCase()}</span>;
}
export function AssistantHome({people,current}:{people:Chat[];current?:string|null}){
  const [open,setOpen]=useState(false),[name,setName]=useState(''),[busy,setBusy]=useState(false);
  const field=useRef<HTMLInputElement>(null);
  const show=(id:string)=>{closeNewChat();void selectChat(id).catch(notifyError);};
  const create=async()=>{
    if(busy||!name.trim())return;
    setBusy(true);
    try{
      const chat=await invoke('chat.create',{assistantName:name.trim()});
      setName('');setOpen(false);show(chat.id);
    }catch(error){notifyError(error);}finally{setBusy(false);}
  };
  return <>
    <div className="assistant-list">
      {people.map(person=><button type="button" key={person.id} className={'tool-button'+(current===person.id?' is-active':'')} aria-current={current===person.id?'page':undefined} onClick={()=>show(person.id)}>
        <Avatar name={person.title}/><span>{person.title}</span>{person.unread&&<span className="assistant-unread" aria-label="Unread"/>}
      </button>)}
      <button type="button" className="tool-button" onClick={()=>setOpen(true)}>{people.length?<Plus size={15}/>:<Bot size={16}/>}<span>New assistant</span></button>
    </div>
    <ModalSheet open={open} title="Name your assistant" className="composer-access-dialog assistant-dialog" initialFocus={field} onClose={()=>{if(!busy)setOpen(false);}}>
      <form onSubmit={e=>{e.preventDefault();void create();}}>
        <input className="ws-input" ref={field} autoComplete="off" maxLength={48} aria-label="Assistant name" placeholder="Mira" value={name} onChange={e=>setName(e.target.value)}/>
        <p>One continuous conversation across this computer and your paired devices. Local work pauses while this computer sleeps.</p>
        <button disabled={!name.trim()||busy} className="settings-button">{busy?'Creating…':'Create assistant'}</button>
      </form>
    </ModalSheet>
  </>;
}

export function AssistantProfile({chat}:{chat:Chat}){
  const [open,setOpen]=useState(false);
  const [name,setName]=useState<string|null>(null);
  const [job,setJob]=useState<string|null>(null);
  const [saving,setSaving]=useState(false);
  const [monitoring,setMonitoring]=useState<AssistantMonitoringHealth>();
  const [unavailable,setUnavailable]=useState(false);
  React.useEffect(()=>{
    setMonitoring(undefined);
    setUnavailable(false);
    if(!open)return;
    let stopped=false, timer:ReturnType<typeof setTimeout>;
    async function refresh(){
      try{
        const health=await invoke('automations.monitoring',{chatId:chat.id});
        if(!stopped){setMonitoring(health.sources.length?safeAssistantHealth(health):undefined);setUnavailable(false);}
      }catch{if(!stopped){setMonitoring(undefined);setUnavailable(true);}}
      if(!stopped)timer=setTimeout(refresh,10000);
    }
    void refresh();
    return ()=>{stopped=true;clearTimeout(timer);};
  },[open,chat.id]);
  const browser=()=>{
    const profile='assistant-'+chat.id,id='browser:'+profile;
    if(getState().tabs.some(tab=>tab.id===id))activateTab(id);
    else openTab({id,kind:'browser',title:chat.title+'’s browser',browserProfileId:profile,url:'about:blank'});
    setOpen(false);
  };
  return <Popover.Root open={open} onOpenChange={value=>{setOpen(value);setName(null);setJob(null);}}>
    <Popover.Trigger className="assistant-profile-trigger"><Avatar name={chat.title}/><span>{chat.title}</span><ChevronDown size={14}/></Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="center" sideOffset={8} className="resource-add-positioner">
        <Popover.Popup className="assistant-profile" data-native-preview-overlay aria-label="Assistant profile">
          <header>
            <Avatar name={chat.title}/>
            <div>{name===null?<strong>{chat.title}</strong>:<form onSubmit={event=>{
              event.preventDefault();if(!name.trim())return;
              void updateChat(chat.id,{title:name.trim()}).then(()=>setName(null),notifyError);
            }}><input className="ws-input" aria-label="New assistant name" autoFocus maxLength={48} value={name} onChange={e=>setName(e.target.value)}/>
              <button type="submit" className="icon-button" aria-label="Save name" disabled={!name.trim()}><Check size={16}/></button></form>}
              <p>{chat.status==='running'?'Working now':'Last active '+new Date(chat.updatedAt).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</p>
            </div>
            {name===null&&<button className="icon-button" aria-label="Rename assistant" onClick={()=>setName(chat.title)}><Pencil size={15}/></button>}
          </header>
          <section className="assistant-monitoring" aria-label="Monitoring status">
            <div className="assistant-monitoring-title"><span>Connected sources</span><small>{monitoring ? `Checked ${new Date(monitoring.checkedAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}` : unavailable?'Unavailable':'Not configured'}</small></div>
            {monitoring?.sources.length ? monitoring.sources.map(source=><div className="assistant-source" key={`${source.source}:${source.account}`}><span className={`assistant-source-dot is-${source.state}`} aria-hidden="true"/><span>{({x:'X',chrome:'Chrome',whatsapp:'WhatsApp',gmail:'Gmail'})[source.source]} · {source.account}</span><small>{source.state === 'connected' ? (source.queueDepth ? `${source.queueDepth} queued` : 'Connected') : ({error:'Check connection',stale:'Last seen over 5m ago',disconnected:'Disconnected'})[source.state]}</small></div>) : <p className="assistant-monitoring-empty">{unavailable?'Could not check the local listener.':'No activity received from an account watcher yet.'}</p>}
          </section>
          {job===null?<button className="assistant-link" onClick={()=>setJob(chat.assistantInstructions??'')}><Pencil size={16}/>{chat.assistantInstructions?'Edit responsibilities':'Set responsibilities'}</button>:
            <section className="assistant-job"><label>Responsibilities<textarea autoFocus value={job} rows={4} maxLength={4000} placeholder="What should I look after?" onChange={e=>setJob(e.target.value)}/></label>
            <button type="button" className="settings-button secondary" onClick={()=>setJob(null)}>Cancel</button>
            <button type="button" className="settings-button" disabled={saving} onClick={()=>{
              setSaving(true);
              void invoke('chat.update',{id:chat.id,assistantInstructions:job}).then(()=>setJob(null),notifyError).finally(()=>setSaving(false));
            }}>Save</button></section>}
          <button className="assistant-link" onClick={()=>{setOpen(false);openAssistantRoutine(chat.id);}}><CalendarClock size={17}/>Schedule a routine<ArrowUpRight size={15}/></button>
          {isWebHost()?<HostedAssistantLink origin={window.location.origin}/>:<>
          <button className="assistant-link" onClick={browser}><Globe size={17}/>Open browser<ArrowUpRight size={15}/></button>
          <button className="assistant-link" onClick={()=>{setOpen(false);openComputerTab({kind:'chat',id:chat.id},chat.title);}}><Monitor size={17}/>Local sandbox<ArrowUpRight size={15}/></button>
          <button className="assistant-link" onClick={()=>{setOpen(false);openAppSettings(getState().settings['integrations.phoneAccess']?'phone':'general');}}><Smartphone size={17}/>Connected devices<ArrowUpRight size={15}/></button>
          </>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
