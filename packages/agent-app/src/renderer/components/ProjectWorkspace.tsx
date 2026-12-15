import React,{useState} from 'react';
import {Container,GitCompare,Globe,SquareTerminal,MessageCircle} from 'lucide-react';
import type {MusterProjectContext} from './ProjectPage';
import {activeChat,activateTab,createChat,getState,openComputerTab,openGitTab,openTab} from '../store';
import {requestTerminal} from '../processSummary';

export const toolsForProject=[['Code review',GitCompare],['Test browser',Globe],['Sandbox',Container],['Terminal',SquareTerminal]] as const;
export function openProjectTool(label:string){
  const chat=activeChat();
  if(!chat?.projectId||chat.archived)return;
  const folder=getState().snapshot?.folders.find(f=>f.id===chat.folderId&&!f.missing);
  const project=getState().snapshot?.projects.find(p=>p.id===chat.projectId);
  if(!project||project.archived)return;
  if(label==='Sandbox')return openComputerTab({kind:'project',id:project.id},project.name);
  if(label==='Test browser'){
    const id='browser:test-'+project.id;
    if(getState().tabs.some(t=>t.id===id))return activateTab(id);
    return openTab({id,kind:'browser',title:'Test browser',browserProfileId:'test-'+project.id,url:'about:blank'});
  }
  if(!folder||!project.folderIds.includes(folder.id))return;
  if(label==='Code review')return openGitTab(folder.id,folder.name,'review');
  if(label==='Terminal'){
    requestTerminal(chat.id);
    openTab({id:'processes:'+chat.id,kind:'processes',chatId:chat.id,title:'Terminal',projectShell:true});
  }
}

export default function ProjectWorkspace({context}:{context:MusterProjectContext}){
  const {project,allFolders,chats}=context;
  const folders=allFolders.filter(f=>project.folderIds.includes(f.id)&&!f.missing);
  const folder=folders.find(f=>f.id===project.primaryFolderId)??folders[0];
  const matches=chats.filter(c=>c.projectId===project.id&&folders.some(f=>f.id===c.folderId)&&!c.archived);
  const [picked,pick]=useState(()=>matches.find(c=>c.id===activeChat()?.id)?.id??matches[0]?.id??'');
  const [busy,setBusy]=useState(false);
  const selected=matches.find(c=>c.id===picked);
  const launch=async(label:string)=>{
    if(busy||!folder)return;
    setBusy(true);
    try{
      const id=selected?.id??await createChat(folder.id,project.id);
      if(!id)return;
      if(selected)context.onOpenChat(id);
      else context.onLeave();
      if(activeChat()?.id===id)openProjectTool(label);
    }finally{setBusy(false);}
  };
  return <section className="pw-picker" aria-label="Open beside chat">
    <label><MessageCircle size={16}/>Open beside<select aria-label="Project conversation" disabled={busy} value={selected?.id??''} onChange={e=>pick(e.target.value)}>
      {matches.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}
      <option value="">New chat · {folder?.name??'Choose a folder first'}</option>
    </select></label>
    <div className="pw-tools">{toolsForProject.map(([name,Icon])=><button key={name} disabled={busy||!folder} onClick={()=>void launch(name)}><Icon size={16}/>{name}</button>)}</div>
  </section>;
}
