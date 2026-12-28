import type {WorkspaceTask} from '../../shared/domains/paperclip-protocol';
import {requestWork} from '../requestWork';
import {RequestWork} from './RequestWork';
import React,{useEffect,useMemo,useState} from 'react';
import {ArrowUpRight,ChevronDown,CornerDownRight,X} from 'lucide-react';
import type {TimelineItem} from '../../shared/protocol';
import {selectChat} from '../store';
import {AgentPortrait} from './AgentPortrait';
import './group-thread.css';

type Stage='review'|'delegate'|'answer'|'blocked'|'summary'|'working';
const STAGES:readonly Stage[]=['review','delegate','answer','blocked','summary','working'];
export const GROUP_THREAD_WINDOW=40;
const excerpt=(text:string)=>text.replace(/\s+/g,' ').trim().slice(0,220);
const text=(value:unknown)=>typeof value==='string'&&value?value:undefined;
const stageLabel=(stage:Stage)=>({review:'In review',delegate:'Delegated',answer:'Returned',blocked:'Blocked',summary:'Lead conclusion',working:'Working'}[stage]);
const stageOf=(item:TimelineItem):Stage=>{const raw=item.data?.groupStage;return STAGES.includes(raw as Stage)?raw as Stage:item.kind==='notice'?'working':'answer';};

/** Depth comes only from real taskId → parentTaskId links present in this request; unknown parents stay at the top level. */
export function threadDepths(rows:readonly TimelineItem[]){
  const parents=new Map<string,string>();
  for(const row of rows){const task=text(row.data?.taskId),parent=text(row.data?.parentTaskId);if(task&&parent&&parent!==task)parents.set(task,parent);}
  const known=new Set(rows.map(row=>text(row.data?.taskId)).filter(Boolean));
  const depth=(task:string|undefined)=>{let level=0;const seen=new Set<string>();let at=task;while(at&&!seen.has(at)){seen.add(at);const parent=parents.get(at);if(!parent||!known.has(parent))break;level++;at=parent;}return Math.min(level,4);};
  return depth;
}

export function GroupThread({items,requestId,onAgent,onTask,tickets}:{tickets?:ReadonlyMap<string,WorkspaceTask>;items:readonly TimelineItem[];requestId:string;onAgent?:(memberId:string)=>void;onTask?:(taskId:string)=>void}){
  const [open,setOpen]=useState(false);
  const [limit,setLimit]=useState(GROUP_THREAD_WINDOW);
  const rows=useMemo(()=>items.filter(item=>item.data?.groupRequestId===requestId),[items,requestId]);
  useEffect(()=>{if(!open)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!event.defaultPrevented&&!document.querySelector('[aria-modal=true]'))setOpen(false);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[open]);
  useEffect(()=>{if(!open)setLimit(GROUP_THREAD_WINDOW);},[open]);
  const updates=useMemo(()=>rows.filter(item=>item.kind!=='user'),[rows]);
  const latest=useMemo(()=>{const map=new Map<string,Stage>();for(const row of updates){const task=text(row.data?.taskId);if(task)map.set(task,stageOf(row));}return map;},[updates]);
  const work=useMemo(()=>requestWork(rows,tickets),[rows,tickets]);
  const [history,setHistory]=useState(false);
  if(rows.length<2&&!work.length)return null;
  const user=rows.find(item=>item.kind==='user'), replies=rows.filter(item=>item.kind==='assistant');
  const faceMap=new Map<unknown,TimelineItem>();
  for(const item of updates){
    const key=item.data?.agentMemberId??item.data?.agentName;
    if(key&&text(item.data?.agentName)&&(!faceMap.has(key)||item.data?.agentAvatar))faceMap.set(key,item);
  }
  const faces=[...faceMap.values()];
  const counts={working:0,blocked:0,review:0};
  for(const stage of latest.values())if(stage in counts)counts[stage as keyof typeof counts]++;
  const conclusion=[...updates].reverse().find(item=>stageOf(item)==='summary');
  const count=(phase:string)=>work.filter(w=>w.phase===phase).length;
  const blocked=work.length?count('blocked'):counts.blocked;
  const working=work.length?count('working'):counts.working;
  const review=work.length?count('review'):counts.review;
  const queued=count('queued'),held=count('held');
  const problem=blocked>0||!!conclusion?.data?.groupProblem;
  const complete=!!conclusion&&!problem&&!working&&!review&&!queued&&!held&&!count('cancelled');
  const status=[blocked&&`${blocked} blocked`,!blocked&&problem&&'Needs attention',working&&`${working} working`,
    queued&&`${queued} queued`,review&&`${review} in review`,held&&`${held} on hold`,count('cancelled')&&`${count('cancelled')} cancelled`,complete&&'concluded'].filter(Boolean).join(' · ');
  const log=!work.length||history;
  const depth=threadDepths(rows);
  const hidden=Math.max(0,updates.length-limit);
  const visible=updates.slice(hidden);
  const agent=(name:string,memberId?:string)=><button type="button" className="group-thread-agent" title={memberId&&onAgent?`Open ${name} profile`:name} onClick={()=>memberId&&onAgent?.(memberId)} disabled={!memberId||!onAgent}>{name}</button>;
  return <section className="group-thread"><button type="button" className="group-thread-trigger" aria-expanded={open} onClick={()=>{setOpen(value=>!value);setHistory(false);}}><span className="group-thread-faces">{faces.slice(0,3).map(item=><AgentPortrait key={item.id} name={String(item.data?.agentName)} avatar={text(item.data?.agentAvatar)} size={22}/>)}{faces.length>3&&<b>+{faces.length-3}</b>}</span><strong>{!replies.length&&work.length?'Team activity':<>{replies.length} {replies.length===1?'reply':'replies'}</>}</strong>{status&&<span className={`group-thread-status${counts.blocked?' is-blocked':''}`}>{status}</span>}<ChevronDown size={14}/></button>{open&&<div className="group-thread-panel" role="region" aria-label="Grouped agent replies"><header><div><strong>{user?excerpt(user.text):'Delegated work'}</strong><small>{rows.length} linked updates</small></div><button type="button" aria-label="Close grouped replies" onClick={()=>setOpen(false)}><X size={15}/></button></header>
    {work.length>0&&<RequestWork work={work} onTask={onTask} onAgent={onAgent}/>}
    {work.length>0&&updates.length>0&&<button className="group-thread-log" type="button" aria-expanded={history} onClick={()=>setHistory(!history)}>
      {history?'Hide handoffs':'Show handoffs'} · {updates.length}<ChevronDown size={14} aria-hidden/>
    </button>}
    {log&&hidden>0&&<button type="button" className="group-thread-more" onClick={()=>setLimit(value=>value+GROUP_THREAD_WINDOW)}>Show {Math.min(hidden,GROUP_THREAD_WINDOW)} earlier of {hidden}</button>}
    {log&&<ol className="group-thread-list">{visible.map(item=>{
      const stage=stageOf(item);const source=text(item.data?.sourceChatId);const task=text(item.data?.taskId);
      const name=text(item.data?.agentName)??(item.kind==='notice'?'Project':'Agent');const parent=text(item.data?.parentAgentName);const memberId=text(item.data?.agentMemberId);
      const level=depth(task);const current=task?latest.get(task):undefined;
      return <li key={item.id} className={`group-thread-row is-${stage}`} style={level?{'--group-depth':level} as React.CSSProperties:undefined} data-depth={level||undefined}>
        {level>0&&<CornerDownRight size={12} className="group-thread-branch" aria-hidden/>}
        <AgentPortrait name={name} avatar={text(item.data?.agentAvatar)} size={26}/>
        <div><div className="group-thread-meta">{parent&&<><span className="group-thread-parent" title={parent}>{parent}</span><ArrowUpRight size={12} className="group-thread-handoff" aria-label="handed off to"/></>}{agent(name,memberId)}
          {task&&onTask?<button type="button" className={`group-thread-stage is-${stage}`} aria-label={`${stageLabel(stage)}: open task`} title={current&&current!==stage?`Now ${stageLabel(current).toLowerCase()}`:undefined} onClick={()=>onTask(task)}>{stageLabel(stage)}</button>:<span className={`group-thread-stage is-${stage}`}>{stageLabel(stage)}</span>}</div>
          <p>{excerpt(item.text)}</p>{text(item.data?.groupProblem)&&<p className="group-blocker">{String(item.data!.groupProblem)}</p>}
          {source&&<button type="button" className="group-thread-open" onClick={()=>void selectChat(source)}><ArrowUpRight size={12}/>{stage==='review'?'Open review run':'Open source run'}</button>}</div></li>;
    })}</ol>}
    {conclusion&&log&&<footer className={'group-thread-conclusion'+(problem?' has-blocker':'')}><strong>{problem?'Lead conclusion · Needs attention':'Lead conclusion'}</strong>{agent(text(conclusion.data?.agentName)??'Lead',text(conclusion.data?.agentMemberId))}</footer>}
  </div>}</section>;
}
