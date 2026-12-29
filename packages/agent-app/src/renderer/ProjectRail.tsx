import React from 'react';
import {BookOpen,Inbox,SquarePen,Search,Zap,FolderKanban,Settings,Puzzle,UserRound,PanelLeft,ScrollText} from 'lucide-react';
import {openHub} from './hubStore';
import {openNewChat} from './newChatDraft';
import {openSpotlightSearch} from './components/SpotlightSearch';
import {openMemoryScreen,activeChat,openProjectsScreen,openAutomationsScreen,openAppSettings,openProvidersTab,openPluginsScreen,setNavHidden} from './store';
import {isWebHost} from './webHost';
export function ProjectRail(){
 const tools=[
 ['Show sidebar',PanelLeft,()=>setNavHidden(false)],['Inbox',Inbox,()=>openHub('inbox')],
 ['New chat',SquarePen,()=>openNewChat()],['Search chats',Search,openSpotlightSearch],
 ['Memory',BookOpen,()=>openMemoryScreen(activeChat()?.folderId)],['Automations',Zap,openAutomationsScreen],
 ['Projects',FolderKanban,openProjectsScreen],['Ledger',ScrollText,()=>openHub('ledger')],
 ['Settings',Settings,()=>openAppSettings()],['Skills & plugins',Puzzle,()=>openPluginsScreen('skills')],
 ['Accounts & providers',UserRound,()=>isWebHost()?openAppSettings('server'):openProvidersTab()]
 ] as const;
 return <div className="project-rail">{tools.map(([title,Icon,run])=>isWebHost()&&title==='Skills & plugins'?null:
 <button type="button" key={title} title={title} aria-label={title} onClick={()=>run()}><Icon size={17}/></button>)}</div>;
}
