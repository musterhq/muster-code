/** What a ticket's state means to a person on a phone: one plain label, one tone, one group. Pure, so it is tested without a screen.
 *  Colour is never the only signal: every state has a text label, and the label is always shown beside its dot. */
import type {WorkspaceAgent,WorkspaceTicket} from './hostedClient';

export type Tone='accent'|'warning'|'danger'|'success'|'muted';
export type Group='decision'|'attention'|'working'|'review'|'queued'|'done';
export interface Status{label:string;tone:Tone;group:Group}

/** `needsYou` is the server's answer for this person (the ticket's review or approval is theirs); absent on an older server, where review means theirs. */
export function statusOf(ticket:Pick<WorkspaceTicket,'state'|'needsYou'>):Status{
  if(ticket.needsYou??ticket.state==='review')return {label:'Needs your decision',tone:'warning',group:'decision'};
  switch(ticket.state){
    case 'running':return {label:'Working',tone:'accent',group:'working'};
    case 'review':case 'implemented':return {label:'In review',tone:'warning',group:'review'};
    case 'needs-input':return {label:'Needs input',tone:'warning',group:'attention'};
    case 'failed':case 'blocked':return {label:'Needs attention',tone:'danger',group:'attention'};
    case 'verified':return {label:'Done',tone:'success',group:'done'};
    case 'cancelled':return {label:'Cancelled',tone:'muted',group:'done'};
    default:return {label:'Queued',tone:'muted',group:'queued'};
  }
}

/** The order a person should read: what needs them first, then what is moving, then what waits, then what is finished. */
export const GROUPS:ReadonlyArray<{id:Group;title:string}>=[
  {id:'decision',title:'Needs your decision'},{id:'attention',title:'Needs attention'},{id:'working',title:'Working'},
  {id:'review',title:'In review'},{id:'queued',title:'Queued'},{id:'done',title:'Done'},
];

export function groupTickets(tickets:readonly WorkspaceTicket[]):Array<{id:Group;title:string;items:WorkspaceTicket[]}>{
  const by=new Map<Group,WorkspaceTicket[]>();
  for(const t of tickets){const g=statusOf(t).group;by.set(g,[...(by.get(g)??[]),t]);}
  return GROUPS.map(g=>({...g,items:by.get(g.id)??[]})).filter(g=>g.items.length);
}

export const AGENT_LABEL:Record<WorkspaceAgent['state'],string>={
  working:'Working',waiting:'Waiting to start','needs-input':'Needs input',sleeping:'Asleep',quiet:'Quiet hours',paused:'Paused',budget:'Spend cap reached',revoked:'Removed',
};

/** Micro-dollars as money a person reads: $0.00, $0.42, $12.50. Under a cent but not zero says so rather than showing $0.00. */
export function money(micro:number):string{
  if(micro<=0)return '$0.00';
  if(micro<10_000)return '<$0.01';
  return '$'+(micro/1_000_000).toFixed(2);
}

export interface Orchestration{
  total:number;done:number;working:number;needYou:number;
  /** Present only when the server reported its always-on agents. */
  agents:null|{total:number;active:number;costTodayMicro:number;capMicro:number|null;capped:number};
}
/** Everything here is counted from what the server returned; nothing is estimated. Cancelled tickets are not part of the plan. */
export function orchestrationOf(tickets:readonly WorkspaceTicket[],agents:readonly WorkspaceAgent[]|null):Orchestration{
  const live=tickets.filter(t=>t.state!=='cancelled');
  const status=live.map(statusOf);
  return {
    total:live.length,done:status.filter(s=>s.group==='done').length,working:status.filter(s=>s.group==='working').length,needYou:status.filter(s=>s.group==='decision').length,
    agents:agents&&agents.length?{
      total:agents.length,active:agents.filter(a=>a.state==='working').length,costTodayMicro:agents.reduce((n,a)=>n+a.costTodayMicro,0),
      capMicro:agents.every(a=>a.dailyCapMicro!==null)?agents.reduce((n,a)=>n+(a.dailyCapMicro??0),0):null,capped:agents.filter(a=>a.dailyCapMicro!==null).length,
    }:null,
  };
}

/** "in 20 min", "in 3 h", "tomorrow" for the next wake; "now" when it is due. */
export function untilWake(iso:string,now=Date.now()):string{
  const ms=Date.parse(iso)-now;
  if(!Number.isFinite(ms))return '';
  const min=Math.round(ms/60_000);
  if(min<=0)return 'now';
  if(min<60)return `in ${min} min`;
  if(min<48*60)return `in ${Math.round(min/60)} h`;
  return `in ${Math.round(min/1440)} days`;
}
