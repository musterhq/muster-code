import {AgentChoice} from './AgentChoice';
import React,{useState} from 'react';
import {ArrowUp, CornerDownRight, Eye, X} from 'lucide-react';
import type {WorkspaceAgent} from '../../shared/domains/paperclip-protocol';
import {invoke} from '../bridge';
import {refreshWorkspace} from '../hubStore';
import {AgentPortrait} from './AgentPortrait';

export function TeamPlan({projectId,goal,people,close}:{projectId:string;goal:string;people:WorkspaceAgent[];close():void}){
  const [outcome,setOutcome]=useState(goal.slice(0,500));
  const [leadId,setLead]=useState(()=>people.find(a=>!people.some(p=>p.id===a.reportsTo)&&people.some(b=>b.reportsTo===a.id))?.id??people[0]?.id);
  const [work,setWork]=useState<Record<string,string>>({});
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [requestId]=useState(()=>crypto.randomUUID());
  const lead=people.find(a=>a.id===leadId);
  const workers=people.filter(a=>a.id!==leadId);
  const assignments=workers.filter(a=>work[a.id]?.trim()).map(a=>({memberId:a.memberId!,title:work[a.id].trim()}));
  const launch=async()=>{
    if(busy||!lead||!outcome.trim()||!assignments.length||assignments.length>8)return;
    setBusy(true);setError('');
    try{
      await invoke('project.team.launch',{projectId,requestId,title:outcome.trim(),leadId:lead.memberId!,assignments});
      close();void refreshWorkspace();
    }catch(e){setError(e instanceof Error?e.message:String(e));setBusy(false);}
  };
  return <form className="ph-plan" onSubmit={e=>{e.preventDefault();void launch();}}>
    <header><label htmlFor="ph-outcome">What should the team research?</label><button type="button" className="ph-cancel" aria-label="Cancel team plan" disabled={busy} onClick={close}><X size={17}/></button></header>
    <textarea autoFocus id="ph-outcome" rows={2} maxLength={500} placeholder="Describe the result you want…" value={outcome} disabled={busy} onChange={e=>setOutcome(e.target.value)}/>
    <fieldset disabled={busy}>
      <div className="ph-lead"><CornerDownRight size={16}/>Team lead
        <AgentChoice label="Team lead" choices={people} value={leadId??''} onChange={setLead}/>
        <span>Combines the findings after you verify each result.</span>
      </div>
      {workers.map(a=><label className="ph-assignment" key={a.id}>
        <AgentPortrait name={a.name} avatar={a.avatar} size={32}/><span className="ph-label"><span>{a.name}</span><small>{a.title||a.role}</small></span>
        <input aria-label={'Assignment for '+a.name} value={work[a.id]??''} maxLength={500} placeholder="Assign a specific outcome…" onChange={e=>setWork({...work,[a.id]:e.target.value})}/>
      </label>)}
    </fieldset>
    {error&&<p role="alert">{error}</p>}
    <footer><span><Eye size={15}/>Read only · {assignments.length>8?'Choose up to 8 agents':assignments.length+' assigned'}</span>
      <button type="submit" className="ph-primary" disabled={busy||!lead||!assignments.length||assignments.length>8||!outcome.trim()}>{busy?'Queuing…':'Queue work'}<ArrowUp size={16}/></button>
    </footer>
  </form>;
}
