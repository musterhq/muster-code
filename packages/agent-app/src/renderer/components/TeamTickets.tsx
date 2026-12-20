import React,{useMemo,useState} from 'react';
import {ChevronDown,FileText,MessageSquareText} from 'lucide-react';
import type {ProjectTaskView} from '../../shared/domains/projects-protocol';
import type {MemberAccess,ProjectMember} from '../../shared/domains/project-team-protocol';
import {AgentPortrait} from './AgentPortrait';
import {TICKET_STATE_LABEL,evidenceOf,hasEvidence,isOpen,nextAction,summarize,waitingOn} from '../teamTickets';
import './team-tickets.css';

interface Props{projectId:string;tasks:readonly ProjectTaskView[];members:readonly ProjectMember[];access:MemberAccess|null|undefined;
  onOpenTicket(id:string):void;onOpenChat(chatId:string):void}

/** Tickets of a team conversation: owner, compact progress, dependencies, evidence and the person's next action. */
export function TeamTickets({tasks,members,access,onOpenTicket,onOpenChat}:Props){
  const [shown,setShown]=useState<string|null>(null);
  const byId=useMemo(()=>new Map(tasks.map(t=>[t.id,t])),[tasks]);
  const sum=useMemo(()=>summarize(tasks),[tasks]);
  if(!tasks.length)return null;
  const owner=(t:ProjectTaskView)=>t.owner.kind==='user'?{name:'You',avatar:undefined}:(()=>{const m=members.find(x=>x.id===t.owner.id);return {name:m?.name??'Agent',avatar:m?.avatar};})();
  return <section className="team-tickets" aria-label="Team tickets">
    <header><strong>Progress</strong>
      <span>{[sum.running&&sum.running+' running in parallel',sum.needsPeople&&sum.needsPeople+' need a person',sum.waiting&&sum.waiting+' waiting',sum.done+' of '+sum.total+' done'].filter(Boolean).join(' · ')}</span></header>
    <ul>{tasks.map(t=>{
      const o=owner(t),waits=waitingOn(t,byId),action=nextAction(t,access),open=shown===t.id,ev=evidenceOf(t);
      return <li key={t.id} data-ticket={t.id} data-state={t.state} className={isOpen(t)?'':'is-closed'}>
        <div className="team-ticket-row">
          <AgentPortrait name={o.name} avatar={o.avatar} size={26}/>
          <button type="button" className="team-ticket-title" onClick={()=>onOpenTicket(t.id)}><strong>{t.title}</strong>
            <small>{o.name} · {waits.length?'Waiting on '+waits.map(w=>w.title).join(', '):TICKET_STATE_LABEL[t.state]}</small></button>
          <span className={'team-ticket-state is-'+t.state}>{TICKET_STATE_LABEL[t.state]}</span>
          {action&&<button type="button" data-next-action className="settings-button" onClick={()=>onOpenTicket(t.id)}>{action.label}</button>}
          {hasEvidence(t)&&<button type="button" className="icon-button" aria-label="Show evidence" aria-expanded={open} onClick={()=>setShown(open?null:t.id)}><ChevronDown size={15}/></button>}
        </div>
        {open&&<div className="team-ticket-evidence" data-evidence role="region" aria-label="Evidence">
          {ev.notes.map((n,i)=><p key={'n'+i}><FileText size={13}/>{n}</p>)}
          {ev.files.map(f=><p key={f}><FileText size={13}/><code>{f}</code></p>)}
          {ev.review&&<p className="team-ticket-review">Review · {ev.review}</p>}
          {ev.chats.map(c=><button key={c.id} type="button" aria-label="Open run chat" onClick={()=>onOpenChat(c.id)}><MessageSquareText size={13}/>{c.label}</button>)}
        </div>}
      </li>;})}</ul>
  </section>;
}
