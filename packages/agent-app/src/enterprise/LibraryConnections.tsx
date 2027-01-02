import React,{useEffect,useRef,useState} from 'react';
import {startActiveInterval} from '../renderer/windowActivity';
import {CheckCircle2,DraftingCompass,ExternalLink,FolderClosed,GitPullRequest,LockKeyhole,Mail,MessageCircle,RefreshCw} from 'lucide-react';
import type {Result,Space} from '../main/enterprise/session';

const apps={
  gmail:{name:'Gmail',icon:Mail,provider:'Google',about:'Search your mail from chats. Read-only.',featured:true},
  outlook:{name:'Outlook',icon:Mail,provider:'Microsoft 365',about:'Search your linked Microsoft 365 inbox.',featured:true},
  email:{name:'Work email',icon:Mail,provider:'Frappe',about:'Use your existing work mailbox. Only your own received messages are available.',featured:true},
  drive:{name:'Google Drive',icon:FolderClosed,provider:'Google',about:'Find files by name. File contents stay in Drive.',featured:true},
  atlassian:{name:'Atlassian',icon:CheckCircle2,provider:'Atlassian',about:'Search Jira issues and Confluence pages in your project.',featured:false},
  whatsapp:{name:'WhatsApp',icon:MessageCircle,provider:'WhatsApp',about:'Read messages from assigned groups. Your organisation handles the connection.',featured:false},
  github:{name:'GitHub',icon:GitPullRequest,provider:'GitHub',about:'Search issues and pull requests in the assigned repository.',featured:false},
  autodesk:{name:'Autodesk Docs',icon:DraftingCompass,provider:'Autodesk',about:'Find AutoCAD drawings in your assigned folder.',featured:false},
  gchat:{name:'Google Chat',icon:MessageCircle,provider:'Google',about:'Let your agent read new messages in your spaces.',featured:false},
  mattermost:{name:'Mattermost',icon:MessageCircle,provider:'Mattermost',about:'Read threads and reply from Inbox.',featured:false},
};
type App=keyof typeof apps;
type Phase='idle'|'opening'|'waiting'|'checking'|'confirm'|'removing';
type Problem=''|'cancelled'|'expired'|'denied'|'failed'|'pending';

const approved=(space:Space,app:App)=>!!(space as unknown as Record<string,unknown>)[app];
export function libraryApps(space:Space|undefined,query:string){
  if(!space)return [];
  const term=query.trim().toLowerCase();
  return (Object.keys(apps) as App[]).filter(app=>{
    const {name,provider,about,featured}=apps[app];
    if(!term)return featured||approved(space,app);
    if(!featured&&!approved(space,app))return false;
    return [name,provider,about,'connect app',app==='gmail'?'email':app==='drive'?'gdrive g drive':''].join(' ').toLowerCase().includes(term);
  });
}
const classify=(error:unknown):Problem=>{
  const text=String((error as {message?:unknown})?.message??error);
  if(/denied|forbidden|not permitted|permission|not allowed|403/i.test(text))return 'denied';
  if(/expired|sign in again|401/i.test(text))return 'expired';
  if(/cancel|ended/i.test(text))return 'cancelled';
  return 'failed';
};

type Props={space?:Space;user?:string;query:string};
export function LibraryConnections({space,user,query}:Props){
  const [rows,setRows]=useState<Result['rows']|null|undefined>(undefined);
  const live=useRef(0);
  const ready=!!space&&!!user;
  async function load(){
    if(!space||!user)return undefined;
    if(!Object.keys(apps).some(k=>approved(space,k as App))){setRows([]);return [];}
    const current=++live.current;
    try{
      const value=(await window.entry.run('connections',{workspace:space.id})) as Result;
      if(current!==live.current)return undefined;
      setRows(value.rows);
      return value.rows;
    }catch{
      if(current===live.current)setRows(null);
      return undefined;
    }
  }
  useEffect(()=>{setRows(undefined);void load();return ()=>{live.current++;};},[space?.id,user]);
  const shown=libraryApps(space,query);
  if(!ready||!shown.length)return null;
  return <section className="library-apps" aria-labelledby="library-apps-title">
    <h3 id="library-apps-title">Apps</h3>
    <p>Sign in once with each app. Only you can use your connections here.</p>
    {rows===null&&<p role="status">Couldn’t load app status. <button type="button" className="library-app-link" onClick={()=>void load()}>Try again</button></p>}
    <div className="library-app-list">{shown.map(app=>{
      const entries=rows?.filter(row=>row.service===app)??[];
      const accounts=app==='gmail'&&entries.length?entries:[entries[0]];
      return accounts.map(report=>
        <AppRow key={JSON.stringify([space.id,user,app,report?.account,report?.account==='new'?entries.length:0])}
          app={app} space={space} usable={approved(space,app)} report={report}
          loading={rows===undefined} reload={load}/>);
    })}
    </div>
  </section>;
}

function AppRow({app,space,usable,report,loading,reload}:{app:App;space:Space;usable:boolean;report?:Record<string,string>;loading:boolean;reload:()=>Promise<Result['rows']|undefined>}){
  const {name:label,icon:Icon,provider,about}=apps[app];
  const grant=app==='gmail' && (report?.account==='new'||report?.address) ? report?.account : undefined;
  const name=grant==='new'?'Another Gmail account':grant && report?.address ? label+' · '+report.address : label;
  const match=(row:Record<string,string>)=>row.service===app && (!grant || row.account===grant);
  const [phase,setPhase]=useState<Phase>('idle');
  const [problem,setProblem]=useState<Problem>('');
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false;};},[]);
  const managed=app==='whatsapp';
  const connected=report?.connected==='yes';
  const expired=report?.connected==='expired'||problem==='expired';
  const denied=!usable||problem==='denied'||report?.connected==='denied';
  const busy=phase==='opening'||phase==='checking'||phase==='removing';
  async function confirm(after:'connect'|'disconnect'){
    setPhase('checking');
    const next=await reload();
    if(!alive.current)return;
    const now=next?.find(match)?.connected;
    if(!next){setPhase(after==='connect'?'waiting':'idle');setProblem('failed');return;}
    if(after==='connect'&&now!=='yes'){setPhase('waiting');setProblem(now==='expired'?'expired':now==='denied'?'denied':'pending');return;}
    if(after==='disconnect'&&now==='yes'){setPhase('idle');setProblem('failed');return;}
    setPhase('idle');setProblem('');
  }
  // Desktop sign-in returns via the system browser. Refresh on focus and poll only while waiting.
  useEffect(()=>{
    if(phase!=='waiting'||connected)return;
    let live=true,pending=false;
    const check=async()=>{
      if(!live||pending||document.hidden)return;
      pending=true;
      try{
        const next=await reload();
        if(live&&next?.some(r=>match(r)&&r.connected==='yes')){setProblem('');setPhase('idle');}
      }finally{pending=false;}
    };
    const stopInterval=startActiveInterval(check,3500,'visible');
    const end=setTimeout(()=>{if(live){setProblem('failed');setPhase('idle');}},120000);
    window.addEventListener('focus',check);
    return ()=>{live=false;stopInterval();clearTimeout(end);window.removeEventListener('focus',check);};
  },[phase,connected,app]);
  async function change(method:'connect'|'disconnect'){
    setProblem('');
    setPhase(method==='connect'?'opening':'removing');
    try{
      await window.entry.run(method,{workspace:space.id,service:app,...(grant?{account:grant}:{})});
    }catch(error){
      if(!alive.current)return;
      setPhase('idle');setProblem(classify(error));
      return;
    }
    if(alive.current)await confirm(method);
  }
  const status=managed&&connected?'Managed by your organisation':denied?'Needs admin setup':loading?'Checking…':phase==='opening'?'Opening sign-in…':phase==='checking'?'Checking connection…'
    :phase==='removing'?'Disconnecting…':connected?'Connected':expired?'Access expired':phase==='waiting'?'Waiting for approval':'Not connected';
  // Granted here but waiting on the provider's sign-in setup: name that step instead of asking to enable it again.
  const setup=!usable&&!!space.needs_setup?.includes(app);
  const message=setup
    ?`${label} is turned on for this workspace, but ${provider} sign-in isn’t set up yet. Ask your administrator to finish the ${provider} setup in Frappe.`
    :denied
    ?`Ask your administrator to enable ${name} for this workspace.`
    :problem==='cancelled'?'Sign-in was cancelled. Connect again when you’re ready.'
    :expired?`Your ${provider} access expired. Connect again to keep using ${name}.`
    :problem==='pending'?`Finish signing in with ${provider}. This screen will update automatically.`
    :problem==='failed'?(connected?'Couldn’t confirm the change. Check again.':'Couldn’t connect. Check your browser and try again.')
    :phase==='waiting'?`Approve access in your browser with ${provider}, then check the connection.`:'';
  const account=connected&&!grant?(report?.account||report?.email):'';
  return <article className="library-app" data-service={app} aria-label={name} data-state={denied?'denied':connected?'connected':'idle'}>
    <i><Icon aria-hidden/></i>
    <div className="library-app-text">
      <strong>{name}</strong>
      <small>{about}</small>
      <em role="status" aria-live="polite" data-ready={connected&&!busy}>
        {denied?<LockKeyhole aria-hidden/>:connected&&!busy?<CheckCircle2 aria-hidden/>:null}{status}{account?' · '+account:''}
      </em>
      {message&&<p className="library-app-note">{message}</p>}
      {phase==='confirm'&&<p className="library-app-note">Disconnect {name}? You’ll need to approve access again to reconnect.</p>}
    </div>
    {!managed&&!denied&&!loading&&!(connected&&(app==='email'||app==='outlook'))&&<div className="library-app-actions">
      {phase==='confirm'
        ?<><button type="button" className="library-app-link" onClick={()=>setPhase('idle')}>Keep</button>
          <button type="button" className="disconnect" onClick={()=>void change('disconnect')}>Disconnect</button></>
        :connected&&!expired
          ?<button type="button" className="library-app-link" disabled={busy} aria-label={'Disconnect '+name} onClick={()=>setPhase('confirm')}>Disconnect</button>
          :<>{phase==='waiting'&&<button type="button" className="library-app-link" disabled={busy} onClick={()=>void confirm('connect')}><RefreshCw aria-hidden/>Check</button>}
            <button type="button" className="plugins-primary" disabled={busy} aria-label={(expired||problem?'Reconnect ':'Connect ')+name}
              onClick={()=>void change('connect')}>{expired||problem?'Reconnect':'Connect'}<ExternalLink aria-hidden/></button></>}
    </div>}
  </article>;
}
