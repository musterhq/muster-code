import React,{useEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,RefreshCw,MessagesSquare} from 'lucide-react';
import {TaskListView} from '../renderer/components/TaskListView';
import {TipProvider} from '../renderer/components/Tooltip';
import type {WorkspaceTask,WorkspaceStatus} from '../shared/domains/paperclip-protocol';
import '../renderer/components/workspace.css';
import './ManagedTasks.css';

type Ticket=Record<string,string>;
const stages:Record<string,WorkspaceStatus>={
  Planned:'todo',Open:'todo',Working:'in_progress','In Progress':'in_progress','Ready for Test':'in_review',
  'Waiting on Customer':'blocked',Blocked:'blocked',Cancelled:'cancelled',Done:'done',Completed:'done'
};
export function ManagedTasks({scope,name,tasks,focus,discuss,refresh}:{
  scope:string;name:string;tasks:Ticket[];focus?:string;discuss?:(id:string)=>void;refresh:()=>void;
}) {
  const [id,select]=useState(focus);
  const board=useRef<HTMLElement>(null);
  useEffect(()=>{
    const area=board.current?.querySelector<HTMLElement>('.task-board');
    const first=area?.querySelector<HTMLElement>('.task-col:has(.task-card)');
    if(area&&first&&first.getBoundingClientRect().left>=area.getBoundingClientRect().left+area.clientWidth/2)
      area.scrollLeft=first.getBoundingClientRect().left-area.getBoundingClientRect().left;
  },[scope]);
  const previous=useRef<HTMLElement|null>(null);
  const detail=tasks.find(t=>t.id===id);
  useEffect(()=>select(focus),[focus]);
  const items=useMemo(()=>tasks.map((t):WorkspaceTask=>({
    id:t.id,key:t.id,title:t.title||t.id,status:stages[t.status]||'backlog',source:'local',hosted:true,
    priority:'medium',live:false,projectId:scope,origin:null,parentId:null,goalId:null,blockedByIds:[],
    assigneeId:t.owner||null,assigneeLabel:t.owner||null,updatedAt:t.modified||'',createdAt:t.created||'',
    startedAt:null,completedAt:null,labels:[t.kind,t.milestone].filter(Boolean).map(name=>({name,color:null})),
  })),[scope,tasks]);
  const close=()=>{select(undefined);previous.current?.focus()};
  const done=items.filter(t=>t.status==='done').length;
  return <TipProvider><section ref={board} className="managed-tasks" aria-label="Implementation tasks">
    <div className="managed-heading"><strong>{name}</strong><span>{done} of {tasks.length} done</span>
      <button type="button" className="icon-button" aria-label="Refresh implementation tasks" onClick={refresh}><RefreshCw size={15}/></button>
    </div>
    <TaskListView snapshot={{projects:[],agents:[]}} scope={scope} tasks={items} boardFirst keepEmptyLanes
      onOpenTask={task=>{previous.current=document.activeElement as HTMLElement;select(task)}}
      cardExtra={item=><small className="task-source-state">{tasks.find(t=>t.id===item.id)?.status}</small>}/>
    {detail && <dialog className="managed-ticket" aria-label={detail.title} ref={el=>{if(el && !el.open)el.showModal()}}
      onCancel={close} onClick={e=>{if(e.target===e.currentTarget)close()}}>
      <article><button className="ticket-return" onClick={close}><ArrowLeft size={15}/> Back to board</button>
      <small>{detail.id}</small><h2>{detail.title}</h2>
      <dl>{Object.entries({Status:detail.status,Owner:detail.owner||'Unassigned',Type:detail.kind,Milestone:detail.milestone,
        Requirement:detail.requirement,Start:detail.start,Due:detail.due}).filter(([,v])=>v).map(([k,v])=>
        <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>
      {discuss && !['Done','Cancelled','Completed'].includes(detail.status) ?
        <button className="ticket-discuss" onClick={()=>discuss(detail.id)}><MessagesSquare size={16}/>Ask the team</button> :
        <p>Project status follows Frappe. Ask a workspace administrator about assignment access.</p>}
      </article>
    </dialog>}
  </section></TipProvider>;
}
