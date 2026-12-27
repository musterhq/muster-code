import {AgentChoice} from './AgentChoice';
import React, {useEffect, useRef, useState} from 'react';
import {GitBranch, UserRoundPlus} from 'lucide-react';
import type {WorkspaceSnapshot} from '../../shared/domains/paperclip-protocol';
import {clampPermission} from '../../shared/domains/projects-protocol';
import {invoke} from '../bridge';
import {closeSettings, notifySuccess, selectChat} from '../store';
import {ModalSheet} from './ModalSheet';
import './task-delegation.css';

async function readReview(projectId:string,id:string) {
  const [task,team,work]=await Promise.all([
    invoke('project.tasks.get',{projectId,id}),
    invoke('project.members.list',{projectId}),
    invoke('project.work',{projectId,activityLimit:1}),
  ]);
  return {task,team,scheduler:work.scheduler};
}
const modes={'read-only':'Read only',workspace:'Workspace',auto:'Auto',full:'Full access'};
type Props={projectId:string; taskId:string; snapshot:WorkspaceSnapshot; onChanged():void};

export function TaskDelegation({projectId,taskId,snapshot,onChanged}:Props) {
  const [open,setOpen]=useState(false);
  const [review,setReview]=useState<Awaited<ReturnType<typeof readReview>>>();
  const [selected,setSelected]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const field=useRef<HTMLButtonElement>(null);
  const storageKey=JSON.stringify(['muster.delegation',projectId,taskId]);
  useEffect(()=>{
    if(!open)return;
    let live=true;
    setError('');setNotice('');setReview(undefined);
    void readReview(projectId,taskId).then(data=>{
      if(!live)return;
      const owner=data.task.owner;
      let id=owner.kind==='agent'?owner.id:'';
      try{
        const draft=JSON.parse(localStorage.getItem(storageKey)??'null');
        if(draft?.revision===data.task.revision && data.team.members.some(m=>m.id===draft.memberId && !m.revokedAt && !m.pendingAt)){
          id=draft.memberId;setNotice('Draft restored');
        }
      }catch{ /* Storage can be unavailable in an ephemeral window. */ }
      setSelected(id);setReview(data);
    },cause=>{if(live)setError(String(cause.message??cause));});
    return ()=>{live=false;};
  },[open,projectId,taskId,storageKey]);
  const project=snapshot.projects.find(p=>p.id===projectId);
  const members=review?.team.members.filter(m=>m.kind==='agent'&&!m.revokedAt&&!m.pendingAt)??[];
  const member=members.find(m=>m.id===selected);
  const grant=review?.team.access[selected];
  const task=review?.task;
  const assigned=!!member && task?.owner.kind==='agent' && task.owner.id===selected;
  const mode=task && review && grant?.permissionMode?clampPermission(clampPermission(task.permissionMode,review.scheduler.permissionMode),grant.permissionMode):null;
  const blocked=review?.scheduler.paused?'Project paused':member?.pausedAt?'Agent paused':
    !grant?.active||!grant.canDispatch?grant?.reason??'Choose an available agent':
    !task?.ready?'This task is not ready. Check its status and dependencies.':'';
  const close=()=>{if(!busy){setOpen(false);setReview(undefined);}};
  const save=()=>{
    if(!task||!member)return;
    try{localStorage.setItem(storageKey,JSON.stringify({revision:task.revision,memberId:member.id}));close();}
    catch{setError('Could not save the draft on this device.');}
  };
  const commit=async(start:boolean)=>{
    if(!review||!member||busy||start!==assigned)return;
    setBusy(true);setError('');setNotice('');
    try{
      if(start){
        const run=await invoke('paperclip.task.start',{taskId,reviewedRevision:review.task.revision});
        notifySuccess(`${member.name} started on ${run.branch}.`,{label:'Open chat',run:()=>{void selectChat(run.chatId);closeSettings();}});
        setOpen(false);setReview(undefined);
      }else{
        const updated=await invoke('project.tasks.edit',{projectId,id:taskId,revision:review.task.revision,patch:{owner:{kind:'agent',id:member.id}}});
        setReview({...review,task:updated});setNotice(`Assigned to ${member.name}.`);
        if(review.scheduler.autoDispatch&&!review.scheduler.paused&&updated.ready){
          notifySuccess(`Assigned to ${member.name}. Check progress in the task thread.`);
          setOpen(false);setReview(undefined);
        }
      }
      try{localStorage.removeItem(storageKey);}catch{ /* Stale drafts are revision-bound. */ }
      onChanged();
    }catch(cause){setError(cause instanceof Error?cause.message:'Could not update this task.');}
    finally{setBusy(false);}
  };
  return <>
    <button type="button" className="settings-button secondary ws-delegate" onClick={()=>setOpen(true)} aria-haspopup="dialog"><UserRoundPlus size={15}/>Delegate</button>
    <ModalSheet open={open} className="composer-access-dialog task-delegate" title="Delegate task" initialFocus={field} onClose={close}>
      {!review&&!error&&<p role="status">Loading task and roster…</p>}
      {task&&review&&<>
        <p className="delegate-project">{project?.name}</p>
        <h3>{task.title}</h3>
        {(task.acceptance||project?.description||'').length>170
          ? <details className="delegate-brief"><summary>View task brief</summary><p className="delegate-goal">{task.acceptance||project?.description}</p></details>
          : <p className="delegate-goal">{task.acceptance||project?.description||'No acceptance criteria recorded.'}</p>}
        <section className="delegate-choice"><span>Assignee</span>
          <AgentChoice label="Assignee for this task" triggerRef={field} disabled={busy} value={selected}
            choices={members.map(m=>({...m,unavailable:m.pausedAt?'Paused':undefined}))}
            onChange={id=>{setSelected(id);setNotice('');setError('');}}/>
        </section>
        <dl>
          <dt>Runner</dt><dd>{member?.runner?[member.runner.providerId,member.runner.model].join(' · '):'Project default'}</dd>
          <dt>Workspace</dt><dd><GitBranch size={13} aria-hidden="true"/> Task worktree · {project?.cwd||'Project folder'}</dd>
          <dt>Access limit</dt><dd>{mode?modes[mode]:'Unavailable'}</dd>
          <dt>Time limit</dt><dd>{task.budgetMinutes??review.scheduler.budgetMinutes} min</dd>
          <dt>Dependencies</dt><dd>{task.dependencies.map(id=>snapshot.tasks.find(t=>t.id===id)?.title??id).join(', ')||'None'}</dd>
        </dl>
        {review.scheduler.autoDispatch&&<p className="delegate-note">{review.scheduler.paused?'Automatic starts are paused.':task.ready?'Ready tasks start automatically when assigned.':'Starts automatically when ready.'}</p>}
        {notice&&<p role="status">{notice}</p>}
        {blocked&&<p className="delegate-note">{blocked}</p>}
      </>}
      {error&&<p className="field-error" role="alert">{error}</p>}
      <div>
        <button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="button" disabled={busy||!member} onClick={save}>Save draft</button>
        {!assigned&&<button type="button" className="delegate-assign" disabled={busy||!member||!!member.pausedAt||!grant?.canDispatch} onClick={()=>void commit(false)}>{review?.scheduler.autoDispatch&&task?.ready&&!review.scheduler.paused?'Assign and queue':'Assign'}</button>}
        {assigned&&<button type="button" className="delegate-start" disabled={busy||!!blocked||!!review?.scheduler.autoDispatch} onClick={()=>void commit(true)}>{review?.scheduler.autoDispatch?'Automatic':'Start'}</button>}
      </div>
    </ModalSheet>
  </>;
}
