import type {WorkspaceTask,WorkspaceTaskDetail} from '../../shared/domains/paperclip-protocol';
import {invoke} from '../bridge';
import {openHub} from '../hubStore';
import {TaskEvidence} from './TaskEvidence';
import React,{useEffect,useState} from 'react';
import {ArrowUpRight,ChevronRight,GitBranch,MessageSquareText} from 'lucide-react';
import {phaseName,type WorkItem} from '../requestWork';
import {selectChat} from '../store';
import {AgentPortrait} from './AgentPortrait';
import './request-work.css';

type Filter='all'|'blocked'|'review';
export function RequestWork({work,onTask,onAgent}:{work:WorkItem[];onTask?:(id:string)=>void;onAgent?:(id:string)=>void}){
  const [inspect,setInspect]=useState<string>();
  const [filter,setFilter]=useState<Filter>('all');
  const blocked=work.filter(w=>w.phase==='blocked').length;
  const review=work.filter(w=>w.phase==='review').length;
  const chosen=filter==='blocked'&&!blocked||filter==='review'&&!review?'all':filter;
  const shown=chosen==='all'?work:work.filter(w=>w.phase===chosen);
  const filters:[Filter,string,number][]=[['all','All',work.length],['blocked','Blocked',blocked],['review','Review',review]];
  return <section className="request-work" aria-label="Work for this request">
    <div className="request-work-filters" role="group" aria-label="Filter assignments">
      {filters.filter(([, ,n])=>n).map(([key,label,n])=>
        <button key={key} type="button" data-work-filter={key} aria-pressed={chosen===key} onClick={()=>{setFilter(key);setInspect(undefined);}}>{label} <span>{n}</span></button>)}
    </div>
    <div className="request-work-rows">{shown.map(({ticket:t,owner,name,avatar,depth,note,run,phase})=>{
      const title=t.title.startsWith(name+' · ')?t.title.slice(name.length+3):t.title;
      return <div key={t.id} data-work-item={t.id} className={'request-work-row is-'+phase} style={{'--level':chosen==='all'?depth:0} as React.CSSProperties}>
        <button type="button" data-work-owner disabled={!owner||!onAgent} onClick={()=>owner&&onAgent?.(owner)} aria-label={'Open '+name+' profile'}>
          <AgentPortrait name={name} avatar={avatar} size={31}/><span>{name}</span>
        </button>
        <span className="request-work-phase">{phaseName[phase]}</span>
        <button type="button" data-work-ticket disabled={!onTask} title={title} aria-label={'Open '+t.key+' · '+title} onClick={()=>onTask?.(t.id)}>
          <span>{title}</span><ChevronRight size={14} aria-hidden/>
        </button>
        {note&&<p>{note}</p>}
        <div className="request-work-links">
          {onTask&&<button type="button" onClick={()=>onTask(t.id)}><GitBranch size={12}/>{t.key}</button>}
          {['review','done','returned','blocked'].includes(phase)&&
            <button type="button" data-work-proof aria-expanded={inspect===t.id} onClick={()=>setInspect(inspect===t.id?undefined:t.id)}>
              {inspect===t.id?'Hide evidence':'Evidence'}
            </button>}
          {run&&<button type="button" onClick={()=>void selectChat(run)}><MessageSquareText size={12}/>Open run<ArrowUpRight size={11}/></button>}
        </div>
        {inspect===t.id&&<RequestEvidence key={t.projectId+':'+t.id+':'+t.updatedAt} task={t} avatar={avatar} onAgent={onAgent}/>}
      </div>;
    })}</div>
  </section>;
}

// Reuse the task view's recorded diff. Only a single explicitly expanded
// ticket is read, and changing the ticket or revision discards earlier data.
function RequestEvidence({task,onAgent,avatar}:{task:WorkspaceTask;avatar?:string;onAgent?:(id:string)=>void}){
  const [detail,setDetail]=useState<WorkspaceTaskDetail|null>();
  useEffect(()=>{
    let live=true;
    void invoke('paperclip.task',{id:task.id}).then(next=>{
      if(!live)return;
      if(!task.projectId || next?.task?.id!==task.id || next.task.projectId!==task.projectId) {
        setDetail(null);return;
      }
      setDetail({...next,receipts:next.receipts.filter(r=>r.projectId===task.projectId&&r.taskId===task.id)});
    }).catch(()=>{if(live)setDetail(null);});
    return ()=>{live=false;};
  },[task.id,task.projectId,task.updatedAt]);
  if(!detail)return <p role="status">{detail===null?'Evidence unavailable. Open the ticket to check access.':'Loading evidence…'}</p>;
  return <div className="request-evidence">
    <TaskEvidence detail={detail} ownerAvatar={avatar} onOpenRun={id=>openHub('run',id)}
      onOpenAgent={id=>{if(onAgent&&id.startsWith('member:'))onAgent(id.slice(7));else openHub('agent',id);}}/>
  </div>;
}
