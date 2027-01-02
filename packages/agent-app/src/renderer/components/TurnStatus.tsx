import React,{useEffect,useRef,useState} from 'react';
import {startActiveInterval} from '../windowActivity';
import {CircleAlert,ChevronDown,ChevronRight} from 'lucide-react';
import {LiveActivity,WorkEntryIcon} from './WorkGlyph';
import {formatElapsed} from './workLogModel';
import {ProviderLogo} from './ProviderLogo';
import type {TimelineItem} from '../../shared/protocol';
import {announcements,createThrottledAnnouncer,formatClock,retryLabel,tailStatus,time,type AnnounceState} from './turnStatusModel';
import './turn-status.css';

/** #1354: the reference design's live text: a bright copy of the label under a sweeping window; still under reduced motion. */
export function Shimmer({children,active=true}:{children:React.ReactNode;active?:boolean}) {
  return <LiveActivity active={active} className="is-inline">{()=>children}</LiveActivity>;
}

/** A 1s clock that ticks only while the element is on screen and the window is visible (#1240: no timer otherwise). */
export function useVisibleNow(ref:React.RefObject<HTMLElement|null>,active=true):number {
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    if(!active)return;
    let stop:(()=>void)|undefined,onScreen=true;
    const tick=()=>setNow(Date.now());
    const sync=()=>{const run=onScreen&&document.visibilityState!=='hidden';if(run&&!stop){tick();stop=startActiveInterval(tick,1000,'visible');}else if(!run&&stop){stop();stop=undefined;}};
    const observer=typeof IntersectionObserver==='function'&&ref.current?new IntersectionObserver(entries=>{onScreen=entries.at(-1)?.isIntersecting??true;sync();}):null;
    if(observer&&ref.current)observer.observe(ref.current);
    document.addEventListener('visibilitychange',sync);sync();
    return()=>{observer?.disconnect();document.removeEventListener('visibilitychange',sync);stop?.();};
  },[active,ref]);
  return now;
}

/** The provider a starting turn waits on, for "Starting <provider>". */
export interface StartingProvider {id:string;name:string}
/** Transcript tail while a run is live (#1354, the reference design's live row): what the agent is doing when no row says it.
 *  Before the provider's first event it is starting ("Starting <provider>", its mark); then thinking (brain). A running
 *  tool, a streaming reasoning row and a streaming reply each show themselves, so the tail is quiet for them. */
export function WorkingTail({items,provider}:{items:readonly TimelineItem[];provider?:StartingProvider}) {
  const status=tailStatus(items);
  const last=items.at(-1),quiet=status.kind==='tool'||status.kind==='responding'||last?.kind==='reasoning'&&last.status==='running';
  let start=items.length-1;while(start>=0&&!(items[start].kind==='user'&&items[start].data?.steered!==true))start--;
  const starting=status.kind==='thinking'&&start===items.length-1&&!!provider;
  return <div className={`working-tail is-${starting?'starting':status.kind}`} data-testid="working-tail">
    {!quiet&&<WorkingLabel status={status} starting={starting?provider:undefined}/>}
  </div>;
}
function WorkingLabel({status,starting}:{status:ReturnType<typeof tailStatus>;starting?:StartingProvider}) {
  const ref=useRef<HTMLSpanElement>(null),now=useVisibleNow(ref,status.kind==='retry');
  const label=starting?`Starting ${starting.name}`:status.kind==='retry'?retryLabel(status.retryAt,now):status.label;
  const glyph=starting?<span className="work-glyph is-plain is-provider"><ProviderLogo id={starting.id} name={starting.name} size={16}/></span>:status.kind==='thinking'?<span className="work-glyph"><WorkEntryIcon name="brain"/></span>:null;
  return <span ref={ref} className="working-tail-line"><LiveActivity active={status.kind!=='approval'}>{()=><span className="work-line">{glyph}<span className="work-line-label">{label}</span></span>}</LiveActivity></span>;
}

/** #1371: the same working row after the turn ended, while the chat waits on background work it started:
 *  "Waiting on sleep 45" and how long it has waited ("0:23"). */
export function WaitingTail({label,since}:{label:string;since:string}) {
  const ref=useRef<HTMLDivElement>(null),now=useVisibleNow(ref),start=time(since);
  return <div ref={ref} className="working-tail is-waiting" role="status">
    <span className="working-tail-line"><Shimmer><span className="work-line-label">{label}</span></Shimmer></span>
    <span className="working-tail-time">· {formatClock(Number.isFinite(start)?Math.max(0,now-start):0)}</span>
  </div>;
}

/** Live turn header ("Working for 11m 31s" over a rule): ticks while on screen. `since` is the turn's first message, so a steer keeps the clock. */
export function LiveTurnHeader({since}:{since:string}) {
  const ref=useRef<HTMLDivElement>(null),now=useVisibleNow(ref),start=time(since);
  return <div ref={ref} className="turn-worked is-live" role="status">
    <span>Working for {formatElapsed(Number.isFinite(start)?Math.max(0,now-start):0)}</span>
  </div>;
}

export function FailedTools({count}:{count:number}) {
  return count>0?<span className="failed-tools"><CircleAlert size={14} aria-hidden="true"/>{count} failed</span>:null;
}

/** "Worked for 26s ›": folds a completed turn's activity and reasoning. The summary stays in the tooltip (#1354: the reference design's quiet fold). */
export function TurnHeader({durationMs,open,onToggle,summary,failed=0}:{durationMs:number|null;open:boolean;onToggle:()=>void;summary?:string;failed?:number}) {
  const Chevron=open?ChevronDown:ChevronRight;
  return <button type="button" className="turn-worked" aria-expanded={open} title={[open?'Hide this turn’s activity':'Show this turn’s activity',summary].filter(Boolean).join('\n')} onClick={onToggle}>
    <span className="turn-worked-label">{durationMs!=null?`Worked for ${formatElapsed(durationMs)}`:'Worked'}<Chevron className="turn-worked-chevron" size={14} aria-hidden="true"/></span>
    <FailedTools count={failed}/>
  </button>;
}

/** Visually hidden, throttled status for screen readers: run start/finish/failure, approvals, new tools. */
export function LiveAnnouncer({status,items}:{status?:string;items:readonly TimelineItem[]}) {
  const [text,setText]=useState('');
  const announcer=useRef<ReturnType<typeof createThrottledAnnouncer>|null>(null),state=useRef<AnnounceState|null>(null);
  useEffect(()=>{const value=createThrottledAnnouncer(setText);announcer.current=value;return()=>{value.dispose();announcer.current=null;};},[]);
  useEffect(()=>{const {messages,next}=announcements(state.current,status,items);state.current=next;for(const message of messages)announcer.current?.push(message);},[status,items]);
  return <div className="turn-live-region" role="status" aria-live="polite" aria-atomic="true">{text}</div>;
}
