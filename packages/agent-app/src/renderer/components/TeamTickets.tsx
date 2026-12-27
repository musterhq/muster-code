import React,{useEffect,useState} from 'react';
import {ChevronDown,FileText,MessageSquareText,ArrowUpRight} from 'lucide-react';
import type {WorkspaceTask,WorkspaceTaskDetail} from '../../shared/domains/paperclip-protocol';
import type {ProjectMember} from '../../shared/domains/project-team-protocol';
import {invoke} from '../bridge';
import {openHub} from '../hubStore';
import {notifyError,selectChat} from '../store';
import {AgentPortrait} from './AgentPortrait';
import {Monogram,RUN_STATE_LABEL} from './HubParts';
import {MAX_EVIDENCE_ROWS,TICKET_LABEL,hasWork,nextAction,progressText,summarize,waitingLabel,waitingOn} from '../teamTickets';
import './team-tickets.css';

/** One line of project progress, from the tickets already loaded for the board. */
export function TicketProgress({tasks}:{tasks:readonly WorkspaceTask[]}){
  const text=React.useMemo(()=>{const s=summarize(tasks);return s.total?progressText(s):'';},[tasks]);
  return text?<p className="team-progress" aria-label="Team progress"><strong>Progress</strong><span>{text}</span></p>:null;
}

interface StripProps{task:WorkspaceTask;tasks:ReadonlyMap<string,WorkspaceTask>;roster:readonly ProjectMember[];canDecide:boolean;showOwner?:boolean;
  onOpenTicket(id:string):void;/** Called before any navigation so an open board closes first. */onNavigate():void}
const memberOf=(roster:readonly ProjectMember[],agentId:string|null)=>agentId?.startsWith('member:')?roster.find(m=>m.id===agentId.slice(7)):undefined;

/** Owner, what the ticket waits on, the viewer's next action and its recorded evidence, on the ticket's own row. */
export function TicketStrip({task,tasks,roster,canDecide,showOwner=true,onOpenTicket,onNavigate}:StripProps){
  const [open,setOpen]=useState(false);
  const owner=memberOf(roster,task.assigneeId),waits=waitingLabel(waitingOn(task,tasks)),action=nextAction(task,canDecide);
  return <div className="team-strip" data-ticket={task.id}>
    <div className="team-strip-row">
      {showOwner&&(owner?<AgentPortrait name={owner.name} avatar={owner.avatar} size={22}/>:<Monogram name={task.assigneeLabel??'?'} kind={task.assigneeId==='user:local'?'user':'agent'}/>)}
      <span className="team-strip-text">{showOwner&&<strong>{owner?.name??task.assigneeLabel??'No owner'}</strong>}
        <small>{waits||TICKET_LABEL[task.status]}</small></span>
      {action&&<button type="button" data-next-action className="team-strip-action" onClick={()=>{onNavigate();onOpenTicket(task.id);}}>{action.label}</button>}
      {hasWork(task)&&<button type="button" className="team-strip-toggle" aria-label="Show evidence" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><ChevronDown size={14}/></button>}
    </div>
    {open&&<Evidence task={task} roster={roster} onNavigate={onNavigate}/>}
  </div>;
}

function Evidence({task,roster,onNavigate}:{task:WorkspaceTask;roster:readonly ProjectMember[];onNavigate():void}){
  const [detail,setDetail]=useState<WorkspaceTaskDetail|null>(null),[failed,setFailed]=useState(false);
  useEffect(()=>{
    let live=true;setDetail(null);setFailed(false);
    invoke('paperclip.task',{id:task.id}).then(d=>{if(live)setDetail(d);},()=>{if(live)setFailed(true);});
    return()=>{live=false;};
  },[task.id,task.updatedAt]);
  if(failed)return <div className="team-evidence" role="alert">Could not load the evidence.</div>;
  if(!detail)return <div className="team-evidence" role="status">Loading evidence…</div>;
  const rows:React.ReactNode[]=[];
  for(const card of detail.cards){
    if(card.kind==='document')rows.push(<p key={card.id}><FileText size={13}/>{card.title}</p>);
    else if(card.kind==='workproduct')rows.push(<p key={card.id}><FileText size={13}/>{card.title}</p>);
    else if(card.kind==='stage')for(const h of card.stage.history.slice(-3))rows.push(<p key={card.id+h.at} className="team-evidence-note">Review · {h.by}{h.note?': '+h.note:''}</p>);
  }
  const seen=new Set<string>();
  for(const run of detail.runs){
    if(!run.chatId||seen.has(run.chatId))continue;
    seen.add(run.chatId);
    const name=memberOf(roster,run.agentId)?.name??'Agent',chatId=run.chatId;
    rows.push(<div key={run.id} className="team-evidence-run">
      <button type="button" aria-label={'Open '+name+' run chat'} onClick={()=>{onNavigate();void selectChat(chatId).catch(notifyError);}}><MessageSquareText size={13}/>{name} · {RUN_STATE_LABEL[run.status]}</button>
      <button type="button" aria-label="Open run details" onClick={()=>{onNavigate();openHub('run',run.id);}}><ArrowUpRight size={13}/></button>
    </div>);
  }
  return <div className="team-evidence" data-evidence role="region" aria-label="Evidence">{rows.length?rows.slice(0,MAX_EVIDENCE_ROWS):<p>Nothing recorded yet.</p>}</div>;
}
