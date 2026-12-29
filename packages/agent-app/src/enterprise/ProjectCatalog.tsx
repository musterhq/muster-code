import {Drafts,type DraftSession} from './Drafts';
import React,{useEffect,useRef,useState} from 'react';
import {ArrowLeft,Folder,Plus,ChevronRight,Search} from 'lucide-react';
import {WorkspaceRoom} from './WorkspaceRoom';
import {ProjectBoard} from './ProjectBoard';
import type {Space,Result} from '../main/enterprise/session';
import './project-catalog.css';
type Row=Record<string,string>;
export function ProjectCatalog({space,editors,hidden,onOpenChange,linked,openThread,refresh,initialTask}:{space:Space;editors:Map<string,DraftSession>;hidden:boolean;onOpenChange:(v:boolean)=>void;linked?:React.ReactNode;openThread:(chat:string)=>void;refresh:number;initialTask?:string}){
 const [projects,list]=useState<Row[]>(),[selected,pick]=useState<Row>(),[rows,setRows]=useState<Row[]>([]),[busy,setBusy]=useState(false);
 const [creating,create]=useState(false),[problem,report]=useState(''),[query,search]=useState(''),seq=useRef(0),retry=useRef({key:'',request_id:''});
 const workspace=space.id;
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
  if(selected){if(selected.id)void board(selected);return}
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
 },[workspace,refresh]);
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
 const tasks=<ProjectBoard rows={rows} busy={busy} open={args=>selected&&void board(selected,args)} change={()=>report('Edit this task in Frappe.')}
  run={space.project_orchestration===false?undefined:{workspace,project:selected?.id,open:openThread,agent:space.agent?{name:space.agent_name,avatar:space.agent_avatar}:undefined}}/>;
 if(files&&selected?.id&&space.drafts)return <section className="project-drafts">{<button type="button" className="return-project" onClick={()=>showFiles(false)}><ArrowLeft/>{selected.title}</button>}<Drafts key={selected.id} space={space} cache={editors} project={selected.id} hidden={hidden} onOpenChange={onOpenChange}/></section>;
 return <section className="native-catalog">
 {problem&&<p role="alert">{problem}</p>}
 {selected?<><div className="catalog-line"><button onClick={back}><ArrowLeft/>Projects</button><strong>{selected.title}</strong>{space.drafts&&selected.id&&<button onClick={()=>showFiles(!files)}>{files?'Board':'My project files'}</button>}<small>{selected.audience==='private'?'Only you':selected.id?'Workspace':'Linked source'}</small></div>
 {!selected.id?linked:rows.length?space.project_orchestration===false?tasks:
 <WorkspaceRoom key={selected.id} workspace={workspace} project={selected.id} allowDiscussion={space.project_discussion!==false} board={tasks} openTask={task=>void board(selected,{task})} openThread={openThread}/>:busy&&<p role="status">Loading board…</p>}</>:
 creating?<form onSubmit={submit}><h2>New project</h2><label>Project name<input autoFocus name="title" maxLength={140} required/></label><label>Who can see it?<select name="audience"><option value="private">Only me</option><option value="workspace">Members of {space.name}</option></select></label><label>Starting tasks<textarea name="tasks" placeholder="One task per line" rows={5}/></label><div className="catalog-line"><button type="button" onClick={back} disabled={busy}>Cancel</button><button className="primary" disabled={busy}>Create project</button></div></form>:
 <><div className="catalog-line"><Search/><input type="search" placeholder="Search projects" aria-label="Search projects" value={query} onChange={e=>search(e.target.value)}/>{space.project_creation&&<button className="primary" onClick={()=>create(true)}><Plus/>Create project</button>}</div>
 {projects?.filter(x=>x.title.toLowerCase().includes(query.trim().toLowerCase())).map(x=><button key={x.id} className="catalog-item" onClick={()=>void board(x)}><Folder/>{x.title}<small>{x.audience==='private'?'Only you':'Workspace'}</small><ChevronRight/></button>)}
 {projects&&!projects.length&&<p>No native projects yet. {space.project_creation?'Create your first project.':'Project creation is managed in Frappe.'}</p>}
 {linked&&!projects?.some(x=>x.linked==='1')&&<button className="catalog-item" onClick={()=>pick({id:'',title:space.projects?'Linked board':'HI Projects'})}><Folder/>{space.projects?'Linked board':'HI Projects'}<small>External source</small><ChevronRight/></button>}</>}
 </section>
}
