import React from 'react';
import {X} from 'lucide-react';
import {openHub,useWorkspace} from '../hubStore';
import type {WorkspaceTask} from '../../shared/domains/paperclip-protocol';
import type {ProjectMember} from '../../shared/domains/project-team-protocol';
import {ModalSheet} from './ModalSheet';
import {TaskList} from './TaskList';
import {TicketProgress,TicketStrip} from './TeamTickets';
import './workspace.css';

interface Props{id:string;tasks:WorkspaceTask[];tickets:ReadonlyMap<string,WorkspaceTask>;roster:readonly ProjectMember[];canDecide:boolean;close:()=>void}
/** The project's board. Tickets, roster and the viewer's permission come from the conversation that opened it: nothing is fetched twice. */
export default function ConversationBoard({id,tasks,tickets,roster,canDecide,close}:Props){
  const {snapshot,error}=useWorkspace();
  const project=snapshot?.projects.find(p=>p.id===id);
  const go=(then:()=>void)=>{close();then();};
  return <ModalSheet open title={project?.name??'Project board'} className="team-dialog conversation-board" onClose={close}>
    <button className="icon-button close-board" aria-label="Close project board" onClick={close}><X size={17}/></button>
    <TicketProgress tasks={tasks}/>
    {snapshot?<TaskList scope={'conversation-'+id} snapshot={snapshot} boardFirst
      tasks={tasks}
      cardExtra={task=><TicketStrip task={task} tasks={tickets} roster={roster} canDecide={canDecide} showOwner={false} onNavigate={close}
        onOpenTicket={ticket=>openHub('task',ticket,{page:'project',arg:id})}/>}
      onOpenAgent={agent=>go(()=>openHub('agent',agent,{page:'project',arg:id}))}
      onOpenTask={ticket=>go(()=>openHub('task',ticket,{page:'project',arg:id}))}
      emptyMessage="Tag a teammate in this conversation to create the first ticket."/>:<p role="status">{error||'Loading tickets…'}</p>}
  </ModalSheet>;
}
