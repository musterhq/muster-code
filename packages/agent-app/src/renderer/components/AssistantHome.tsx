import React,{useRef,useState} from 'react';
import {Bot,Globe,Monitor,Plus,Smartphone,ChevronDown,ArrowUpRight} from 'lucide-react';
import type {Chat} from '../../shared/protocol';
import {invoke} from '../bridge';
import {closeNewChat} from '../newChatDraft';
import {selectChat,openComputerTab,openTab,activateTab,getState,notifyError,openAppSettings} from '../store';
import {ModalSheet} from './ModalSheet';
import './assistant-home.css';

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
  const browser=()=>{
    const profile='assistant-'+chat.id,id='browser:'+profile;
    if(getState().tabs.some(tab=>tab.id===id))activateTab(id);
    else openTab({id,kind:'browser',title:chat.title+'’s browser',browserProfileId:profile,url:'about:blank'});
    setOpen(false);
  };
  return <>
    <button className="assistant-profile-trigger" type="button" aria-expanded={open} onClick={()=>setOpen(true)}><Avatar name={chat.title}/>{chat.title}<ChevronDown size={14}/></button>
    <ModalSheet open={open} title={chat.title} className="composer-access-dialog assistant-dialog" onClose={()=>setOpen(false)}>
      <p>{chat.status==='running'?'Working now':'Last activity '+new Date(chat.updatedAt).toLocaleString()}</p>
      <button className="assistant-link" onClick={browser}><Globe size={17}/>Open browser<ArrowUpRight size={15}/></button>
      <button className="assistant-link" onClick={()=>{setOpen(false);openComputerTab({kind:'chat',id:chat.id},chat.title);}}><Monitor size={17}/>Local sandbox<ArrowUpRight size={15}/></button>
      <button className="assistant-link" onClick={()=>{setOpen(false);openAppSettings(getState().settings['integrations.phoneAccess']?'phone':'general');}}><Smartphone size={17}/>Connected devices<ArrowUpRight size={15}/></button>
    </ModalSheet>
  </>;
}
