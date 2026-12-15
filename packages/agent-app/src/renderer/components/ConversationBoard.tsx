import React from 'react';
import {X} from 'lucide-react';
import {openHub,useWorkspace} from '../hubStore';
import {ModalSheet} from './ModalSheet';
import {TaskList} from './TaskList';
import './workspace.css';

export default function ConversationBoard({id,close}:{id:string;close:()=>void}){
  const {snapshot,error}=useWorkspace();
  const project=snapshot?.projects.find(p=>p.id===id);
  return <ModalSheet open title={project?.name??'Project board'} className="team-dialog conversation-board" onClose={close}>
    <button className="icon-button close-board" aria-label="Close project board" onClick={close}><X size={17}/></button>
    {snapshot?<TaskList scope={'conversation-'+id} snapshot={snapshot} boardFirst
      tasks={snapshot.tasks.filter(t=>t.projectId===id)}
      onOpenAgent={agent=>{close();openHub('agent',agent,{page:'project',arg:id});}}
      onOpenTask={ticket=>{close();openHub('task',ticket,{page:'project',arg:id});}}
      emptyMessage="Tag a teammate in this conversation to create the first ticket."/>:<p role="status">{error||'Loading tickets…'}</p>}
  </ModalSheet>;
}
