import React from 'react';
import {ArrowUpRight,FileCode2,MessageSquareText} from 'lucide-react';
import type {LedgerEntry,WorkspaceTaskDetail,WorkspaceAgent} from '../../shared/domains/paperclip-protocol';
import {normalizeChange} from '../patchModel';
import {ModalSheet} from './ModalSheet';
import {InlineDiff} from './InlineDiff';
import {notifyError,selectChat} from '../store';
import {invoke} from '../bridge';
import {AgentPortrait} from './AgentPortrait';
import {StateChip,runTone,RUN_STATE_LABEL} from './HubParts';
import './task-evidence.css';

export function TaskEvidence({detail,agents=[],onOpenAgent,onOpenRun,onCode}:{
  detail:WorkspaceTaskDetail;agents?:WorkspaceAgent[];onOpenAgent(id:string):void;onOpenRun?:(id:string)=>void;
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
  const evidence=[...rows,...detail.receipts.filter(entry=>!matches.has(entry.runId)).map(receipt=>({run:undefined,receipt}))];
  return <section className="task-evidence" aria-label="Task evidence">
    {file&&file.id===detail.task.id&&<ModalSheet open title={file.path} className="team-dialog ticket-diff" onClose={()=>show(undefined)}>
      <div className="ticket-diff-heading"><span>{detail.task.key} · Recorded changes</span>
        <button aria-label="Close recorded changes" className="settings-button secondary" onClick={()=>show(undefined)}>Close</button>
      </div>
      {file.patch?<InlineDiff text={file.patch} path={file.path} maxHeight={560}/>:<p>No text changes in this file.</p>}
    </ModalSheet>}
    <header><h3>Evidence</h3><small>{detail.runs.length} {detail.runs.length===1?'run':'runs'}</small></header>
    {!evidence.length?<p className="task-evidence-empty">No runs recorded yet.</p>:<ul>{evidence.map(({run,receipt})=>{
      const id=run?.agentId??detail.task.assigneeId;
      const agent=agents.find(member=>member.id===id)??detail.mentionable.find(member=>member.id===id&&member.kind!=='user');
      const name=agent?.name??receipt?.agent??'Agent', chatId=receipt?.chatId??run?.chatId;
      return <li key={run?.id??receipt!.runId}>
        <div className="task-evidence-row">
          <div className="task-evidence-main">
            <button type="button" className="task-evidence-agent" disabled={!agent} onClick={()=>agent&&onOpenAgent(agent.id)}>
              <AgentPortrait name={name} avatar={agents.find(a=>a.id===id)?.avatar} size={25}/>{name}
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
