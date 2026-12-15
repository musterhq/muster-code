import {TeamPlan} from './TeamPlan';
import {DEFAULT_AGENT_ID} from '../../shared/domains/project-team-protocol';
import React,{useMemo,useState} from 'react';
import {ArrowUpRight, ChartNoAxesCombined, ChevronDown, ChevronRight, CircleAlert, ListChecks, Plus, UserRoundPlus, UsersRound} from 'lucide-react';
import {STATUS_LABEL,type WorkspaceAgent,type WorkspaceSnapshot,type WorkspaceTask} from '../../shared/domains/paperclip-protocol';
import type {HubNav} from './HubPages';
import {Monogram,TaskStatusIcon} from './HubParts';
import {exactTime} from '../relativeTime';
import {openHub} from '../hubStore';
import './project-home.css';

type Props={snapshot:WorkspaceSnapshot;nav:HubNav;goal:string;archived:boolean;onTasks():void;onRoster():void;onNew():void;onAdd():void;onSetup():void;children:React.ReactNode};
const finished=(t:WorkspaceTask)=>t.status==='done'||t.status==='cancelled';
const priority=(t:WorkspaceTask)=>t.live?0:t.status==='blocked'?1:t.status==='in_review'?2:finished(t)?4:3;

function outline(snapshot:WorkspaceSnapshot) {
  const tasks=snapshot.tasks.filter(task=>!task.hidden);
  const ids=new Set(tasks.map(t=>t.id));
  const children=new Map<string,WorkspaceTask[]>(),counts=new Map<string,number>();
  const roots:WorkspaceTask[]=[];
  for(const task of tasks){
    if(task.assigneeId&&!finished(task))counts.set(task.assigneeId,(counts.get(task.assigneeId)??0)+1);
    if(task.parentId && ids.has(task.parentId)){
      const group=children.get(task.parentId)??[];group.push(task);children.set(task.parentId,group);
    }else roots.push(task);
  }
  const agents=snapshot.agents.filter(a=>a.role!=='board'&&a.status!=='terminated');
  const byId=new Map(agents.map(a=>[a.id,a]));
  const team:WorkspaceAgent[]=[],seen=new Set<string>();
  const add=(agent:WorkspaceAgent)=>{
    if(seen.has(agent.id))return;
    seen.add(agent.id);
    const lead=agent.reportsTo&&byId.get(agent.reportsTo);
    if(lead)add(lead);
    team.push(agent);
  };
  agents.forEach(add);
  const order=(a:WorkspaceTask,b:WorkspaceTask)=>priority(a)-priority(b)||b.updatedAt.localeCompare(a.updatedAt);
  roots.sort(order);
  for(const group of children.values())group.sort(order);
  const decisions=snapshot.inbox.filter(item=>['approval','question','blocked','failed_run','review','agent_error','budget'].includes(item.kind));
  return {roots,children,team,byId,counts,decisions,open:tasks.filter(t=>!finished(t)).length};
}

export function ProjectHome({snapshot,goal,archived,nav,onRoster,onTasks,onNew,onAdd,onSetup,children}:Props){
  const model=useMemo(()=>outline(snapshot),[snapshot]);
  const [planning,setPlanning]=useState(false);
  const people=model.team.filter(a=>a.memberId&&a.memberId!==DEFAULT_AGENT_ID&&['active','idle','running'].includes(a.status));
  const [insights,setInsights]=useState(false);
  const [folded,setFolded]=useState<Set<string>>(()=>new Set());
  const toggle=(id:string)=>setFolded(prev=>{const next=new Set(prev);if(!next.delete(id))next.add(id);return next;});
  const row=(task:WorkspaceTask,nested=false)=>{
    const group=nested?undefined:model.children.get(task.id);
    const expanded=!folded.has(task.id);
    return <React.Fragment key={task.id}>
      <div className="ph-row" data-nested={nested||undefined}>
        {group&&<button type="button" className="ph-fold" aria-label={`${expanded?'Collapse':'Expand'} ${task.key}`} aria-expanded={expanded} onClick={()=>toggle(task.id)}>
          {expanded?<ChevronDown size={14}/>:<ChevronRight size={14}/>}</button>}
        <button type="button" className="ph-task" onClick={()=>nav.onOpenTask(task.id)}>
          <TaskStatusIcon status={task.status} size={16}/>
          <span className="ph-label"><span>{task.title}</span><small>{task.key} · {task.assigneeLabel||'Unassigned'}{group&&` · ${group.filter(finished).length}/${group.length} closed`}</small></span>
          <span className="ph-state" data-tone={task.live?'live':task.status}>{task.live?'Working':task.status==='todo'?'To do':STATUS_LABEL[task.status]}</span>
        </button>
      </div>
      {expanded&&group?.slice(0,4).map(child=>row(child,true))}
      {expanded&&group&&group.length>4&&<button className="ph-more" onClick={()=>nav.onOpenTask(task.id)}>View all {group.length} subtasks</button>}
    </React.Fragment>;
  };
  return <section className="project-home">
    {planning&&!archived?<TeamPlan key={snapshot.projects[0].id} projectId={snapshot.projects[0].id} goal={goal} people={people} close={()=>setPlanning(false)}/>:<div className="ph-intro">
      <div className="ph-goal"><h2>Project goal</h2>{goal?<p>{goal}</p>:!archived?<button className="ws-link" onClick={onSetup}>Set the goal for your team</button>:<p>No goal set.</p>}</div>
      {!archived&&<div className="ph-actions"><button className={people.length>=2?'ph-more':'ph-primary'} onClick={onNew}><Plus size={16}/>New task</button>
        {people.length>=2&&<button className="ph-primary ph-delegate" onClick={()=>setPlanning(true)}><UsersRound size={16}/>Delegate to team</button>}</div>}
    </div>}
    <div className="ph-facts">
      <button type="button" className="dash-tile" onClick={onRoster}><UsersRound size={15}/>{model.team.length} {model.team.length===1?'agent':'agents'}</button>
      <button type="button" className="dash-tile" onClick={onTasks}><ListChecks size={15}/>{model.open} open</button>
      <div className="dash-scope"><span className="visually-hidden">{snapshot.projects[0]?.name}</span><time dateTime={snapshot.fetchedAt} title={exactTime(snapshot.fetchedAt)}>Updated {new Date(snapshot.fetchedAt).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}</time></div>
    </div>
    {model.decisions.length>0&&<section className="ph-attention" aria-label="Needs attention">
      <h2><CircleAlert size={16}/>Needs attention · {model.decisions.length}</h2>
      {model.decisions.slice(0,3).map(item=><button type="button" key={item.id} onClick={()=>item.taskId?nav.onOpenTask(item.taskId,item.requestId):item.agentId?nav.onOpenAgent(item.agentId):openHub('inbox')}>
        <span className="ph-label"><span>{item.title}</span><small>{item.why}</small></span><ChevronRight size={15}/>
      </button>)}
      {model.decisions.length>3&&<button className="ph-more" onClick={()=>openHub('inbox')}>View Inbox</button>}
    </section>}
    <div className="ph-columns">
      <section><header><h2>Work</h2><button className="ph-more" onClick={onTasks}>All tasks<ArrowUpRight size={14}/></button></header>
        {model.roots.length?model.roots.slice(0,6).map(t=>row(t)):<div className="ph-empty"><ListChecks size={22}/><strong>What should the team deliver?</strong><p>Create a task with an owner and a clear way to check the result.</p></div>}
      </section>
      <section><header><h2>Team</h2>{!archived&&<button className="ph-more" onClick={onAdd}><UserRoundPlus size={15}/>Add agent</button>}</header>
        {model.team.slice(0,8).map(agent=>{
          const lead=agent.reportsTo&&model.byId.get(agent.reportsTo);
          return <button key={agent.id} className="ph-person" data-report={lead?true:undefined} onClick={()=>nav.onOpenAgent(agent.id)}>
            <Monogram name={agent.name}/><span className="ph-label"><span>{agent.name}</span><small>{agent.title||agent.role}</small>{lead&&<small>Reports to {lead.name}</small>}</span>
            <span className="ph-state" data-tone={agent.status==='running'?'live':agent.status}>{agent.status==='idle'&&model.counts.has(agent.id)?model.counts.get(agent.id)+' open':agent.status}</span>
          </button>;
        })}
        {!model.team.length&&<div className="ph-empty"><UsersRound size={22}/><strong>Choose a lead</strong><p>Add an agent, choose a model and define who reports to whom.</p></div>}
        <button className="ph-more ph-roster" onClick={onRoster}>Open roster<ArrowUpRight size={14}/></button>
      </section>
    </div>
    <button type="button" className="ph-insights" aria-label={insights?'Hide project insights':'Show project insights'} aria-expanded={insights} onClick={()=>setInsights(v=>!v)}>
      <ChartNoAxesCombined size={17}/>Activity, spending and status reports {insights?<ChevronDown size={16}/>:<ChevronRight size={16}/>}
    </button>
    {insights&&children}
  </section>;
}
