import {BriefControl} from './TeamBrief';
import type {TeamBrief} from '../../shared/domains/projects-protocol';
import {invoke} from '../bridge';
import type {WorkspaceTask} from '../../shared/domains/paperclip-protocol';
import {requestWork} from '../requestWork';
import {RequestWork} from './RequestWork';
import React,{useEffect,useMemo,useState} from 'react';
import {PenLine,ArrowUpRight,ChevronDown,CornerDownRight,X} from 'lucide-react';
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

export function GroupThread({items,requestId,onAgent,onTask,tickets,projectId}:{projectId?:string;tickets?:ReadonlyMap<string,WorkspaceTask>;items:readonly TimelineItem[];requestId:string;onAgent?:(memberId:string)=>void;onTask?:(taskId:string)=>void}){
  const [open,setOpen]=useState(false);
  const [startEdit,editOnOpen]=useState(false);
  const [limit,setLimit]=useState(GROUP_THREAD_WINDOW);
  const rows=useMemo(()=>items.filter(item=>item.data?.groupRequestId===requestId),[items,requestId]);
  useEffect(()=>{if(!open)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!event.defaultPrevented&&!document.querySelector('[aria-modal=true]'))setOpen(false);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[open]);
  useEffect(()=>{if(!open)setLimit(GROUP_THREAD_WINDOW);},[open]);
  const updates=useMemo(()=>rows.filter(item=>item.kind!=='user'&&!item.data?.briefVersion),[rows]);
  const latest=useMemo(()=>{const map=new Map<string,Stage>();for(const row of updates){const task=text(row.data?.taskId);if(task)map.set(task,stageOf(row));}return map;},[updates]);
  const work=useMemo(()=>requestWork(rows,tickets),[rows,tickets]);
  const [history,setHistory]=useState(false);
  const chatId=rows.find(r=>r.kind==='user')?.chatId;
  const changes=useMemo(()=>rows.filter(r=>r.kind==='notice'&&typeof r.data?.briefVersion==='number').map(r=>({version:Number(r.data?.briefVersion),text:r.text})),[rows]);
  const [brief,setBrief]=useState<TeamBrief>();
  const reads=React.useRef(0);
  const acceptBrief=(value:TeamBrief)=>{reads.current++;setBrief(previous=>previous&&previous.version>value.version?previous:value);};
  const [failed,fail]=useState(false);
  const [refresh,reload]=useState(0);
  const scope=useMemo(()=>projectId&&chatId?{projectId,chatId,requestId}:undefined,[projectId,chatId,requestId]);
  const stamp=open?work.map(t=>t.ticket.id+':'+t.phase).join(','):'';
  useEffect(()=>{setBrief(undefined);fail(false);},[scope]);
  useEffect(()=>{
    if(!open||!scope)return;
    const seq=++reads.current;let alive=true;
    void invoke('project.team.brief',{...scope,action:'read'}).then(value=>{
      if(!alive||seq!==reads.current)return;
      fail(false);setBrief(prev=>prev&&prev.version>value.version?prev:value);
    },()=>{if(alive&&seq===reads.current)fail(true);});
    return ()=>{alive=false;};
  },[scope,open,refresh,stamp,rows.length]);
  const remoteOnly=!!scope&&!work.length&&rows.some(r=>r.kind==='user'&&Array.isArray(r.data?.groupTasks)&&r.data.groupTasks.length);
  if(rows.length<2&&!work.length&&!remoteOnly)return null;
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
  const unresolved=brief?.targets.filter(t=>t.status==='missed'||t.status==='uncertain'||t.reviewable||t.verification==='mismatch').length??0;
  const problem=unresolved>0||blocked>0||!!conclusion?.data?.groupProblem;
  const complete=!!conclusion&&!problem&&!working&&!review&&!queued&&!held&&!count('cancelled');
  const status=[unresolved&&`${unresolved} to check`,blocked&&`${blocked} blocked`,!unresolved&&!blocked&&problem&&'Needs attention',working&&`${working} working`,
    queued&&`${queued} queued`,!unresolved&&review&&`${review} in review`,held&&`${held} on hold`,count('cancelled')&&`${count('cancelled')} cancelled`,complete&&'concluded'].filter(Boolean).join(' · ');
  const log=!work.length||history;
  const depth=threadDepths(rows);
  const hidden=Math.max(0,updates.length-limit);
  const visible=updates.slice(hidden);
  const agent=(name:string,memberId?:string)=><button type="button" className="group-thread-agent" title={memberId&&onAgent?`Open ${name} profile`:name} onClick={()=>memberId&&onAgent?.(memberId)} disabled={!memberId||!onAgent}>{name}</button>;
  return <section className="group-thread"><button type="button" className="group-thread-trigger" aria-expanded={open} onClick={()=>{setOpen(value=>!value);editOnOpen(false);setHistory(false);}}><span className="group-thread-faces">{faces.slice(0,3).map(item=><AgentPortrait key={item.id} name={String(item.data?.agentName)} avatar={text(item.data?.agentAvatar)} size={22}/>)}{faces.length>3&&<b>+{faces.length-3}</b>}</span><strong>{!replies.length&&(work.length||remoteOnly)?'Team activity':<>{replies.length} {replies.length===1?'reply':'replies'}</>}</strong>{status&&<span className={`group-thread-status${counts.blocked?' is-blocked':''}`}>{status}</span>}<ChevronDown size={14}/></button>
    {!open&&scope&&(working>0||queued>0||remoteOnly&&(!brief||brief.targets.some(t=>t.live||t.status==='next')))&&<button type="button" className="brief-shortcut" onClick={()=>{editOnOpen(true);setHistory(false);setOpen(true);}}><PenLine size={13}/>Change brief</button>}
    {open&&<div className="group-thread-panel" role="region" aria-label="Grouped agent replies"><header><div><strong>{user?excerpt(user.text):'Delegated work'}</strong><small>{work.length?work.length+' assignment'+(work.length===1?'':'s'):rows.length+' linked updates'}</small></div><button type="button" aria-label="Close grouped replies" onClick={()=>setOpen(false)}><X size={15}/></button></header>
    {scope&&!brief&&!failed&&<p className="brief-loading" role="status">Checking assignments…</p>}
    {scope&&failed&&<button type="button" className="group-thread-log" onClick={()=>reload(n=>n+1)}>Couldn’t load instructions · Retry</button>}
    {scope&&brief&&<BriefControl key={scope.chatId+':'+requestId} scope={scope} startEdit={startEdit} brief={brief} onChange={acceptBrief} onOpen={id=>onTask?.(id)} history={changes}/>}
    {remoteOnly&&brief&&<div className="brief-remote">{brief.targets.map(t=><div key={t.taskId}>
      <strong>{t.name}</strong>
      <span>{t.status==='sent'?'Update sent':t.status==='included'?'Included at start':t.status==='next'?'On start':t.status==='missed'?'Not received':t.status==='uncertain'?'Delivery uncertain':t.status==='live'?'Working':t.status==='reviewed'?'Reviewed':t.status==='earlier'?'Earlier result':'Delegated'}</span>
      {t.verification&&<p data-problem={t.verification==='mismatch'}>{t.verification==='matched'?'Text checks passed':t.verificationNote||'Check the result'}</p>}
    </div>)}</div>}
    {work.length>0&&<RequestWork scope={scope} onBrief={acceptBrief} brief={brief} work={work} onTask={onTask} onAgent={onAgent}/>}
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
