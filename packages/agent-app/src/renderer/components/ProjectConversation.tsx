import {indexRequests} from '../requestWork';
import React,{createContext,useContext,useEffect,useMemo,useState,type ReactNode} from 'react';
import {openHub} from '../hubStore';
import {ArrowUpRight,ChevronDown,Columns3} from 'lucide-react';
import {DEFAULT_AGENT_ID,type MemberAccess,type ProjectMember} from '../../shared/domains/project-team-protocol';
import {agentAvatarKey} from '../../shared/agent-avatars';
import {invoke} from '../bridge';
import {GroupThread} from './GroupThread';
import type {TimelineItem} from '../../shared/protocol';
import {selectChat} from '../store';
import {useWorkspace} from '../hubStore';
import {TicketStrip} from './TeamTickets';
import {currentViewer,viewerCan} from '../teamTickets';
import type {WorkspaceTask} from '../../shared/domains/paperclip-protocol';
import {ModalSheet} from './ModalSheet';
import {AgentPortrait,AvatarPicker} from './AgentPortrait';
import './project-conversation.css';

const ConversationBoard=React.lazy(()=>import('./ConversationBoard'));
interface Team {projectId:string;requests:ReturnType<typeof indexRequests>; members:ProjectMember[];roster:ProjectMember[];canDecide:boolean;tickets:ReadonlyMap<string,WorkspaceTask>;closeBoard():void;show(member?:ProjectMember):void}
const TeamContext=createContext<Team|null>(null);

export function ProjectConversation({projectId,items,children}:{projectId?:string;items:readonly TimelineItem[];children:ReactNode}){
  const [members,setMembers]=useState<ProjectMember[]>([]);
  const [roster,setRoster]=useState<{members:ProjectMember[];access:Record<string,MemberAccess>;projectId?:string;viewerGrant?:{userId:string;canDecide:boolean}}>({members:[],access:{}});
  const [selected,select]=useState<ProjectMember|null>();
  const [board,setBoard]=useState(false);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    setMembers([]);setRoster({members:[],access:{}});setBoard(false);select(undefined);
    if(!projectId)return;
    let live=true,sequence=0;
    const load=()=>{
      const request=++sequence;
      void invoke('project.members.list',{projectId}).then(result=>{
      if(!live||request!==sequence)return;
      setFailed(false);
      setRoster({projectId,viewerGrant:result?.viewerGrant,members:result?.members??[],access:result?.access??{}});
      setMembers((result?.members??[]).filter(m=>m.kind==='agent'&&m.id!==DEFAULT_AGENT_ID&&!m.pendingAt&&!m.revokedAt));
      },()=>{if(live&&request===sequence){setFailed(true);setRoster({members:[],access:{}});setMembers([]);}});
    };
    const changed=()=>{setRoster({members:[],access:{}});setMembers([]);setBoard(false);select(undefined);load();};
    load();
    window.addEventListener('focus',load);
    window.addEventListener('muster:team-access',changed);
    return ()=>{live=false;window.removeEventListener('focus',load);window.removeEventListener('muster:team-access',changed);};
  },[projectId]);
  useEffect(()=>{
    if(!projectId)return;
    const showMember=(event:Event)=>{
      const id=(event as CustomEvent<string>).detail;
      const member=members.find(m=>m.id===id);
      if(member)select(member);
      else select(null);
    };
    window.addEventListener('muster:open-member',showMember);
    return()=>window.removeEventListener('muster:open-member',showMember);
  },[members,projectId]);
  useEffect(()=>{
    const show=()=>setBoard(true);
    if(!projectId)return;
    window.addEventListener('muster:project-board',show);
    return()=>window.removeEventListener('muster:project-board',show);
  },[projectId]);
  // Build one timeline index per change, shared by every request in this chat.
  const requests=useMemo(()=>indexRequests(projectId?items:[]),[projectId,items]);
  const wantsTickets=board||requests.size>0||items.some(item=>typeof item.data?.taskId==='string');
  const {snapshot}=useWorkspace(!!projectId&&wantsTickets);
  const tickets=useMemo(()=>new Map((snapshot?.tasks??[]).filter(t=>t.projectId===projectId).map(t=>[t.id,t] as const)),[snapshot,projectId]);
  const canDecide=roster.projectId===projectId&&viewerCan(roster.members,roster.access,currentViewer(),roster.viewerGrant);
  if(!projectId)return <>{children}</>;
  return <TeamContext.Provider value={{projectId,members,requests,roster:roster.members.filter(m=>!m.revokedAt),canDecide,tickets,closeBoard:()=>setBoard(false),show:member=>select(member??null)}}>
    {children}
    {board&&<React.Suspense fallback={null}><ConversationBoard id={projectId} tasks={[...tickets.values()]} tickets={tickets} roster={roster.members.filter(m=>!m.revokedAt)} canDecide={canDecide} close={()=>setBoard(false)}/></React.Suspense>}
    <ModalSheet open={selected!==undefined} title={selected?.name??'Project team'} className="team-dialog project-person-dialog" onClose={()=>select(undefined)}>
      {selected?<MemberEditor key={selected.id} member={selected} done={updated=>{
        setMembers(rows=>rows.map(row=>row.id===updated.id?updated:row));select(undefined);
      }}/>:<>
        {failed?<p role="alert">Could not load this team.</p>:<p>Type @ in the conversation to invite one or more agents to reply.</p>}
        {members.map(member=><button key={member.id} className="project-person-row" onClick={()=>select(member)}>
          <AgentPortrait name={member.name} avatar={member.avatar} size={40}/>
          <span>{member.name}<small>{member.title||member.role}{member.pausedAt?' · Paused':''}</small></span>
          <ArrowUpRight size={15}/>
        </button>)}
      </>}
    </ModalSheet>
  </TeamContext.Provider>;
}
function MemberEditor({member,done}:{member:ProjectMember;done(member:ProjectMember):void}){
  const [prompt,setPrompt]=useState(member.instructions??'');
  const [avatar,setAvatar]=useState<string>(agentAvatarKey(member.name,member.avatar));
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const makeLead=async()=>{
    setBusy(true);setError('');
    try{
      await invoke('project.team.lead.set',{projectId:member.projectId,memberId:member.id});
      window.dispatchEvent(new Event('muster:lead-changed'));
      done(member);
    }catch(cause){setError(cause instanceof Error?cause.message:'Could not update the project lead.');}
    finally{setBusy(false);}
  };
  const save=async()=>{
    if(busy)return;
    setBusy(true);setError('');
    try{
      const {members}=await invoke('project.members.list',{projectId:member.projectId});
      const fresh=members.find(m=>m.id===member.id);
      if(!fresh||fresh.revokedAt||fresh.instructions!==member.instructions||fresh.avatar!==member.avatar)
        throw Error('This profile changed. Reopen it before saving.');
      done(await invoke('project.members.update',{projectId:member.projectId,id:member.id,avatar,
        ...(prompt!==(member.instructions??'')?{instructions:prompt}:{})}));
    }catch(cause){setError(cause instanceof Error?cause.message:'Could not save this profile.');}
    finally{setBusy(false);}
  };
  return <form onSubmit={event=>{event.preventDefault();void save();}}>
    <div className="project-person-row"><AgentPortrait name={member.name} avatar={avatar} size={52}/>
      <span>{member.title||member.role}<small>{member.runner?.model||'Project default model'}</small></span></div>
    <button type="button" className="settings-button secondary message-member" disabled={busy||!!member.pausedAt} onClick={()=>{
      done(member);
      requestAnimationFrame(()=>window.dispatchEvent(new CustomEvent('muster:message-member',{detail:member})));
    }}>Message @{member.name}</button>
    <AvatarPicker name={member.name} value={avatar} onChange={setAvatar} disabled={busy}/>
    <label>System prompt<textarea rows={5} value={prompt} onChange={e=>setPrompt(e.target.value)} disabled={busy}/></label>
    {error&&<p role="alert">{error}</p>}
    <button type="button" className="settings-button secondary" onClick={()=>void makeLead()} disabled={busy||!!member.pausedAt}>Make project lead</button>
    <button type="submit" className="settings-button" disabled={busy}>{busy?'Saving…':'Save changes'}</button>
  </form>;
}
export function TeamFaces(){
  const team=useContext(TeamContext);
  if(!team)return null;
  const open=[...team.tickets.values()].filter(t=>t.status!=='done'&&t.status!=='cancelled').length;
  const blocked=[...team.tickets.values()].filter(t=>t.status==='blocked').length;
  const board='Open project board'+(team.tickets.size?', '+open+' open'+(blocked?', '+blocked+' blocked':''):'');
  return <><button className="project-team-faces" aria-label={board} title={board} onClick={()=>window.dispatchEvent(new Event('muster:project-board'))}><Columns3 size={16}/> Board{team.tickets.size>0&&<span className={'project-board-count'+(blocked?' is-blocked':'')}>{blocked||open}</span>}</button>
    {team.members.length===0&&<button className="project-team-faces" aria-label="Project team, no agents" onClick={()=>team.show()}>Team</button>}
    {team.members.length>0&&<button className="project-team-faces" aria-label={'Project team, '+team.members.length+' agents'} onClick={()=>team.show()}>
    {team.members.slice(0,3).map(m=><AgentPortrait key={m.id} name={m.name} avatar={m.avatar} size={26}/>)}
    {team.members.length>3&&<span>+{team.members.length-3}</span>}<ChevronDown size={13}/>
  </button>}</>;
}
export function GroupReply({name,memberId,run,children,taskId}:{taskId?:string;name:string;memberId?:string;run:string;children:ReactNode}){
  const team=useContext(TeamContext);
  const matches=team?.members.filter(m=>memberId?m.id===memberId:m.name===name)??[];
  const member=matches.length===1?matches[0]:undefined;
  const label=member?.name??name;
  const task=taskId?team?.tickets.get(taskId):undefined;
  return <div className="group-reply">
    <button type="button" className="group-person" disabled={!member} aria-label={'Open '+label+' profile'} onClick={()=>member&&team?.show(member)}>
      <AgentPortrait name={label} avatar={member?.avatar} size={34}/>
      <strong>{label}</strong>{member?.title&&member.title!==label&&<span>{member.title}</span>}
    </button>
    <div className="group-bubble">{children}</div>
    {task&&team&&<div className="group-ticket"><TicketStrip task={task} tasks={team.tickets} roster={team.roster} canDecide={team.canDecide} showOwner={false}
      onNavigate={team.closeBoard} onOpenTicket={id=>openHub('task',id,{page:'project',arg:team.projectId})}/></div>}
    <div className="group-links">
    {taskId&&team&&<button type="button" className="group-run" onClick={()=>openHub('task',taskId,{page:'project',arg:team.projectId})}>Open ticket</button>}
    <button type="button" className="group-run" onClick={()=>void selectChat(run)}>Open run <ArrowUpRight size={13}/></button></div>
  </div>;
}

export function LinkedThread({requestId}:{requestId:string}){
  const team=useContext(TeamContext);
  if(!team)return null;
  return <GroupThread key={JSON.stringify([team.projectId,requestId,team.canDecide,currentViewer().user?.id])} projectId={team.canDecide?team.projectId:undefined} requestId={requestId} items={team.requests.get(requestId)??[]} tickets={team.tickets} onAgent={id=>{
    const member=team.members.find(m=>m.id===id);
    if(member)team.show(member);
  }} onTask={id=>openHub('task',id,{page:'project',arg:team.projectId})}/>;
}
