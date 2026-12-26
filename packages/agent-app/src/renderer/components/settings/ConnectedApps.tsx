import React, {useEffect, useRef, useState} from 'react';
import {Link2} from 'lucide-react';
import type {ServerBridge, ServerUser} from '../../webHost';

type Project = {id:string; name:string; role:string};
type Definition = {id:string; name:string; workspaces:string[]};
type Connection = {id:string; name:string; connected:boolean};
type Status = {enabled:boolean; canManage:boolean};
type View = Status & {workspace:string; apps:Connection[]; definitions:Definition[]};
type Props = {server:ServerBridge; me:ServerUser; projects:Project[]|null; failed:boolean; reload:()=>void};
type Warning = {message:string; label:string; run:()=>void};

function secure(raw:string, endpoint=false) {
  try {
    const u=new URL(raw);
    return u.protocol==='https:' && !u.username && !u.password && !u.hash && !(endpoint && u.search);
  } catch { return false; }
}

export function ConnectedApps({server,me,projects,failed,reload}:Props) {
  const [callback]=useState(()=>new URLSearchParams(window.location?.search));
  const [selected,select]=useState(callback.get('mcp')==='connected'?callback.get('workspace')??'':'');
  const [notice,setNotice]=useState(callback.has('mcp') && callback.get('mcp')!=='connected'?'Sign-in failed. Choose a workspace and try again.':'');
  const [view,setView]=useState<View|null>(null);
  const [error,setError]=useState(false);
  const [editing,edit]=useState(false);
  const [warning,confirm]=useState<Warning|null>(null);
  const [busy,setBusy]=useState(false);
  const generation=useRef(0);
  const pending=useRef(false);
  const section=useRef<HTMLElement>(null);
  const writable=Array.isArray(projects)?projects.filter(p=>p.role==='owner'||p.role==='editor'):[];
  const workspace=writable.some(p=>p.id===selected)?selected:'';
  const admin=me.role==='admin'||me.role==='owner';

  useEffect(()=>{
    if(callback.has('mcp')){
      window.history.replaceState(window.history.state,'',window.location.pathname);
      section.current?.scrollIntoView?.({block:'center'});
    }
    const refresh=()=>{
      ++generation.current;
      setView(null); confirm(null); edit(false); reload();
    };
    const onFocus=()=>{
      if(!section.current?.querySelector('form')){refresh();return;}
      // Administrators often leave this window to copy their endpoint. Preserve
      // the draft only while the same authenticated administrator still owns it.
      const request=generation.current;
      void checkSession(request).catch(()=>{if(request===generation.current)refresh();});
    };
    window.addEventListener('focus',onFocus);
    window.addEventListener('muster:team-access',refresh);
    return ()=>{
      window.removeEventListener('focus',onFocus);
      window.removeEventListener('muster:team-access',refresh);
    };
  },[callback,reload,server,me.id,me.role]);

  function current(request:number) {
    const user=server.info().user;
    return request===generation.current && user?.id===me.id && user.role===me.role;
  }
  async function checkSession(request:number) {
    const {user,via}=await server.invoke<{user:ServerUser;via:string}>('server.me');
    if(!current(request)||user.id!==me.id||user.role!==me.role||via!=='session') throw Error();
  }
  useEffect(()=>{
    const request=++generation.current;
    setView(null);setError(false);confirm(null);edit(false);
    if(!projects||failed||(!admin&&!workspace&&!writable.length))return;
    async function load(){
      await checkSession(request);
      const status=await server.invoke<Status>('server.mcp.status');
      if(!current(request))return;
      const canManage=admin && status.canManage===true;
      const [apps,definitions]=await Promise.all([
        status.enabled&&workspace?server.invoke<Connection[]>('server.mcp.connections',{workspace}):[],
        status.enabled&&canManage?server.invoke<Definition[]>('server.mcp.definitions'):[]
      ]);
      if(current(request))setView({enabled:status.enabled,canManage,workspace,apps,definitions});
    }
    void load().catch(()=>{if(request===generation.current)setError(true);});
    return ()=>{++generation.current;};
  },[server,me.id,me.role,projects,failed,workspace]);

  async function run(action:string,input:Record<string,unknown>){
    if(pending.current)return;
    pending.current=true;setBusy(true);setNotice('');confirm(null);
    const request=generation.current;
    try {
      await checkSession(request);
      const result=await server.invoke<{url?:string}>(`server.mcp.${action}`,input);
      if(!current(request))return;
      if(action==='connect'){
        if(!result.url||!secure(result.url))throw Error();
        window.location.assign(result.url);
      }else reload();
    } catch {
      if(request===generation.current){
        setNotice('Could not complete this change. Check your access and try again.');
        reload();
      }
    } finally {pending.current=false;setBusy(false);}
  }

  function save(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget;
    const [title,endpoint,authority]=Array.from(form.querySelectorAll('input')).map(i=>i.value.trim());
    const workspaces=Array.from(form.querySelectorAll<HTMLInputElement>('input[type=checkbox]'))
      .filter(i=>i.checked&&writable.some(p=>p.id===i.value)).map(i=>i.value);
    if(!title||!secure(endpoint,true)||(authority&&!secure(authority,true))||!workspaces.length){
      setNotice('Enter a name, HTTPS addresses without credentials or query strings, and select at least one workspace.');
      return;
    }
    void run('define',{id:`app-${crypto.randomUUID()}`,name:title,url:endpoint,workspaces,...(authority?{issuer:authority}:{})});
  }

  if(!admin&&projects&&!failed&&!writable.length)return null;
  const ready=view&&view.workspace===workspace&&projects&&!failed?view:null;
  return <section aria-label="Connected apps" className="connected-apps" ref={section}>
    <h3 className="preference-group-title"><Link2 size={15} aria-hidden/> Connected apps</h3>
    {notice&&<p role="alert" className="settings-error">{notice}</p>}
    {error||failed?<p role="alert">Could not verify access. <button className="settings-button secondary" onClick={reload}>Retry</button></p>
      :!ready?<p role="status" className="ws-faint">Checking access…</p>
      :<div className="preference-group" aria-busy={busy}>
        {ready.canManage&&<div className="preference-row">
          <span className="preference-copy"><strong>Workspace apps</strong><span>{ready.enabled?'Each person signs in separately.':'Off for everyone. Enable to add a service.'}</span></span>
          <button className="settings-button secondary" disabled={busy} onClick={()=>ready.enabled
            ?confirm({message:'Disable apps for everyone? This revokes all account grants across every workspace.',label:'Confirm disable',run:()=>void run('enable',{enabled:false})})
            :void run('enable',{enabled:true})}>{ready.enabled?'Disable for everyone':'Enable'}</button>
        </div>}
        {!ready.enabled&&!ready.canManage&&<div className="preference-row">Connected apps are off for this server.</div>}
        {ready.enabled&&ready.canManage&&<>
          {ready.definitions.map(d=><div className="preference-row" key={d.id}>
            <span className="preference-copy"><strong>{d.name}</strong><span>{writable.filter(p=>d.workspaces.includes(p.id)).map(p=>p.name).join(', ')||'No available workspaces'}</span></span>
            <button className="settings-button secondary" disabled={busy} onClick={()=>confirm({message:`Remove ${d.name}? This revokes everyone’s grants for this app.`,label:'Confirm removal',run:()=>void run('remove',{id:d.id})})}>Remove</button>
          </div>)}
          {editing?<form onSubmit={save}>
            <label>Name<input type="text" maxLength={80} required/></label>
            <label>HTTPS server URL<input type="url" required/></label>
            <label>Issuer URL (optional)<input type="url"/></label>
            <fieldset><legend>Workspaces</legend>{writable.map(p=><label key={p.id}><input type="checkbox" value={p.id}/> {p.name}</label>)}</fieldset>
            <div className="server-inline"><button className="settings-button" disabled={busy}>Save app</button>
            <button type="button" className="settings-button secondary" onClick={()=>edit(false)}>Cancel</button></div>
          </form>:<div className="preference-row">{writable.length?<button className="settings-button secondary" disabled={busy} onClick={()=>edit(true)}>Add app</button>:'Create a workspace to add an app.'}</div>}
        </>}
        {ready.enabled&&writable.length>0&&<div className="preference-row">
          <span className="preference-copy"><strong>Your account</strong><span>Choose where to connect your own account.</span></span>
          <select aria-label="Connected apps workspace" className="ws-select" disabled={busy} value={workspace} onChange={e=>{select(e.target.value);setNotice('');confirm(null);}}>
            <option value="">Choose workspace</option>{writable.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>}
        {ready.enabled&&workspace&&!ready.apps.length&&<div className="preference-row">No apps available here.</div>}
        {ready.apps.map(app=><div className="preference-row" key={app.id}>
          <span className="preference-copy"><strong>{app.name}</strong><span>{app.connected?'Connected':'Not connected'}</span></span>
          <button className="settings-button secondary" disabled={busy} onClick={()=>app.connected
            ?confirm({message:`Disconnect ${app.name}? This revokes your grant in this workspace.`,label:'Confirm disconnect',run:()=>void run('disconnect',{workspace,connection:app.id})})
            :void run('connect',{workspace,connection:app.id})}>{app.connected?'Disconnect':'Connect'}</button>
        </div>)}
        {warning&&<div className="preference-row" role="alert">
          <strong>{warning.message}</strong><div className="server-inline"><button className="settings-button secondary" onClick={()=>confirm(null)}>Cancel</button>
          <button className="settings-button" onClick={warning.run}>{warning.label}</button></div>
        </div>}
      </div>}
  </section>;
}
