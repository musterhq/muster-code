/**
 * #1354: an outside event that woke the chat (background work ended, a pull request's checks, a review, a message, a
 * scheduled run) reads as a quiet event row, not as a message from the user. The model still gets the same text; this
 * only decides how the transcript draws it: one glyph, one line, the report behind a chevron.
 */
import type {TimelineItem} from '../../shared/protocol';
import type {WorkEntryIconName} from './workLogModel';
import {MUSTER_REPORT_ORIGIN,musterReport} from '../../shared/domains/waits-protocol.ts';

export type WakeKind = 'command' | 'checks-failed' | 'checks-passed' | 'pull-request' | 'review' | 'message' | 'schedule' | 'agent' | 'monitor' | 'question' | 'other';
export type WakeIconName = WorkEntryIconName | 'pull-request' | 'mail' | 'calendar-clock' | 'message-square';
/** `failed`: the event reports a failure; its row shows the alert glyph whatever its kind. */
export interface WakeEvent {kind:WakeKind;summary:string;report:string;failed?:true}

/** The line Muster puts before every wake it sends (runtime/domains/waits.ts, delegation.ts). */
const HEAD=/^Muster: ([^\n]*?)\. (?:This is (?:its|a) report|These are their reports), not a message from the user\.\s*/;
/** A background process that exited after the turn ended (runtime/process-continuations.ts). */
const PROCESS=/^Background process "([^"\n]{1,200})" exited \(([^)\n]{1,80})\) after your last turn ended\./;
const WAIT_LABEL=/^(Background command|Monitor|Sub-agent|Pull request watch) "([^"\n]{1,200})" (finished|failed)\./;

const oneLine=(text:string)=>text.replace(/\s+/g,' ').trim();
const clip=(text:string,max=120)=>text.length>max?text.slice(0,max-1)+'…':text;

/** The event a wake message describes, or null for a person's own message. */
export function wakeEvent(item:Pick<TimelineItem,'kind'|'text'|'data'>):WakeEvent|null {
  if(item.kind!=='user'||item.data?.kind==='delegation-report')return null;
  const text=item.text??'',head=HEAD.exec(text),requestId=typeof item.data?.requestId==='string'?item.data.requestId:'';
  const process=PROCESS.exec(text);
  const origin=item.data?.origin===MUSTER_REPORT_ORIGIN;
  if(!head&&!process&&!origin&&!requestId.startsWith('waitwake-'))return null;
  // #1371: the report drops its heading and the lines meant for the agent ("Continue the task from here…").
  const lead=head?.[1]??/^Muster: ([^\n]*)/.exec(text)?.[1]??'';
  const report=musterReport(text).body;
  return {...describe(report,lead),report};
}

function describe(report:string,lead:string):{kind:WakeKind;summary:string;failed?:true} {
  const first=report.trimStart();
  let match=/^Pull request #(\d+)[^\n]*?: its checks (failed|passed)/.exec(first);
  if(match)return {kind:match[2]==='failed'?'checks-failed':'checks-passed',summary:`#${match[1]}: checks ${match[2]}`,...(match[2]==='failed'?{failed:true as const}:{})};
  match=/^Pull request #(\d+)[^\n]*? was (merged|closed)/.exec(first);
  if(match)return {kind:'pull-request',summary:`#${match[1]}: ${match[2]}`};
  match=PROCESS.exec(first);
  if(match){const ok=/^exit code 0$/.test(match[2]);return {kind:'command',summary:clip(`Command "${oneLine(match[1])}" ${ok?'finished':'failed'}`),...(ok?{}:{failed:true as const})};}
  match=WAIT_LABEL.exec(first);
  if(match){const kind:WakeKind=match[1]==='Sub-agent'?'agent':match[1]==='Monitor'?'monitor':match[1]==='Pull request watch'?'pull-request':'command';const noun=kind==='command'?'Command':kind==='agent'?'Sub-agent':kind==='monitor'?'Monitor':'Watch';return {kind,summary:clip(`${noun} "${oneLine(match[2])}" ${match[3]}`),...(match[3]==='failed'?{failed:true as const}:{})};}
  if(/needs an answer/.test(lead))return {kind:'question',summary:clip(oneLine(first.split('\n')[0]||'Background work needs an answer'))};
  if(/delegated/.test(lead))return {kind:'agent',summary:clip(lead.replace(/^a /,'A '))};
  const line=clip(oneLine(first.split('\n').find(part=>part.trim())??lead))||'Background work ended';
  if(/\b(review|comment)/i.test(line))return {kind:'review',summary:line};
  if(/\b(mail|message from|sent you)/i.test(line))return {kind:'message',summary:line};
  if(/\bscheduled\b/i.test(line))return {kind:'schedule',summary:line};
  return {kind:'other',summary:line};
}

export function wakeIconName(kind:WakeKind,failed=false):WakeIconName {
  if(failed)return 'circle-alert';
  switch(kind){
    case 'command':return 'terminal';
    case 'checks-failed':return 'circle-alert';
    case 'checks-passed':return 'check';
    case 'pull-request':return 'pull-request';
    case 'review':return 'message-square';
    case 'message':return 'mail';
    case 'schedule':return 'calendar-clock';
    case 'agent':return 'bot';
    case 'monitor':return 'eye';
    case 'question':return 'message-circle';
    case 'other':return 'zap';
  }
}
