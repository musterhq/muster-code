import React,{useEffect,useRef,useState} from 'react';
import {Columns3,Bell,ChevronRight,FileSpreadsheet,FileText,Folder,LayoutGrid,List,MessageCircle,NotebookPen,Plus,Presentation,Search,Workflow,ArrowUpRight,FolderPlus,Files,RefreshCw,LockKeyhole} from 'lucide-react';
import type {Result,Space} from '../main/enterprise/session';
import {ProjectCover} from '../project-studio/ProjectCover';
import './project-landing.css';
type Row=Record<string,string>;
type Summary={tasks:Row[];files:Row[];more:boolean;failed?:boolean};
export type Destination='Board'|'Orchestrator'|'Conversation'|'Files';
type Props={location:{mode:string;query:string;grid:boolean};space:Space;rows?:Row[];create:()=>void;open:(p:Row,tab:Destination,file?:string,task?:string)=>void;linked?:()=>void;inbox?:()=>void;team?:()=>void;notes?:()=>void;schedules:React.ReactNode;reload:()=>void;error:string};
const iconFor=(kind:string)=>kind==='sheet'?FileSpreadsheet:kind==='slides'?Presentation:FileText;
export function ProjectLanding({location,space,rows,open,linked,create,inbox,team,notes,schedules,reload,error}:Props){
 const [mode,set]=useState(location.mode),[grid,layout]=useState(location.grid),[query,search]=useState(location.query),[menu,toggle]=useState(false);
 const [summaries,store]=useState<Record<string,Summary>>({}),[limit,more]=useState(6),[pick,choose]=useState<Destination>();
 useEffect(()=>{Object.assign(location,{mode,grid,query})},[location,mode,grid,query]);
 const menuBox=useRef<HTMLDivElement>(null);
 useEffect(()=>{function dismiss(e:PointerEvent){if(!menuBox.current?.contains(e.target as Node))toggle(false)}
 document.addEventListener('pointerdown',dismiss);return()=>document.removeEventListener('pointerdown',dismiss)},[]);
 useEffect(()=>{
  let live=true;
  store({});
  const queue=rows?.slice(0,limit)||[];
  async function get(){
   while(live&&queue.length){
    const item=queue.shift()!,args={workspace:space.id,project:item.id};
    try{
     const [board,docs]=await Promise.all([window.entry.run('project',args) as Promise<Result>,space.drafts?window.entry.run('drafts',args) as Promise<Result>:null]);
     if(board.rows[0]?.id!==item.id)throw Error();
     if(live)store(old=>({...old,[item.id]:{tasks:board.rows.slice(1),files:docs?.rows||[],more:board.rows[0].truncated==='1'}}));
    }catch{if(live)store(old=>({...old,[item.id]:{tasks:[],files:[],more:false,failed:true}}))}
   }
  }
  void get();void get();return()=>{live=false};
 },[rows,space.id,space.drafts,limit]);
 const match=(...values:string[])=>values.join(' ').toLowerCase().includes(query.trim().toLowerCase());
 const list=(rows||[]).filter(x=>match(x.title)),visible=mode==='Suggested'?list.slice(0,3):list;
 const docs=(rows||[]).flatMap(p=>(summaries[p.id]?.files||[]).filter(f=>match(p.title,f.title)).map(f=>({p,f}))).sort((a,b)=>b.f.updated.localeCompare(a.f.updated));
 const filters=['Suggested','All projects','Tasks',...(space.project_discussion!==false?['Discussions']:[]),...(space.drafts?['Files']:[]),'Automations'];
 const route=(tab:string)=>{choose(undefined);set(tab)};
 const enter=(dest:Destination)=>{toggle(false);if(list.length===1)open(list[0],dest);else choose(dest)};
 const loading=rows?.slice(0,limit).some(p=>!summaries[p.id]);
 return <section className="project-landing" aria-label="Project home">
 <div className="pl-top"><h1>Projects</h1><label><Search/><input type="search" value={query} placeholder="Search" aria-label="Search projects" onChange={e=>search(e.target.value)}/></label>
 <div ref={menuBox} className="pl-trigger" onKeyDown={e=>{if(e.key==='Escape')toggle(false)}}>
 <button type="button" className="pl-create" onClick={()=>toggle(!menu)} aria-expanded={menu}><Plus/>Create</button>
 {menu&&<div className="pl-options">
 {space.project_creation&&<button onClick={create}><FolderPlus/>Project</button>}
 {space.drafts&&<button disabled={!rows?.length} onClick={()=>enter('Files')}><Files/>Project draft</button>}
 {notes&&<button onClick={notes}><NotebookPen/>Private note</button>}
 {team&&<button onClick={team}><MessageCircle/>Workspace chat</button>}
 <button onClick={()=>{toggle(false);route('Automations')}}><Workflow/>Automation</button>
 </div>}</div>
 {inbox&&<button type="button" title="Notifications" aria-label="Notifications" onClick={inbox}><Bell/></button>}</div>
 <div className="pl-tabs">{filters.map(t=><button key={t} aria-pressed={!pick&&t===mode} onClick={()=>route(t)}>{t}</button>)}
 <span/>{(mode==='Suggested'||mode==='All projects')&&<><button title="Grid view" aria-label="Grid view" aria-pressed={grid} onClick={()=>layout(true)}><LayoutGrid/></button><button title="List view" aria-label="List view" aria-pressed={!grid} onClick={()=>layout(false)}><List/></button></>}</div>
 {error&&<p role="alert">{error} <button onClick={reload}><RefreshCw/>Retry</button></p>}
 {pick?<><h2>Choose a project</h2>{list.map(p=><button className="pl-item" key={p.id} onClick={()=>open(p,pick)}><Folder/>{p.title}<ChevronRight/></button>)}<button onClick={()=>choose(undefined)}>Cancel</button></>:
 mode==='Automations'?<div className="pl-schedules"><h2>Workspace automations</h2>{schedules}</div>:<>
 {['Suggested','All projects'].includes(mode)&&<>
 <div className="pl-title"><h2>{mode==='Suggested'?'Continue working':'All projects'}</h2>{mode==='Suggested'&&<button onClick={()=>set('All projects')}>All projects<ChevronRight/></button>}</div>
 <div className={grid?'pl-cards':'pl-list'}>{visible.map(p=>{
 const info=summaries[p.id],closed=info?.tasks.filter(t=>['Completed','Cancelled'].includes(t.status)).length||0;
 const label=info?.tasks.some(t=>t.status==='Ready for review')?'Needs review':info?.tasks.some(t=>t.status==='Blocked')?'Blocked':info?.tasks.length&&!info.more&&closed===info.tasks.length?'Completed':info?.tasks.some(t=>t.status==='Working')?'Working':p.audience==='private'?'Only you':'Workspace';
 return <div key={p.id} className="project-tile"><button className="pl-card" onClick={()=>open(p,space.project_discussion===false?'Board':'Conversation')}>
 {grid?<span className="pl-cover"><ProjectCover title={p.title} id={p.id}/><small><i/>{label}</small></span>:<Folder/>}
 <span className="pl-caption"><strong>{p.title}</strong><small>{info?.failed?'Open to retry':info?closed+' of '+info.tasks.length+(info.more?'+':'')+(info.tasks.length===1?' task':' tasks')+(space.drafts?' · '+info.files.length+(info.files.length===1?' file':' files'):''):'Open project'}</small></span>
 </button><button type="button" className="pl-kanban" aria-label={'Kanban · '+p.title} title={'Open Kanban for '+p.title} onClick={()=>open(p,'Board')}><Columns3/>Kanban</button></div>})}</div>
 {rows&&!visible.length&&<p className="pl-muted">{query?'No matching projects.':space.project_creation?'Create a project to get started.':'Project creation is managed in Frappe.'}</p>}</>}
 {mode==='Tasks'&&<><h2>Tasks</h2>{list.length===0&&query&&<p>Searching tasks in loaded projects</p>}{rows?.flatMap(p=>(summaries[p.id]?.tasks||[]).filter(t=>match(p.title,t.title)).map(t=><button className="pl-item" key={p.id+t.id} onClick={()=>open(p,'Board',undefined,t.id)}><span>{t.title}</span><small>{p.title}</small><small>{t.status}</small><ArrowUpRight/></button>))}{rows?.filter(p=>summaries[p.id]?.more).map(p=><button key={p.id} onClick={()=>open(p,'Board')}>See all tasks in {p.title}</button>)}</>}
 {mode==='Discussions'&&<><h2>Project discussions</h2>{list.map(p=><button className="pl-item" key={p.id} onClick={()=>open(p,'Conversation')}><MessageCircle/>{p.title}<ChevronRight/></button>)}{team&&<button className="pl-item" onClick={team}><MessageCircle/>Workspace chat<small>Shared with workspace members</small></button>}</>}
 {space.drafts&&(mode==='Suggested'||mode==='Files')&&<><div className="pl-title"><h2>{mode==='Suggested'?'Recent files':'My project files'}</h2>{mode==='Suggested'&&<button onClick={()=>set('Files')}>View all<ChevronRight/></button>}</div>
 {docs.length>0?<><div className="pl-file headings"><span>Name</span><span>Project</span><span>Last edited</span><span/></div>{docs.slice(0,mode==='Suggested'?6:undefined).map(({p,f})=>{const Icon=iconFor(f.kind);return <button className="pl-file" key={f.id} onClick={()=>open(p,'Files',f.id)}><span><Icon/>{f.title}</span><small>{p.title}</small><small>{f.updated.slice(0,16)}</small><ArrowUpRight/></button>})}</>:<p className="pl-muted">{loading?'Loading files…':'No matching project files.'}</p>}</>}
 {!!rows&&rows.length>limit&&<button onClick={()=>more(limit+6)}>Load more project details</button>}
 {linked&&!rows?.some(p=>p.linked==='1')&&<><h2>Connected boards</h2><button className="pl-item" onClick={linked}><Folder/>{space.projects?'Linked board':'HI Projects'}<small>External source</small><ChevronRight/></button></>}
 </>}</section>
}
