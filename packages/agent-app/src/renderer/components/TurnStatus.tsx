import React,{useEffect,useRef,useState} from 'react';
import {startActiveInterval} from '../windowActivity';
import {CircleAlert,ChevronRight} from 'lucide-react';
import type {TimelineItem} from '../../shared/protocol';
import {announcements,createThrottledAnnouncer,formatDuration,retryLabel,tailStatus,time,type AnnounceState} from './turnStatusModel';
import './turn-status.css';
import './loaders.css';

/** Codex text shimmer for live labels; static under reduced motion (CSS). */
export function Shimmer({children,active=true}:{children:React.ReactNode;active?:boolean}) {
  return <span className={active?'shimmer-text':undefined}>{children}</span>;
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

/** Transcript tail while a run is live: what the agent is doing now ("Thinking", "Running npm test"). The elapsed time sits in the turn's "Working for" header. */
export function WorkingTail({items}:{items:readonly TimelineItem[]}) {
  const status=tailStatus(items);
  // A streaming reasoning row already says "Thinking" (and expands); the tail does not repeat it.
  const last=items.at(-1),quiet=last?.kind==='reasoning'&&last.status==='running'&&!!last.text.trim();
  return <div className={`working-tail is-${status.kind}`}>
    {!quiet&&<WorkingLabel status={status}/>}
  </div>;
}
function WorkingLabel({status}:{status:ReturnType<typeof tailStatus>}) {
  const ref=useRef<HTMLSpanElement>(null),now=useVisibleNow(ref,status.kind!=='approval');
  const label=status.kind==='retry'?retryLabel(status.retryAt,now):status.label;
  const since=status.since?time(status.since):NaN;
  // Design 2027-01: one loader per moment — thinking (three stepped dots), running (ring), waiting (still amber dot).
  return <>
    <Loader kind={status.kind}/>
    <span ref={ref}><Shimmer active={status.kind!=='approval'}>{label}</Shimmer></span>
    {status.kind!=='retry'&&Number.isFinite(since)&&<span className="working-tail-time">{formatDuration(Math.max(0,now-since))}</span>}
  </>;
}
/** The app's one loader glyph: `thinking` and `tool` move in 12 steps (no 60 Hz composite, #356); waiting states never move. */
export function Loader({kind,size=14}:{kind:'thinking'|'tool'|'responding'|'approval'|'retry'|'waiting';size?:number}) {
  return <span className={`loader is-${kind}`} style={{width:size,height:size}} aria-hidden="true">{kind==='thinking'&&<><i/><i/><i/></>}</span>;
}

/** Live turn header (Codex "Working for 11m 31s" with a rule): ticks while on screen. */
export function LiveTurnHeader({since}:{since:string}) {
  const ref=useRef<HTMLDivElement>(null),now=useVisibleNow(ref),start=time(since);
  return <div ref={ref} className="turn-worked is-live" role="status">
    <span>Working for {formatDuration(Number.isFinite(start)?Math.max(0,now-start):0)}</span>
  </div>;
}

export function FailedTools({count}:{count:number}) {
  return count>0?<span className="failed-tools"><CircleAlert size={14} aria-hidden="true"/>{count} failed</span>:null;
}

/** "Worked for 26s ›": folds a completed turn's activity and reasoning. Folded, it says what the work was. */
export function TurnHeader({durationMs,open,onToggle,summary,failed=0}:{durationMs:number|null;open:boolean;onToggle:()=>void;summary?:string;failed?:number}) {
  return <button type="button" className="turn-worked" aria-expanded={open} title={open?'Hide this turn’s activity':'Show this turn’s activity'} onClick={onToggle}>
    <span>{durationMs!=null?`Worked for ${formatDuration(durationMs)}`:'Worked'}</span>
    {!open&&summary&&<span className="turn-worked-summary"> · {summary}</span>}
    <FailedTools count={failed}/>
    <ChevronRight className="turn-worked-chevron" size={12} aria-hidden="true"/>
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
