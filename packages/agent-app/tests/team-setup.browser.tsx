/** Isolated review page (#1077): the real Settings › Server setup against a fixture server. No live data. */
import React from 'react';
import {createRoot} from 'react-dom/client';
import {applyThemeTokens,MUSTER_DARK,MUSTER_LIGHT} from '../src/shared/theme';
import '../src/renderer/styles.css';
import '../src/renderer/components/preferences-screen.css';
const params=new URLSearchParams(location.search),dark=params.get('theme')==='dark',state=params.get('state')??'ready';
document.documentElement.dataset.theme=dark?'dark':'light';applyThemeTokens(document.documentElement,dark?MUSTER_DARK:MUSTER_LIGHT);
localStorage.clear();
const team=[{id:'p1',name:'Finance',role:'owner',canManage:true,members:[{userId:'u1',username:'ana',displayName:'Ana',role:'owner',status:'active'},{userId:'u2',username:'raj',displayName:'Raj',role:'editor',status:'active'}],invites:[]}];
(window as any).muster={host:'web',subscribe:()=>()=>{},async invoke(command:string){
  if(command==='providers.list')return [{id:'fixture',name:'Fixture',available:state!=='noprovider',models:[{id:'m',name:'Model'}]}];
  if(command==='settings.get')return {values:{}};
  return undefined;
}};
(window as any).musterServer={ready:Promise.resolve(),info:()=>({user:{id:'u1',username:'ana',displayName:'Ana',role:'admin',status:'active'},server:{version:'1',name:'Acme'}}),signOut:async()=>{},
  async invoke(command:string){
    if(command==='server.me')return {...(window as any).musterServer.info(),via:'session'};
    if(command==='server.mcp.status')return {enabled:true,canManage:true};
    if(command==='server.mcp.definitions')return [{id:'notes',name:'Notes',workspaces:['p1']}];
    if(command==='server.mcp.connections')return [{id:'notes',name:'Notes',connected:true}];
    if(command==='server.teamPolicy.get')return state==='nopolicy'?Promise.reject(new Error('x')):{personalAgents:true,showModelControls:false,canManage:state!=='readonly'};
    if(command==='server.projects.mine'){if(state==='unavailable')throw new Error('x');return state==='empty'?[]:team;}
    if(command==='server.memory.get')return {engine:'local',locked:false,account:null,effective:'local'};
    if(command==='server.users.list')return [{id:'u1',username:'ana',displayName:'Ana',role:'admin',status:'active',activeSessions:1,projects:[]}];
    if(command==='server.access.list')return {projects:[],access:[]};
    if(command==='server.cost'){const t={key:'t',label:'Total',turns:0,inputTokens:0,outputTokens:0,costUsd:0,unpricedTurns:0};return {lines:[],totals:t,ledger:{ok:true,entries:0}};}
    return [];
  }};
const {ServerSettings}=await import('../src/renderer/components/settings/ServerSettings');
createRoot(document.getElementById('root')!).render(<div className="preferences-screen" style={{maxWidth:820,margin:'0 auto',padding:16}}><div className="settings-pane" data-section="server"><ServerSettings/></div></div>);
const errs:string[]=[];window.addEventListener('error',e=>errs.push(String(e.error?.stack||e.message).slice(0,500)));
for(let i=0;i<200&&(!document.querySelector('[data-setup-step]')||document.querySelector('[data-state="loading"]'));i++)await new Promise(r=>setTimeout(r,50));
await new Promise(r=>setTimeout(r,300));
(globalThis as any).testResult={ok:document.querySelectorAll('[data-setup-step]').length===4,steps:document.querySelectorAll('[data-setup-step]').length,errs,text:document.body.textContent?.slice(0,160)};
