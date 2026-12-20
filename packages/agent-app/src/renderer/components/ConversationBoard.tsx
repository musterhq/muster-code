import React from 'react';
import {X} from 'lucide-react';
import {openHub,useWorkspace} from '../hubStore';
import {ModalSheet} from './ModalSheet';
import {TaskList} from './TaskList';
import {invoke} from '../bridge';
import {selectChat} from '../store';
import {LOCAL_OWNER_ID,type MemberAccess,type ProjectMember} from '../../shared/domains/project-team-protocol';
import {useProjectWork} from './ProjectTasks';
import {TeamTickets} from './TeamTickets';
import './workspace.css';

export default function ConversationBoard({id,close}:{id:string;close:()=>void}){
  const {snapshot,error}=useWorkspace();
  const project=snapshot?.projects.find(p=>p.id===id);
  const {work}=useProjectWork(id);
  const [team,setTeam]=React.useState<{members:ProjectMember[];access:Record<string,MemberAccess>}>({members:[],access:{}});
  React.useEffect(()=>{let live=true;void invoke('project.members.list',{projectId:id}).then(r=>{if(live)setTeam({members:r.members.filter(m=>!m.revokedAt),access:r.access});},()=>{});return()=>{live=false;};},[id]);
  return <ModalSheet open title={project?.name??'Project board'} className="team-dialog conversation-board" onClose={close}>
    <button className="icon-button close-board" aria-label="Close project board" onClick={close}><X size={17}/></button>
    {work&&<TeamTickets projectId={id} tasks={work.tasks.items} members={team.members} access={team.access[LOCAL_OWNER_ID]}
      onOpenTicket={ticket=>{close();openHub('task',ticket,{page:'project',arg:id});}} onOpenChat={chat=>void selectChat(chat)}/>}
    {snapshot?<TaskList scope={'conversation-'+id} snapshot={snapshot} boardFirst
      tasks={snapshot.tasks.filter(t=>t.projectId===id)}
      onOpenAgent={agent=>{close();openHub('agent',agent,{page:'project',arg:id});}}
      onOpenTask={ticket=>{close();openHub('task',ticket,{page:'project',arg:id});}}
      emptyMessage="Tag a teammate in this conversation to create the first ticket."/>:<p role="status">{error||'Loading tickets…'}</p>}
  </ModalSheet>;
}
