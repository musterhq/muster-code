import React,{useEffect,useRef,useState} from 'react';
import {ArrowUp,Check,ChevronDown,Clock3,PenLine,RefreshCw} from 'lucide-react';
import type {BriefScope,TeamBrief} from '../../shared/domains/projects-protocol';
import {invoke} from '../bridge';
import './team-brief.css';

export function BriefControl({scope,brief,onChange,onOpen,history,startEdit}:{
  startEdit:boolean;scope:BriefScope;brief:TeamBrief;onChange:(next:TeamBrief)=>void;onOpen:(id:string)=>void;
  history:{version:number;text:string}[];
}){
  const [draft,edit]=useState<string|null>(startEdit?brief.text:null);
  const [past,toggle]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const pen=useRef<HTMLButtonElement>(null),input=useRef<HTMLTextAreaElement>(null);
  const attempt=useRef<{id:string;version:number;text:string}|null>(null);
  const lock=useRef(false);
  const [base,setBase]=useState(brief.version);
  const editing=draft!==null;
  const changed=editing&&base!==brief.version;
  useEffect(()=>{if(editing)input.current?.focus();},[editing]);
  const close=()=>{edit(null);setError('');requestAnimationFrame(()=>pen.current?.focus({preventScroll:true}));};
  const {version,targets}=brief;
  const live=targets.filter(t=>t.live);
  const queued=targets.filter(t=>t.status==='next');
  const missed=live.filter(t=>t.status==='missed');
  const earlier=targets.filter(t=>t.status==='earlier' && (t.reviewable||!version));
  const reviewed=targets.filter(t=>t.status==='reviewed');
  const trouble=targets.filter(t=>t.status==='uncertain'||t.status==='missed');
  const canChange=live.length+queued.length>0;
  const pastRows=history.filter(h=>h.version<version);
  const disabled=busy||changed||!canChange||!draft?.trim()||draft.trim()===brief.text;
  async function submit(retry=false){
    if(lock.current||(!retry&&disabled))return;
    lock.current=true;setBusy(true);setError('');
    const text=draft?.trim()??'';
    if(!attempt.current||attempt.current.text!==text||attempt.current.version!==version)
      attempt.current={id:crypto.randomUUID(),text,version};
    try{
      const result=await invoke('project.team.brief',retry?{...scope,action:'retry',version}:
        {...scope,action:'revise',version,changeId:attempt.current.id,text});
      onChange(result);attempt.current=null;close();
    }catch{
      const latest=await invoke('project.team.brief',{...scope,action:'read'}).catch(()=>undefined);
      if(latest)onChange(latest);
      if(latest&&latest.version>version&&!retry){if(latest.text===text)close();return;}
      setError(latest&&latest.version!==version?'The brief changed elsewhere. Compare your draft with the latest instructions above.':'Couldn’t confirm delivery. Check the team’s status before retrying.');
    }finally{lock.current=false;setBusy(false);}
  }
  if(!version&&!canChange)return startEdit?<p role="status">Work has ended. Send a new request in the conversation.</p>:null;
  return <section className={'team-brief'+(editing?' is-editing':'')} aria-label="Team instructions">
    <div className="brief-line">
      {version>0&&<b>Update {version}</b>}
      {pastRows.length>0&&<button type="button" aria-expanded={past} onClick={()=>toggle(!past)}>History<ChevronDown size={12}/></button>}
      {!editing&&canChange&&<button className="brief-edit" ref={pen} type="button" data-brief-edit onClick={()=>{edit(brief.text);setBase(version);toggle(false);}}><PenLine size={13}/>{version?'Edit instructions':'Change brief'}</button>}
    </div>
    {past&&<ol>{pastRows.map(h=><li key={h.version}><b>Update {h.version}</b> {h.text}</li>)}</ol>}
    {version>0&&<p className="brief-current" dir="auto">{brief.text}</p>}
    {changed&&<div role="alert">The team has a newer update. Your draft is below. <button type="button" onClick={()=>setBase(version)}>Revise this version</button></div>}
    {editing?<div className="brief-editor" onKeyDown={event=>{
      if(event.nativeEvent.isComposing)return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(!busy)close();}
      if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();event.stopPropagation();void submit();}
    }}>
      <textarea aria-label="Updated instructions" ref={input} rows={3} value={draft} maxLength={2000}
        disabled={busy} placeholder="What should the team do differently?" onChange={e=>{edit(e.currentTarget.value);setError('');}}/>
      <p>{canChange?[live.length>0&&'Send now to '+(live.length>3?live.length+' agents':live.map(t=>t.name).join(', ')),queued.length>0&&queued.length+' on start',earlier.length>0&&earlier.length+' earlier '+(earlier.length===1?'result':'results')+' to review'].filter(Boolean).join(' · '):'The work finished. Copy your changes into a new request.'}</p>
      <p>This won’t undo completed actions. Check delivery below.</p>
      <div className="brief-actions"><button disabled={busy} type="button" onClick={close}>Cancel</button>
        <button className="brief-apply" data-brief-submit type="button" disabled={disabled} onClick={()=>void submit()}><ArrowUp size={14}/>{busy?'Updating…':'Update team'}</button>
      </div>
    </div>:version>0&&<div role="status" className="brief-report">
      {targets.some(t=>t.status==='sent'||t.status==='included')&&<span><Check size={13}/> {targets.filter(t=>t.status==='sent'||t.status==='included').length} sent</span>}
      {!!queued.length&&<span><Clock3 size={12}/>{queued.length} on start</span>}
      {!!reviewed.length&&<span>{reviewed.length} reviewed</span>}
      {!!earlier.length&&<span>{earlier.length} to review</span>}
      {trouble.map(t=><button type="button" className="brief-miss" key={t.taskId} onClick={()=>onOpen(t.taskId)}>{t.name} · {t.status==='missed'?'Not received':'Check delivery'}</button>)}
      {!!missed.length&&<button disabled={busy} type="button" onClick={()=>void submit(true)}><RefreshCw size={12}/>Retry missed updates</button>}
    </div>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
