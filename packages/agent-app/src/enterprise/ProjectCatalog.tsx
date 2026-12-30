import {ProjectThread,type ThreadDraft} from './ProjectThread';
import {ProjectLanding,type Destination} from './ProjectLanding';
import {Drafts,type DraftSession} from './Drafts';
import React,{useEffect,useRef,useState} from 'react';
import {ArrowLeft} from 'lucide-react';
import {WorkspaceRoom} from './WorkspaceRoom';
import {ProjectBoard} from './ProjectBoard';
import type {Space,Result} from '../main/enterprise/session';
import './project-catalog.css';
type Row=Record<string,string>;
export function ProjectCatalog({user,drafts,space,team,notes,inbox,schedules,editors,hidden,onOpenChange,linked,openThread,refresh,initialTask}:{user:string;drafts:Map<string,ThreadDraft>;space:Space;team?:()=>void;notes?:()=>void;inbox?:()=>void;schedules:React.ReactNode;editors:Map<string,DraftSession>;hidden:boolean;onOpenChange:(v:boolean)=>void;linked?:React.ReactNode;openThread:(chat:string)=>void;refresh:number;initialTask?:string}){
 const [projects,list]=useState<Row[]>(),[selected,pick]=useState<Row>(),[rows,setRows]=useState<Row[]>([]),[busy,setBusy]=useState(false);
 const [creating,create]=useState(false),[problem,report]=useState(''),[retryTick,again]=useState(0),seq=useRef(0),retry=useRef({key:'',request_id:''});
 const [destination,show]=useState<Destination>('Board'),[fileId,chooseFile]=useState<string>();
 const location=useRef({mode:'Suggested',query:'',grid:true});
 const workspace=space.id;
 const canChat=space.project_discussion!==false;
 const threadKey=JSON.stringify([workspace,selected?.id]);
 if(selected?.id&&!drafts.has(threadKey))drafts.set(threadKey,{text:''});
 function enter(p:Row,tab:Destination,file?:string,task?:string){
  show(tab);chooseFile(file);showFiles(tab==='Files');setRows([]);
  if(tab!=='Board'){seq.current++;pick(p);setBusy(false);report('')}else void board(p,task?{task}:{});
 }
 const [files,showFiles]=useState(false);
 function fail(){report('Could not load this project. Check your access and try again.')}
 async function board(target:Row,args:Row={}){
  const n=++seq.current;pick(target);setBusy(true);report('');
  try{
   const res=await window.entry.run('project',{workspace,project:target.id,...args}) as Result;
   if(n!==seq.current)return;
   if(res.rows[0]?.id!==target.id)throw Error();
   setRows(res.rows);
  }catch{if(n===seq.current){setRows([]);fail()}}
  finally{if(n===seq.current)setBusy(false)}
 }
 useEffect(()=>{
  if(selected){if(selected.id&&destination==='Board')void board(selected);return}
  const n=++seq.current;report('');list(undefined);
  void window.entry.run('project_catalog',{workspace}).then(data=>{
   if(n!==seq.current)return;
   const result=(data as Result).rows;
   if(!Array.isArray(result))throw Error();
   list(result);
   const legacy=result.find(r=>r.linked==='1');
   if(initialTask&&legacy)void board(legacy,{task:initialTask});
  }).catch(()=>{if(n===seq.current)fail()});
  return()=>{seq.current++}
 },[workspace,refresh,retryTick]);
 const back=()=>{seq.current++;pick(undefined);showFiles(false);setRows([]);setBusy(false);report('');create(false)};
 async function submit(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;const args=new FormData(e.currentTarget),title=String(args.get('title')).trim(),audience=String(args.get('audience'));
  const tasks=JSON.stringify(String(args.get('tasks')).split('\n').map(t=>t.trim()).filter(Boolean));
  if(!title)return report('Enter a project name.');
  const key=JSON.stringify([workspace,title,audience,tasks]);if(retry.current.key!==key)retry.current={key,request_id:crypto.randomUUID()};
  setBusy(true);report('');const n=++seq.current;
  try{const res=await window.entry.run('project_create',{workspace,title,audience,tasks,request_id:retry.current.request_id}) as Result;
   if(n!==seq.current)return;const result=res.rows[0];if(!result?.id)throw Error();
   list(old=>[result,...(old||[]).filter(x=>x.id!==result.id)]);create(false);retry.current.key='';await board(result);
  }catch{if(n===seq.current){setBusy(false);report('Could not confirm creation. Retry with the same details to avoid a duplicate.')}}
 }
 const tasks=<ProjectBoard startOnBoard rows={rows} busy={busy} open={args=>selected&&void board(selected,args)} change={()=>report('Edit this task in Frappe.')}
  run={space.project_orchestration===false?undefined:{workspace,project:selected?.id,open:openThread,agent:space.agent?{name:space.agent_name,avatar:space.agent_avatar}:undefined}}/>;
 const thread=selected?.id&&canChat?<ProjectThread roster={!!space.agent&&space.project_orchestration!==false} key={threadKey} workspace={workspace} project={selected.id} user={user} name={selected.title} agent={space.agent?space.agent_name||'Agent':''} privateRoom={selected.audience==='private'} draft={drafts.get(threadKey)!}/>:null;
 if(!creating&&!selected)return <ProjectLanding location={location.current} space={space} rows={projects} error={problem} reload={()=>again(n=>n+1)}
   create={()=>{report('');create(true)}} open={enter} inbox={inbox} team={team} notes={notes} schedules={schedules}
   linked={linked?()=>pick({id:'',title:space.projects?'Linked board':'HI Projects'}):undefined}/>;
 return <section className="native-catalog">
 {problem&&<p role="alert">{problem}</p>}
 {selected?<><div className="catalog-line project-route"><button onClick={back}><ArrowLeft/>{location.current.mode==='Suggested'?'Projects':location.current.mode}</button><strong>{selected.title}</strong><small>{selected.audience==='private'?'Only you':selected.id?'Workspace':'Linked source'}</small></div>
 {!selected.id?linked:<>
  <nav className="project-destinations" aria-label="Project views">
   {([['Conversation','Discussion',canChat],['Board','Kanban',true],['Orchestrator','Orchestrator',space.project_orchestration!==false],['Files','Files',space.drafts]] as const).map(([id,label,enabled])=>enabled&&<button type="button" key={id} aria-pressed={destination===id} onClick={()=>enter(selected,id)}>{label}</button>)}
  </nav>
  {destination==='Conversation'?thread:destination==='Board'?rows.length?tasks:busy?<p role="status">Loading board…</p>:<button onClick={()=>enter(selected,'Board')}>Reload board</button>:
   destination==='Files'&&space.drafts?<section className="project-drafts"><Drafts key={selected.id} space={space} cache={editors} initialFile={fileId} project={selected.id} hidden={hidden} onOpenChange={onOpenChange}/></section>:
   destination==='Orchestrator'&&space.project_orchestration!==false?<WorkspaceRoom initialView="Orchestrator" key={selected.id} workspace={workspace} project={selected.id} allowDiscussion={canChat} threadPanel={thread||<></>} board={null} openTask={task=>enter(selected,'Board',undefined,task)} openThread={openThread}/>:null}
 </>}</>:
 creating?<form onSubmit={submit}><h2>New project</h2><label>Project name<input autoFocus name="title" maxLength={140} required/></label><label>Who can see it?<select name="audience"><option value="private">Only me</option><option value="workspace">Members of {space.name}</option></select></label><label>Starting tasks<textarea name="tasks" placeholder="One task per line" rows={5}/></label><div className="catalog-line"><button type="button" onClick={back} disabled={busy}>Cancel</button><button className="primary" disabled={busy}>Create project</button></div></form>:
 null}
 </section>
}
