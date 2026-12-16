import React,{useEffect,useMemo,useState} from 'react';
import {ArrowUpRight,ChevronDown,X} from 'lucide-react';
import type {TimelineItem} from '../../shared/protocol';
import {selectChat} from '../store';
import {AgentPortrait} from './AgentPortrait';
import './group-thread.css';

type Stage='review'|'delegate'|'answer'|'blocked'|'summary'|'working';
const excerpt=(text:string)=>text.replace(/\s+/g,' ').trim().slice(0,220);
const stageLabel=(stage:Stage)=>({review:'Review',delegate:'Handed off',answer:'Reported back',blocked:'Needs help',summary:'Review complete',working:'Working'}[stage]);
export function GroupThread({items,requestId,onAgent}:{items:readonly TimelineItem[];requestId:string;onAgent?:(memberId:string)=>void}){
  const [open,setOpen]=useState(false);
  const rows=useMemo(()=>items.filter(item=>item.data?.groupRequestId===requestId),[items,requestId]);
  useEffect(()=>{if(!open)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setOpen(false);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[open]);
  if(rows.length<2)return null;
  const user=rows.find(item=>item.kind==='user'), replies=rows.filter(item=>item.kind==='assistant');
  const faces=[...new Map(replies.map(item=>[item.data?.agentMemberId??item.data?.agentName,item])).values()];
  return <section className="group-thread"><button type="button" className="group-thread-trigger" aria-expanded={open} onClick={()=>setOpen(value=>!value)}><span className="group-thread-faces">{faces.slice(0,3).map(item=><AgentPortrait key={item.id} name={String(item.data?.agentName??'Agent')} avatar={typeof item.data?.agentAvatar==='string'?item.data.agentAvatar:undefined} size={22}/>)}{faces.length>3&&<b>+{faces.length-3}</b>}</span><strong>{replies.length} {replies.length===1?'reply':'replies'}</strong><ChevronDown size={14}/></button>{open&&<div className="group-thread-panel" role="region" aria-label="Grouped agent replies"><header><div><strong>{user?excerpt(user.text):'Delegated work'}</strong><small>{rows.length} linked updates</small></div><button type="button" aria-label="Close grouped replies" onClick={()=>setOpen(false)}><X size={15}/></button></header>{rows.filter(item=>item.kind!=='user').map(item=>{const stage=(item.data?.groupStage as Stage|undefined)??(item.kind==='user'?'delegate':item.kind==='notice'?'working':'answer');const source=typeof item.data?.sourceChatId==='string'?item.data.sourceChatId:undefined;const name=String(item.data?.agentName??(item.kind==='user'?'You':item.kind==='notice'?'Project':'Agent'));const parent=typeof item.data?.parentAgentName==='string'?item.data.parentAgentName:'';const memberId=typeof item.data?.agentMemberId==='string'?item.data.agentMemberId:'';return <article key={item.id} className={`group-thread-row is-${stage}`}><AgentPortrait name={name} avatar={typeof item.data?.agentAvatar==='string'?item.data.agentAvatar:undefined} size={26}/><div><div className="group-thread-meta"><button type="button" className="group-thread-agent" onClick={()=>memberId&&onAgent?.(memberId)} disabled={!memberId||!onAgent}>{name}</button>{parent&&<><ArrowUpRight size={12}/><span className="group-thread-parent">{parent}</span></>}<span>{stageLabel(stage)}</span></div><p>{excerpt(item.text)}</p>{typeof item.data?.groupProblem==='string'&&<p className="group-blocker">{item.data.groupProblem}</p>}{source&&<button type="button" className="group-thread-open" onClick={()=>void selectChat(source)}><ArrowUpRight size={12}/>Open source run</button>}</div></article>;})}</div>}</section>;
}
