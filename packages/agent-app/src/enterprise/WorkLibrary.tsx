import { device } from '../shared/device-noun.ts';
import React,{useLayoutEffect,useRef,useState} from 'react';
import {ArrowLeft,BookOpen,Boxes,CheckCircle2,ClipboardList,FilePenLine,FolderOpen,Globe,Layers,Monitor,RefreshCw,Search,Workflow} from 'lucide-react';
import {workLabel} from './preferences';
import type {Result,Space} from '../main/enterprise/session';
import {LibraryConnections,libraryApps} from './LibraryConnections';
import '../renderer/components/plugins-screen.css';
import './WorkLibrary.css';

type Row=Result['rows'][number];
type Props={
  labels?:Record<string,string>;
  space?:Space; user?:string;
  name:string; tools?:Row[]|null; library?:Result; browser:boolean; computer:boolean;
  editable:boolean; hasContext:boolean; close:()=>void; refresh:()=>void;
  useTool:(name:string)=>void; useSkill:(kind:'skill'|'plugin'|'assigned',id?:string)=>void;
  useDevice:(mode:'browser'|'computer')=>void;
};
const title=(name:string)=>name.split('__').at(-1)!.replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
export function WorkLibrary(props:Props){
  const {name,library,tools,labels}=props;
  const heading=workLabel(labels,'skills','Skills & plugins');
  const searchName=heading==='Skills & plugins'?'Search plugins and skills':'Search '+heading;
  const category=(kind:string)=>kind==='Skills'?workLabel(labels,'skills',kind):kind;
  const dialog=useRef<HTMLDialogElement>(null);
  const [query,search]=useState('');
  const [filter,setFilter]=useState('All');
  const [picked,select]=useState('');
  const [personal,local]=useState(false);
  const field=useRef<HTMLInputElement>(null);
  useLayoutEffect(()=>{
    const d=dialog.current!;
    d.showModal();
    field.current?.focus();
    return ()=>d.close();
  },[]);
  const cards:{id:string;title:string;kind:string;description:string;note:string;icon:typeof Workflow;run:()=>void;blocked?:string}[]=[];
  if(personal){
    if(library?.personal_skills)cards.push({id:'personal',title:'Personal skill',kind:'Skills',description:'Choose a Markdown instruction file on ' + device().lower + '.',note:'Review before sending',icon:BookOpen,run:()=>props.useSkill('skill')});
    if(library?.personal_plugins)cards.push({id:'plugin',title:'Plugin skill',kind:'Plugins',description:'Choose a plugin’s Markdown instructions. Scripts and linked accounts stay on your device.',note:'Instructions only',icon:FolderOpen,run:()=>props.useSkill('plugin')});
  }else{
    for(const skill of library?.rows??[])cards.push({id:'skill:'+skill.id,title:skill.name,kind:'Skills',description:skill.description||'Use this assigned skill in a private chat.',note:'Workspace skill',icon:BookOpen,run:()=>props.useSkill('assigned',skill.id)});
    for(const tool of tools??[]){
      const write=tool.confirmation==='yes';
      cards.push({id:'tool:'+tool.name,title:title(tool.name),kind:'Plugins',description:tool.description,note:write?'Inbox approval':'Read only',
        icon:write?FilePenLine:tool.name.includes('tasks')?ClipboardList:tool.name.includes('requirements')?Layers:Workflow,
        blocked:props.hasContext?'Remove attachments or record context first.':write&&!props.editable?'Choose Ask for approval or higher in the chat’s access menu.':undefined,
        run:()=>props.useTool(tool.name)});
    }
    if(props.browser)cards.push({id:'web',title:'Browser use',kind:'Plugins',description:'Open websites, search and review visible page text with your agent.',note:'Workspace browser',icon:Globe,run:()=>props.useDevice('browser')});
    if(props.computer)cards.push({id:'computer',title:'Computer use',kind:'Plugins',description:'Work in an open, supported app on ' + device().lower + '. Review each action before it runs.',note:'Full access required',icon:Monitor,run:()=>props.useDevice('computer')});
  }
  const shown=cards.filter(c=>(filter==='All'||c.kind===filter)&&[c.title,c.description,c.note].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const item=cards.find(c=>c.id===picked);
  const showApps=!personal&&filter!=='Skills'&&!!props.space&&!!props.user;
  const appCount=showApps?libraryApps(props.space,query).length:0;
  const leave=()=>item?select(''):props.close();
  const toggle=(person:boolean)=>{local(person);search('');select('');setFilter('All');};
  return <dialog ref={dialog} className="work-library settings-screen plugins-screen" aria-label={heading}
    onCancel={event=>{event.preventDefault();if(query&&!item)search('');else leave();}}>
    <header className="settings-topbar">
      <button className="settings-back" onClick={leave}><ArrowLeft/>{item?'Back':'Back to app'}</button>
      <span className="plugins-topbar-title">{heading}</span>
      <button title="Refresh" aria-label={'Refresh '+workLabel(labels,'skills','skills')} className="plugins-refresh" onClick={()=>{select('');props.refresh();}}><RefreshCw/></button>
    </header>
    {!item&&<div className="plugins-toolbar">
      <div className="plugins-view-tabs" aria-label="Sources">
        <button className={!personal?'is-active':''} aria-pressed={!personal} onClick={()=>toggle(false)}><Boxes/>{workLabel(labels,'workspace','Workspace')}</button>
        {(library?.personal_skills||library?.personal_plugins)&&<button className={personal?'is-active':''} aria-pressed={personal} onClick={()=>toggle(true)}>Personal</button>}
      </div>
      <label className="plugins-search-row"><Search/><input ref={field} className="plugins-search" type="search" placeholder={searchName} aria-label={searchName} value={query} onChange={e=>search(e.target.value)}/></label>
      <div className="plugins-categories" role="group" aria-label="Type">{['All','Plugins','Skills'].map(k=>
        <button key={k} className={'plugins-category'+(k===filter?' is-active':'')} aria-pressed={k===filter} onClick={()=>setFilter(k)}>{category(k)}</button>)}</div>
    </div>}
    <div className="work-library-content">
      {item?<section className="work-library-detail">
        <i><item.icon/></i><h2>{item.title}</h2><small>{name} · {item.note}</small>
        <p>{item.description}</p>
        {item.blocked?<p role="status">{item.blocked}</p>:<button className="plugins-primary" onClick={()=>{props.close();item.run();}}>Use in chat</button>}
      </section>:<>
        <h2>{personal?'On ' + device().lower:name}</h2>
        {!personal&&<p>Choose a skill or tool to use in a private chat. Your administrator controls access in Frappe.</p>}
        {tools===null&&!personal&&<p role="status">Workspace tools couldn’t load. Refresh or ask your administrator to check access.</p>}
        <div className="plugins-grid">{shown.map(c=><button key={c.id} className="plugins-card" onClick={()=>select(c.id)}>
          <i><c.icon/></i><span className="plugins-card-text"><strong>{c.title}</strong><small>{c.description}</small><em>{c.note}</em></span>
          <CheckCircle2 className="work-grant" aria-label="Available"/>
        </button>)}</div>
        {showApps&&<LibraryConnections space={props.space} user={props.user} query={query}/>}
        {!shown.length&&!appCount&&<div className="plugins-empty" role="status"><strong>{query?'No matches':tools===undefined?'Loading…':'Nothing assigned here'}</strong>
          <p>{query?'Try a different search.':'Your administrator can assign skills to this workspace, your group or just you.'}</p></div>}
      </>}
    </div>
  </dialog>;
}
