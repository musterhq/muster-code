import type { SafetyHold } from './unattended-limits.ts';
/** Safe, content-free health data shown in an assistant's profile. */
export const ASSISTANT_SOURCES = ['gmail','whatsapp','x','chrome','outlook','imap','atlassian','mattermost'] as const;
export type AssistantSource = typeof ASSISTANT_SOURCES[number];
export function assistantSource(value:string):value is AssistantSource {
  return ASSISTANT_SOURCES.some(source=>source===value);
}
export type AssistantSourceState = 'connected'|'stale'|'error'|'disconnected'|'revoked';
export interface AssistantSourceHealth {
  source: AssistantSource; account: string; state: AssistantSourceState;
  lastSuccessAt?: string; lastFailureAt?: string; queueDepth: number; error?: string;
}
export interface AssistantMonitoringHealth { checkedAt: string; sources: AssistantSourceHealth[] }
/** Remove provider messages, tokens and unbounded error text before crossing into UI. */
export function safeAssistantHealth(input: AssistantMonitoringHealth|undefined): AssistantMonitoringHealth|undefined {
  if (!input || !Array.isArray(input.sources)) return undefined;
  const stamp=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():undefined;
  const sources:AssistantSourceHealth[]=[];
  for(const item of input.sources){
    if(!item||!assistantSource(item.source)||typeof item.account!=='string')continue;
    const account=item.account.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,80);
    if(!account)continue;
    const state=['connected','stale','error','disconnected','revoked'].includes(item.state)?item.state:'error';
    const lastSuccessAt=stamp(item.lastSuccessAt),lastFailureAt=stamp(item.lastFailureAt);
    sources.push({source:item.source,account,state,
      ...(lastSuccessAt?{lastSuccessAt}:{}),...(lastFailureAt?{lastFailureAt}:{}),
      queueDepth:Number.isFinite(item.queueDepth)?Math.max(0,Math.min(9999,Math.floor(item.queueDepth))):0,
      ...(state==='error'?{error:'Check connection'}:{})});
    if(sources.length===16)break;
  }
  return {checkedAt:stamp(input.checkedAt)??'',sources};
}

const sourceInfo:Record<AssistantSource,[string,string]>={
  gmail:['Gmail','Set up a read-only inbox watcher. LinkedIn email alerts can be labeled here.'],
  outlook:['Outlook','Use delegated Microsoft Graph inbox access for this account.'],
  imap:['Other mail','Use a TLS IMAP mailbox and a read-only app password where available.'],
  whatsapp:['WhatsApp','Link a dedicated device through the gateway and select the conversations to watch.'],
  mattermost:['Mattermost','Choose a server and the channels this agent should read.'],
  atlassian:['Jira Cloud','Watch assigned issue updates on an Atlassian site.'],
  x:['X','Choose which direct messages to monitor.'],
  chrome:['Chrome','Share a tab from an allowed site using the browser extension.'],
};
export function assistantSourceRows(health?:AssistantMonitoringHealth){
  const clean=safeAssistantHealth(health);
  return ASSISTANT_SOURCES.flatMap(source=>{
    const [label,detail]=sourceInfo[source];
    const matches=clean?.sources.filter(item=>item.source===source)??[];
    const entries:AssistantSourceHealth[]=matches.length?matches:[{source,account:'',state:'disconnected',queueDepth:0}];
    return entries.map(item=>({...item,label,detail}));
  }).sort((a,b)=>Number(!!b.account)-Number(!!a.account)||a.label.localeCompare(b.label)||a.account.localeCompare(b.account));
}

export const assistantSourceLabel=(source:AssistantSource)=>sourceInfo[source][0];
/** Connections count as fresh for this long after the watcher last reported. */
export const ASSISTANT_FRESH_MS=300_000;

export type AssistantReadyState='needs-setup'|'needs-connection'|'working'|'attention'|'paused';
/** What a personal agent can do right now, content-free. `canReceive` is true only when it is enabled, not paused and has a fresh, unrevoked connection. */
export interface AssistantStatus {
  state: AssistantReadyState; canReceive: boolean; paused: boolean; enabled: boolean;
  /** When a "working" answer stops being true if nothing reports again (ISO). One timer at this moment is the only clock the screen needs. */
  freshUntil?: string;
  /** One plain sentence on what to do next, or what is happening. */
  nextStep: string;
  /** Approvals waiting for the person. */
  waiting: number;
  sources: Array<{source:AssistantSource;label:string;account:string;state:AssistantSourceState;queueDepth:number;lastSuccessAt?:string}>;
  host: {kind:'muster';note:string};
  /** The agent's own model route, when it has one. */
  model: {providerId:string;model:string}|null;
  /** Handoff 1222: why automatic work is stopped (a turn or spend cap, or the crash-loop breaker), with the fix. Absent while nothing holds it. */
  hold?: SafetyHold;
}
export function assistantStatusText(status:Pick<AssistantStatus,'state'>):string{
  return {'needs-setup':'Not set up','needs-connection':'No connection','working':'Working','attention':'Needs attention','paused':'Paused'}[status.state];
}
