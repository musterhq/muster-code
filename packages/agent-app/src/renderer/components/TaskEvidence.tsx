import React from 'react';
import {ArrowUpRight,FileCode2,MessageSquareText} from 'lucide-react';
import type {LedgerEntry,WorkspaceTaskDetail,WorkspaceAgent} from '../../shared/domains/paperclip-protocol';
import {normalizeChange} from '../patchModel';
import {ModalSheet} from './ModalSheet';
import {InlineDiff} from './InlineDiff';
import {notifyError,selectChat} from '../store';
import {invoke} from '../bridge';
import {agoLabel,exactTime} from '../relativeTime';
import {AgentPortrait} from './AgentPortrait';
import {StateChip,runTone,RUN_STATE_LABEL} from './HubParts';
import './task-evidence.css';

/** A hosted ticket's attempts, newest first: who took it, what came of it, when. A worker on this server has no run or chat to open. */
function Attempts({detail,agents,onOpenAgent}:{detail:WorkspaceTaskDetail;agents:readonly WorkspaceAgent[];onOpenAgent(id:string):void}){
  type Row={key:string;id:string|null;name:string;tone:Parameters<typeof StateChip>[0]['tone'];said:string;at:string};
  const seen=new Set<string>(),rows:Row[]=[];
  for(const run of detail.runs)rows.push({key:run.id,id:run.agentId,name:agents.find(a=>a.id===run.agentId)?.name??detail.task.assigneeLabel??'Worker',tone:runTone(run.status),said:run.status==='running'?'Working':'Stopped reporting',at:run.finishedAt??run.createdAt});
  for(const c of detail.comments)if(c.id.startsWith('handin:')){if(c.runId)seen.add(c.runId);rows.push({key:c.id,id:c.author.kind==='agent'?c.author.id:null,name:c.author.label,tone:'ok',said:'Handed in',at:c.createdAt});}
  for(const r of detail.receipts)if(!seen.has(r.runId))rows.push({key:r.runId,id:agents.find(a=>a.name===r.agent)?.id??null,name:r.agent,tone:runTone(r.outcome),said:r.outcome.replace(/_/g,' '),at:r.endedAt});
  rows.sort((a,b)=>b.at.localeCompare(a.at));
  return <section className="task-evidence" aria-label="Task evidence">
    <header><h3>Evidence</h3><small>{rows.length} {rows.length===1?'attempt':'attempts'}</small></header>
    {!rows.length?<p className="task-evidence-empty">Nothing handed in yet.</p>:<ul>{rows.map(row=>{
      const agent=agents.find(a=>a.id===row.id);
      return <li key={row.key}><div className="task-evidence-row"><div className="task-evidence-main">
        <button type="button" className="task-evidence-agent" disabled={!agent} onClick={()=>agent&&onOpenAgent(agent.id)}><AgentPortrait name={row.name} avatar={agent?.avatar} size={25}/>{row.name}</button>
        <div className="task-evidence-meta"><StateChip tone={row.tone}>{row.said}</StateChip><time title={exactTime(row.at)}>{agoLabel(row.at)}</time></div>
      </div></div></li>;
    })}</ul>}
  </section>;
}

export function TaskEvidence(props:Parameters<typeof RunEvidence>[0]){
  return props.detail.task?.hosted?<Attempts detail={props.detail} agents={props.agents??[]} onOpenAgent={props.onOpenAgent}/>:<RunEvidence {...props}/>;
}

function RunEvidence({detail,agents=[],onOpenAgent,onOpenRun,onCode,ownerAvatar}:{
  detail:WorkspaceTaskDetail;ownerAvatar?:string;agents?:WorkspaceAgent[];onOpenAgent(id:string):void;onOpenRun?:(id:string)=>void;
  onCode?:(entry:LedgerEntry,path:string)=>Promise<void>;
}){
  const [file,show]=React.useState<{path:string;patch:string;id:string}>();
  async function showRecorded(entry:LedgerEntry,path:string){
    if(onCode)return onCode(entry,path);
    if(!entry.chatId||!entry.projectId)throw Error('Open this file in its source run.');
    const versions=await invoke('review.recordedFile',{chatId:entry.chatId,projectId:entry.projectId,runId:entry.runId,path});
    const patch=normalizeChange({path,...versions})?.patch??'';
    show({path,patch,id:detail.task.id});
  }
  const matches=new Set<string>();
  const rows=detail.runs.map(run=>{
    const receipt=detail.receipts.find(entry=>entry.runId===run.id)||(run.chatId?detail.receipts.find(entry=>entry.chatId===run.chatId&&!matches.has(entry.runId)):undefined);
    if(receipt)matches.add(receipt.runId);
    return {run,receipt};
  });
  const unlinked=detail.receipts.filter(entry=>!matches.has(entry.runId));
  const evidence=[...rows,...unlinked.map(receipt=>({run:undefined,receipt}))];
  return <section className="task-evidence" aria-label="Task evidence">
    {file&&file.id===detail.task.id&&<ModalSheet open title={file.path} className="team-dialog ticket-diff" onClose={()=>show(undefined)}>
      <div className="ticket-diff-heading"><span>{detail.task.key} · Recorded changes</span>
        <button aria-label="Close recorded changes" className="settings-button secondary" onClick={()=>show(undefined)}>Close</button>
      </div>
      {file.patch?<InlineDiff text={file.patch} path={file.path} maxHeight={560}/>:<p>No text changes in this file.</p>}
    </ModalSheet>}
    <header><h3>Evidence</h3><small>{rows.length} {rows.length===1?'run':'runs'}
      {unlinked.length>0&&` · ${unlinked.length} ${unlinked.length===1?'receipt':'receipts'}`}</small></header>
    {!evidence.length?<p className="task-evidence-empty">No runs recorded yet.</p>:<ul>{evidence.map(({run,receipt})=>{
      const id=run?.agentId??detail.task.assigneeId;
      const agent=agents.find(member=>member.id===id)??detail.mentionable.find(member=>member.id===id&&member.kind!=='user');
      const name=agent?.name??receipt?.agent??'Agent', chatId=receipt?.chatId??run?.chatId;
      return <li key={run?.id??receipt!.runId}>
        <div className="task-evidence-row">
          <div className="task-evidence-main">
            <button type="button" className="task-evidence-agent" disabled={!agent} onClick={()=>agent&&onOpenAgent(agent.id)}>
              <AgentPortrait name={name} avatar={agents.find(a=>a.id===id)?.avatar??(id===detail.task?.assigneeId?ownerAvatar:undefined)} size={25}/>{name}
            </button>
            <div className="task-evidence-meta">
              {run&&<StateChip tone={runTone(run.status)}>{RUN_STATE_LABEL[run.status]}</StateChip>}
              {receipt&&receipt.tests>0&&<span>{receipt.tests} test {receipt.tests===1?'command':'commands'}</span>}
            </div>
          </div>
          {chatId&&<button type="button" className="task-evidence-open" aria-label={'Open '+name+' run chat'} onClick={()=>void selectChat(chatId).catch(notifyError)}><MessageSquareText size={15}/></button>}
          {run&&onOpenRun&&<button type="button" className="task-evidence-open" aria-label="Open run details" onClick={()=>onOpenRun(run.id)}><ArrowUpRight size={15}/></button>}
        </div>
        {receipt?.files?.length?<div className="task-evidence-files">
          {receipt.files.map(file=><button key={file.path} type="button" disabled={!receipt.chatId}
            title={'View recorded changes · '+file.path}
            onClick={()=>void showRecorded(receipt,file.path).catch(notifyError)}>
            <FileCode2 size={14}/><code>{file.path}</code>
            {file.added!==null&&<span className="change-adds">+{file.added}</span>}
            {file.removed!==null&&<span className="change-dels">−{file.removed}</span>}
          </button>)}
        </div>:null}
      </li>;
    })}</ul>}
  </section>;
}
