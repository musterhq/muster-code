import type {ProjectTaskView,TaskState} from '../shared/domains/projects-protocol';
import type {MemberAccess} from '../shared/domains/project-team-protocol';

export const TICKET_STATE_LABEL:Record<TaskState,string>={backlog:'Backlog',todo:'To do',running:'Working','needs-input':'Needs you',blocked:'Blocked',review:'Needs review',implemented:'Needs review',verified:'Done',failed:'Failed',cancelled:'Cancelled'};
const CLOSED:ReadonlySet<TaskState>=new Set(['verified','cancelled']);
export const isOpen=(task:ProjectTaskView)=>!CLOSED.has(task.state);

export interface TicketSummary{running:number;needsPeople:number;waiting:number;done:number;total:number}
/** Real counts only: how many tickets are running in parallel, need a person, wait on another ticket, or are done. */
export function summarize(tasks:readonly ProjectTaskView[]):TicketSummary{
  const byId=new Map(tasks.map(t=>[t.id,t]));
  return {total:tasks.length,running:tasks.filter(t=>t.state==='running').length,done:tasks.filter(t=>t.state==='verified').length,
    needsPeople:tasks.filter(t=>t.state==='needs-input'||t.state==='review'||t.state==='implemented').length,
    waiting:tasks.filter(t=>isOpen(t)&&waitingOn(t,byId).length>0).length};
}
/** Open tickets this one is still waiting for. */
export function waitingOn(task:ProjectTaskView,byId:ReadonlyMap<string,ProjectTaskView>):ProjectTaskView[]{
  if(!isOpen(task))return [];
  return task.dependencies.map(id=>byId.get(id)).filter((dep):dep is ProjectTaskView=>!!dep&&dep.state!=='verified'&&dep.state!=='cancelled');
}
export interface TicketEvidence{notes:string[];files:string[];review:string|null;chats:{id:string;label:string}[]}
export function evidenceOf(task:ProjectTaskView):TicketEvidence{
  const seen=new Set<string>();
  const chats=task.attempts.filter(a=>a.chatId&&!seen.has(a.chatId)&&seen.add(a.chatId)).map((a,i)=>({id:a.chatId,label:'Run '+(i+1)}));
  const v=task.verification;
  return {notes:task.evidence.filter(Boolean),files:task.artifacts.filter(Boolean),review:v?[v.reviewer,v.notes].filter(Boolean).join(': '):null,chats};
}
export const hasEvidence=(task:ProjectTaskView)=>{const e=evidenceOf(task);return e.notes.length+e.files.length+e.chats.length>0||!!e.review;};

type Access=Pick<MemberAccess,'active'|'canEdit'|'canAdmin'|'canDispatch'>|undefined|null;
/** The one thing this person can do next on a ticket. Null when it is not theirs: a viewer or an unknown role gets none. */
export function nextAction(task:ProjectTaskView,access:Access):{label:string}|null{
  if(!access?.active)return null;
  const decide=access.canEdit||access.canAdmin;
  switch(task.state){
    case 'review':case 'implemented':return decide?{label:'Review'}:null;
    case 'needs-input':return decide||access.canDispatch?{label:'Answer'}:null;
    case 'blocked':case 'failed':return decide?{label:task.state==='failed'?'Retry':'Unblock'}:null;
    default:return null;
  }
}
