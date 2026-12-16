import React from 'react';
import {AGENT_AVATARS,agentAvatarKey} from '../../shared/agent-avatars';
import './agent-portrait.css';

export function AgentPortrait({name,avatar,size=28}:{name:string;avatar?:string;size?:number}){
  const key=agentAvatarKey(name,avatar);
  return <img alt="" aria-hidden="true" className="agent-portrait" draggable={false} src={'./avatars/'+key+'.png'} width={size} height={size}/>;
}
export function AvatarPicker({name,value,onChange,disabled=false}:{name:string;value?:string;onChange:(id:string)=>void;disabled?:boolean}){
  const current=agentAvatarKey(name,value);
  return <div role="group" aria-label="Choose an avatar" className="agent-avatar-grid">
    {AGENT_AVATARS.map(({id,label})=><button key={id} type="button" title={label} aria-label={label} aria-pressed={id===current} disabled={disabled} onClick={()=>onChange(id)}>
      <AgentPortrait name={name} avatar={id} size={48}/>
    </button>)}
  </div>;
}
