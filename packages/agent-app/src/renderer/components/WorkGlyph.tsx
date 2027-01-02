/**
 * #1354: work-log glyphs, the live activity shimmer and the spinner, ported from the reference design (MIT, see
 * THIRD_PARTY_NOTICES.md). Glyphs are 16px lucide icons at stroke 2 in a 24px slot; the shimmer is a bright copy of the
 * row that a soft window sweeps across (compositor-only transforms), paused off screen, in a hidden window and under
 * reduced motion.
 */
import React from 'react';
import {Bot,Brain,Check,CircleAlert,Eye,Globe,Hammer,ListTodo,LoaderCircle,MessageCircle,Search,SquarePen,Terminal,Wrench,X,Zap} from 'lucide-react';
import type {WorkEntryIconName} from './workLogModel';
import './work-log.css';

interface ObservedAnimation {element:HTMLElement|SVGElement;intersecting:boolean}
const animations=new Map<Element,ObservedAnimation>();
let observer:IntersectionObserver|null=null;
let reducedMotion:MediaQueryList|null=null;
let listening=false;
function updateAnimation(animation:ObservedAnimation) {
  const running=animation.intersecting&&document.visibilityState==='visible'&&!reducedMotion?.matches;
  animation.element.style.setProperty('--visible-animation-state',running?'running':'paused');
  animation.element.style.setProperty('--visible-animation-will-change',running?'transform':'auto');
}
const updateAnimations=()=>{for(const animation of animations.values())updateAnimation(animation);};
/** Ref callback: the element's animations run only while it is on screen and the window is visible. */
export function observeVisibleAnimation(element:HTMLElement|SVGElement|null) {
  if(element===null)return;
  element.style.setProperty('--visible-animation-state','paused');
  element.style.setProperty('--visible-animation-will-change','auto');
  if(typeof IntersectionObserver==='undefined')return;
  if(observer===null){
    reducedMotion=typeof window.matchMedia==='function'?window.matchMedia('(prefers-reduced-motion: reduce)'):null;
    reducedMotion?.addEventListener?.('change',updateAnimations);
    observer=new IntersectionObserver((entries,source)=>{
      if(source!==observer)return;
      for(const entry of entries){const animation=animations.get(entry.target);if(!animation)continue;animation.intersecting=entry.isIntersecting;updateAnimation(animation);}
    });
  }
  if(!listening){document.addEventListener('visibilitychange',updateAnimations);listening=true;}
  const animation={element,intersecting:false};
  animations.set(element,animation);
  observer.observe(element);
  return ()=>{
    if(animations.get(element)!==animation)return;
    animations.delete(element);
    observer?.unobserve(element);
    element.style.setProperty('--visible-animation-state','paused');
    element.style.setProperty('--visible-animation-will-change','auto');
    if(animations.size===0){
      observer?.disconnect();observer=null;
      reducedMotion?.removeEventListener?.('change',updateAnimations);reducedMotion=null;
      document.removeEventListener('visibilitychange',updateAnimations);listening=false;
    }
  };
}

function BrowserAppIcon({size}:{size:number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8.5 19H7.2C4.4 19 3 17.5 3 14.6V7.4C3 4.5 4.5 3 7.4 3h8.2C18.5 3 20 4.5 20 7.4v2.4"/>
    <circle cx="7.4" cy="7.2" r="0.75" fill="currentColor" stroke="none"/>
    <path d="M11.2 7.2h4.3"/>
    <path d="m12.4 11.4 7.5 2.6-3.4 1.6-1.5 3.6z" fill="currentColor" stroke="none"/>
  </svg>;
}
const LUCIDE={bot:Bot,brain:Brain,check:Check,'list-todo':ListTodo,'circle-alert':CircleAlert,eye:Eye,globe:Globe,hammer:Hammer,'message-circle':MessageCircle,search:Search,'square-pen':SquarePen,terminal:Terminal,wrench:Wrench,x:X,zap:Zap} as const;
/** One work-log glyph by name. */
export function WorkEntryIcon({name,size=16}:{name:WorkEntryIconName;size?:number}) {
  if(name==='browser')return <BrowserAppIcon size={size}/>;
  const Icon=LUCIDE[name];
  return <Icon size={size} strokeWidth={2} aria-hidden="true"/>;
}

/** A live row: its content, and while `active` the same content in full colour under a sweeping window. */
export function LiveActivity({active,children,className}:{active:boolean;children:(highlighted:boolean)=>React.ReactNode;className?:string}) {
  return <span ref={active?observeVisibleAnimation:undefined} className={`live-activity${className?' '+className:''}`} data-active={active||undefined}>
    {children(false)}
    {active&&<span aria-hidden="true" className="live-activity-focus"><span className="live-activity-focus-counter"><span className="live-activity-focus-aligned">{children(true)}</span></span></span>}
  </span>;
}

/** The work log's spinner: a circle that turns only while it is on screen. */
export function WorkSpinner({size=14,label='Working'}:{size?:number;label?:string}) {
  return <LoaderCircle ref={observeVisibleAnimation} size={size} strokeWidth={2} className="work-spinner" role="status" aria-label={label}/>;
}
