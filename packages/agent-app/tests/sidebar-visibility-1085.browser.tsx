/** #1085 isolated review page: the real sidebar with fixture chats only. ?theme=dark&hide=folders,chats&open=1&w=260 */
import React from 'react';
import {createRoot} from 'react-dom/client';
import {generateChatTitle} from '../src/runtime/chat-title';
import {applyThemeTokens,MUSTER_DARK,MUSTER_LIGHT} from '../src/shared/theme';
import '../src/renderer/styles.css';
const params=new URLSearchParams(location.search),dark=params.get('theme')==='dark';
document.documentElement.dataset.theme=dark?'dark':'light';applyThemeTokens(document.documentElement,dark?MUSTER_DARK:MUSTER_LIGHT);
if(params.has('reset'))localStorage.removeItem('muster.sidebar.visibility.v1:personal');
const hide=(params.get('hide')??'').split(',').filter(Boolean);
if(hide.length)localStorage.setItem('muster.sidebar.visibility.v1:personal',JSON.stringify({version:1,hidden:hide}));
const mk=(id:string,extra:any={})=>({id,title:'Release notes?',folderId:'alpha',status:'completed',updatedAt:new Date(Date.now()-3600000).toISOString(),pinned:false,archived:false,draft:'',model:'fixture',mode:'agent',...extra});
let chats=[mk('pin',{title:'Pinned checklist',pinned:true}),mk('a',{title:generateChatTitle('Why deploy?')}),mk('b'),mk('c'),mk('d',{folderId:'beta'}),mk('inproj',{title:'Project thread',projectId:'p'}),mk('plain',{title:'Planning',folderId:undefined})];
const listeners=new Set<(event:any)=>void>();
const snapshot=()=>({version:1,chats,folders:[{id:'alpha',name:'Alpha',path:'/Users/fixture/projects/alpha'},{id:'beta',name:'Beta',path:'/Users/fixture/projects/beta'}],projects:[{id:'p',name:'Launch',goal:'Ship it',folderIds:['alpha']}],activeChatId:'a'});
window.muster={subscribe(fn:any){listeners.add(fn);return()=>{listeners.delete(fn);};},async invoke(command:string,input:any){
  if(command==='app.snapshot')return snapshot();
  if(command==='chat.timeline')return {items:[],revision:0};
  if(command==='chat.contextTelemetry')return {usedTokens:null,windowTokens:null,source:null,compacted:false,updatedAt:null};
  if(command==='chat.defaults')return {providerId:'fixture',model:'fixture',source:'runtime'};
  if(command==='providers.list')return [{id:'fixture',name:'Fixture',available:true,models:[{id:'fixture',name:'Fixture'}]}];
  if(command==='artifacts.sideChat.list')return {sideChats:[]};
  if(command==='checkout.leases')return {leases:[]};
  if(command==='processes.list')return {sessions:[]};
  if(command==='chat.create'){const chat=mk(`new-${chats.length}`,{title:'New chat',...input});chats=[...chats,chat];for(const fn of listeners)fn({type:'snapshot',snapshot:snapshot()});return chat;}
  if(command==='chat.send')return {runId:'fixture-run',replay:false};
  if(command==='plugins.list'||command==='plugins.inventory'||command==='skills.list'||command==='files.list')return [];
  if(command==='files.search')return {entries:[],truncated:false};
  return undefined;
}};
const store=await import('../src/renderer/store');
const {Sidebar}=await import('../src/renderer/components/Sidebar');
await store.boot();await store.selectChat('a');
const w=Number(params.get('w')??260);
function Page(){return <div className="app" style={{display:'flex',height:'100vh'}}><nav className="nav" aria-label="Chats and folders" style={{width:w}}><div className="nav-content" style={{width:w-16}}><div className="nav-chats"><Sidebar/></div></div></nav></div>;}
createRoot(document.getElementById('root')!).render(<Page/>);
if(params.get('open')){await new Promise(r=>setTimeout(r,400));(document.querySelector('.sidebar-visibility > button') as HTMLButtonElement)?.click();(document.querySelector('.sidebar-visibility [role=switch]') as HTMLElement)?.focus();}
