/** Codex-style computer-use picture-in-picture (CUA-01/02/03/07/09) and the right-pane screenshot viewer (CUA-06). */
import {startActiveInterval} from '../windowActivity';
import React,{Suspense,lazy,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {AppWindow,Download,ExternalLink,Eye,Globe,Pause,PictureInPicture2,PanelRightOpen,Paperclip,Play,Square,X} from 'lucide-react';
import {invoke} from '../bridge';
import {setResourcesHidden,closeTab,getState,notifyError,notifySuccess,openTab,stopChat,type WorkspaceTab} from '../store';
import {useStoreSelector} from '../useStore';
import {stageAttachment} from '../composerBridge';
import {rememberProfile} from './BrowserTab';
import {ImageFile} from './ImageFile';
import type {ComputerPermissions} from '../../shared/domains/computer-protocol';
import {handlePreviewEvent} from '../previews';
import {clearDropPoint,inlineVisibility,floatSession,deviceSources,PIP_STACK_MAX,agentBrowserBinding,bindAgentBrowser,liveViewTabId,STACK_PEEK,STACK_WIDTH,dockedSessions,formatAge,frameFreshness,hostOf,mergeSources,firstSeenOrder,orderPipSources,pipPhase,type PipPhase,raiseSession,recentComputerSources,screenshotName,sessionKey,sessionTabId,setMinimized,setSnapshot,sourceKey,stackAnchor,stackHeight,stackWidth,toolImageUrl,useComputerUi,wireComputerEvents,type Box,type Freshness,type PipSource} from '../computerUse';
import {PIP_MAX_WIDTH,PIP_MIN_WIDTH,clampPipPosition,clampPipWidth,clearPipPlacement,exceedsDragThreshold,loadPipPlacement,resizePipPlacement,savePipPlacement,type PipPoint,type PipRect,type PipSize} from '../pipLayout';
import {AppGlyph} from './AppGlyph';
import './pip.css';
import {pipReserveFor} from '../pipReserve';
import {Tip} from './Tooltip';
import {useDeviceUi,wireDeviceEvents} from '../deviceSessions';
// #363: a device card shows the live feed; the decoder and its canvas load with the first device session.
const LazyDeviceThumb=lazy(()=>import('./devices/DeviceThumb'));

const loadImage=(id:string)=>invoke('computer.image',{id});
const STATUS_LABEL:Record<string,string>={live:'Live: the agent is controlling this session',stale:'Stale: no new frame lately',disconnected:'Disconnected: the live feed stopped',failed:'The last step failed'};
const FRESH_LABEL:Record<Freshness,string>={live:'Live',stale:'Stale',disconnected:'Disconnected',ended:'Ended'};

/** The data URL of a source's picture; undefined while it loads or when there is none. */
function useShotUrl(source:PipSource|undefined):string|undefined { return useShot(source).url; }
/** The picture plus whether loading it failed, so a card can say so instead of showing a skeleton forever. */
function useShot(source:PipSource|undefined):{url:string|undefined;failed:boolean} {
  const shot=source?.image,key=shot?.dataUrl??shot?.id;
  const [url,setUrl]=useState<string>(),[failed,setFailed]=useState(false);
  useEffect(()=>{
    setFailed(false);
    if(!shot){setUrl(undefined);return;}
    let live=true;
    toolImageUrl(shot,loadImage).then(value=>{if(live)setUrl(value);},()=>{if(live){setUrl(undefined);setFailed(true);}});
    return()=>{live=false;};
  },[key]);
  return {url:shot?.dataUrl??url,failed};
}
/** When this window saw the chat's run stop (0 if it has not): a session that ended then lingers as "Ended". */
function useRunEnd(chatId:string|null,running:boolean):number {
  const seen=useRef<{chatId:string|null;running:boolean;endedAt:number}>({chatId,running,endedAt:0});
  const mark=seen.current;
  if(mark.chatId!==chatId){mark.chatId=chatId;mark.running=running;mark.endedAt=0;}
  else if(mark.running&&!running){mark.endedAt=Date.now();mark.running=false;}
  else if(running){mark.running=true;mark.endedAt=0;}
  return mark.endedAt;
}
/** The chat's recently used apps and pages (pushed browser frames and transcript steps), newest first. */
function useChatSources(chatId:string|null):{sources:PipSource[];source?:PipSource;running:boolean} {
  const ui=useComputerUi();
  const items=useStoreSelector(state=>chatId?state.timelines[chatId]?.value:undefined);
  const status=useStoreSelector(state=>state.snapshot?.chats.find(chat=>chat.id===chatId)?.status);
  // Primitive selectors: the chat's scope decides its browser profile, and so the agent tab it is bound to.
  const folderId=useStoreSelector(state=>state.snapshot?.chats.find(chat=>chat.id===chatId)?.folderId??null);
  const projectId=useStoreSelector(state=>state.snapshot?.chats.find(chat=>chat.id===chatId)?.projectId??null);
  const known=useStoreSelector(state=>!!chatId&&!!state.snapshot?.chats.some(chat=>chat.id===chatId));
  const announced=chatId?ui.browsers[chatId]:undefined;
  const binding=useMemo(()=>chatId?agentBrowserBinding(chatId,known?{folderId,projectId}:undefined,announced):undefined,[chatId,known,folderId,projectId,announced]);
  const steps=useMemo(()=>items?recentComputerSources(items):[],[items]);
  const recent=chatId?ui.recentFrames[chatId]:undefined,latest=chatId?ui.frames[chatId]:undefined;
  const frames=useMemo(()=>recent??(latest?[latest]:[]),[recent,latest]);
  const sources=useMemo(()=>chatId?bindAgentBrowser(mergeSources(frames,steps),binding):[],[chatId,frames,steps,binding]);
  return {sources,source:sources[0],running:status==='running'||status==='stopping'};
}
function useNow(active:boolean,everyMs=1000):number {
  const [now,setNow]=useState(()=>Date.now());
  // startActiveInterval skips ticks while the window is inactive and catches up once when it is active again.
  useEffect(()=>{if(!active)return;setNow(Date.now());return startActiveInterval(()=>setNow(Date.now()),everyMs);},[active,everyMs]);
  // While nothing ticks the stored time is stale; read the clock so a reopened chat never judges sessions by it.
  return active?now:Date.now();
}

/** Opens the page the agent is looking at in the in-app browser: its own tab when one exists, else a new tab. */
export function visitSource(source:PipSource):void {
  const state=getState();
  if(source.owner&&source.profileId){
    rememberProfile(source.owner,source.profileId);
    const existing=state.tabs.find(tab=>tab.id===source.owner);
    // Never open a blank browser: with no tab and no page to show there is nothing to open.
    if(existing)openTab(existing);
    else if(source.url)openTab({id:source.owner,kind:'browser',browserProfileId:source.profileId,url:source.url,title:source.app||'Agent browser',chatId:source.chatId});
    return;
  }
  if(source.url) openTab({id:`browser:${crypto.randomUUID()}`,kind:'browser',browserProfileId:'personal',url:source.url,title:hostOf(source.url)||'Browser',chatId:source.chatId});
}
async function focusApp(app:string):Promise<void> { try{await invoke('computer.focusApp',{app});}catch(cause){notifyError(cause);} }
async function attachShot(source:PipSource,dataUrl:string):Promise<void> {
  const mime=source.image?.mime||dataUrl.slice(5,dataUrl.indexOf(';'))||'image/png',name=screenshotName(source,mime);
  try {
    const ref=await stageAttachment({chatId:source.chatId,name,mime,dataBase64:dataUrl.slice(dataUrl.indexOf(',')+1)});
    const taken=!window.dispatchEvent(new CustomEvent('muster:composer-add-context',{detail:{id:`computer-shot:${ref.id}`,chatId:source.chatId,type:'image',label:`Screenshot · ${source.app||source.label}`,source:{kind:'computer',app:source.app,url:source.url??''},attachment:ref,dataUrl},cancelable:true}));
    notifySuccess(taken?'Screenshot added to the chat.':'Screenshot saved to this chat. It appears in the composer when you reopen the chat.');
  } catch(cause){notifyError(cause);}
}
function exportShot(source:PipSource,dataUrl:string):void {
  const a=document.createElement('a');a.href=dataUrl;a.download=screenshotName(source,source.image?.mime);a.rel='noopener';document.body.appendChild(a);a.click();a.remove();
}
/** CUA-07: what macOS lets the computer-use helpers do; polled only while a desktop target is in view. */
function usePermissions(active:boolean):ComputerPermissions|undefined {
  const [perms,setPerms]=useState<ComputerPermissions>();
  useEffect(()=>{
    if(!active)return;let live=true;
    const probe=()=>void invoke('computer.permissions',undefined).then(value=>{if(live)setPerms(value);},()=>{});
    probe();const stop=startActiveInterval(probe,15_000);
    return()=>{live=false;stop();};
  },[active]);
  return perms;
}
function PermissionNotice({perms}:{perms:ComputerPermissions|undefined}) {
  if(!perms||perms.platform!=='darwin')return null;
  const denied=(['accessibility','screen'] as const).filter(pane=>perms[pane]==='denied'||perms[pane]==='restricted');
  if(!denied.length)return null;
  return <div className="pip-permission" role="alert">
    <span>{denied.map(pane=>pane==='screen'?'Screen Recording':'Accessibility').join(' and ')} {denied.length>1?'are':'is'} off for Muster, so the agent cannot {denied.includes('screen')?'see':'control'} the screen.</span>
    {denied.map(pane=><button key={pane} type="button" className="pip-link" onClick={()=>void invoke('computer.openPermissionSettings',{pane}).catch(notifyError)}>Open {pane==='screen'?'Screen Recording':'Accessibility'} settings</button>)}
  </div>;
}

function ControlButtons({source,owner,running,compact=false}:{source:PipSource;owner:'agent'|'user';running:boolean;compact?:boolean}) {
  const [busy,setBusy]=useState(false);
  const setOwner=async(next:'agent'|'user')=>{setBusy(true);try{await invoke('computer.control',{chatId:source.chatId,owner:next});}catch(cause){notifyError(cause);}finally{setBusy(false);}};
  return <>
    {owner==='agent'
      ?<button type="button" className="pip-action" disabled={busy} title="Keep agent input paused until you resume it" onClick={()=>void setOwner('user')}><Pause size={12}/>{compact?null:'Pause input'}</button>
      :<button type="button" className="pip-action is-primary" disabled={busy} title="Resume agent input" onClick={()=>void setOwner('agent')}><Play size={12}/>{compact?null:'Resume input'}</button>}
    {running&&<button type="button" className="pip-action" title="Stop this run" onClick={()=>void stopChat(source.chatId)}><Square size={12}/>{compact?null:'Stop'}</button>}
  </>;
}

/** Where the stack sits now: measured from the summary card and the conversation (see stackAnchor), or parked
 *  where the user dropped it (see pipLayout). */
const rectOf=(el:Element|null|undefined):Box|undefined=>{
  if(!el)return undefined;const r=el.getBoundingClientRect();
  return r.width>0&&r.height>0?{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}:undefined;
};
const windowRect=():PipRect=>({left:0,top:0,width:window.innerWidth,height:window.innerHeight});
/** Manual placement is window-relative. Pane widths and composer height only
 * constrain automatic placement, never a user's drop. */
type Placement = PipPoint & {width:number};
const keepInWindow=(point:PipPoint,size:PipSize)=>clampPipPosition(point,size,windowRect(),0,0);
function measureStack(count:number,position:Placement|undefined):{right:number;top:number;width:number} {
  if(typeof document==='undefined')return {right:14,top:56,width:STACK_WIDTH};
  const center=document.querySelector<HTMLElement>('main.center')??document.querySelector<HTMLElement>('.center');
  const card=rectOf(center?.querySelector('.summary-card:not([hidden])')),box=rectOf(center);
  const css=center?getComputedStyle(center):undefined;
  const px=(name:string,fallback:number)=>{const value=parseFloat(css?.getPropertyValue(name)??'');return Number.isFinite(value)?value:fallback;};
  const width=position?.width??stackWidth(card),size={width,height:stackHeight(width,count)};
  if(position){const origin=keepInWindow(position,size);return {right:Math.max(0,window.innerWidth-origin.x-width),top:origin.y,width};}
  return {...stackAnchor(box,card,{top:px('--summary-top',56),bottom:px('--summary-bottom',16)},size,window.innerWidth),width};
}
function useStackAnchor(active:boolean,count:number,position:Placement|undefined,frozen:React.MutableRefObject<boolean>) {
  const [anchor,setAnchor]=useState(()=>measureStack(count,position));
  useLayoutEffect(()=>{
    if(!active)return;
    const update=()=>{if(frozen.current)return;setAnchor(prev=>{const next=measureStack(count,position);return prev.right===next.right&&prev.top===next.top&&prev.width===next.width?prev:next;});};
    update();
    window.addEventListener('resize',update);
    // The summary card folds, grows and hides without a window resize; a light poll follows it.
    const stopPoll=startActiveInterval(update,700);
    const center=document.querySelector('main.center');
    const observer=typeof ResizeObserver==='undefined'||!center?undefined:new ResizeObserver(update);
    if(center)observer?.observe(center);
    return()=>{window.removeEventListener('resize',update);stopPoll();observer?.disconnect();};
  },[active,count,position]);
  return [anchor,setAnchor] as const;
}

/** #1315: the whole stack is one drag owner. A press on any card starts it; once the pointer passes the drag threshold the
 * stack element (which is never moved or re-parented) captures the pointer, and window listeners follow it. Only pointerup
 * (drop), pointercancel and Escape end a drag: a re-render that moves card elements, or a lost capture, never cancels it.
 * The grabbed pixel stays under the pointer, the drop uses the release coordinates even if a move was coalesced, and a drag
 * never opens the underlying tab. Nothing is written back (anchor, placement) until the drop. */
function usePipDrag(stack:React.RefObject<HTMLDivElement|null>,frozen:React.MutableRefObject<boolean>,onDrop:(target:PipPoint,width:number)=>void) {
  const live=useRef<{id:number;start:PipPoint;box:DOMRect;off:()=>void}|null>(null);
  const dragged=useRef(false);
  const [dragging,setDragging]=useState(false);
  const drop=useRef(onDrop);drop.current=onDrop;
  const target=(drag:{start:PipPoint;box:DOMRect},point:PipPoint,height=drag.box.height)=>
    keepInWindow({x:drag.box.left+point.x-drag.start.x,y:drag.box.top+point.y-drag.start.y},{width:drag.box.width,height});
  const end=(release?:PipPoint)=>{
    const drag=live.current;if(!drag)return;
    live.current=null;drag.off();frozen.current=false;
    const el=stack.current;
    try{if(el?.hasPointerCapture(drag.id))el.releasePointerCapture(drag.id);}catch{}
    if(release&&dragged.current){
      const next=target(drag,release,el?.getBoundingClientRect().height);
      // Paint the drop spot before the transform goes, so no frame shows the stack back at its old spot.
      if(el){el.style.top=next.y+'px';el.style.right=Math.max(0,window.innerWidth-next.x-drag.box.width)+'px';}
      drop.current(next,drag.box.width);
    }
    if(el){el.classList.remove('is-dragging');el.style.transform='';}
    setDragging(false);
  };
  useEffect(()=>()=>{live.current?.off();live.current=null;frozen.current=false;},[]);
  return {
    dragging,
    wasDrag:()=>dragged.current,
    onPointerDown:(event:React.PointerEvent<HTMLElement>)=>{
      const el=stack.current,card=(event.target as Element|null)?.closest?.('.pip-card-main');
      if(!el||live.current||event.button!==0||!event.isPrimary||!card||!el.contains(card)||card.closest('.pip-card.is-docked'))return;
      dragged.current=false;frozen.current=true;
      const id=event.pointerId,start={x:event.clientX,y:event.clientY};
      const move=(e:PointerEvent)=>{
        const drag=live.current;if(!drag||e.pointerId!==id)return;
        const point={x:e.clientX,y:e.clientY};
        if(!dragged.current){
          if(!exceedsDragThreshold(start,point))return;
          dragged.current=true;setDragging(true);el.classList.add('is-dragging');
          // Captured only once it is a drag, so a plain click still lands on the card it pressed.
          try{el.setPointerCapture(id);}catch{}
        }
        const next=target(drag,point);
        el.style.transform=`translate3d(${next.x-drag.box.left}px,${next.y-drag.box.top}px,0)`;
      };
      const up=(e:PointerEvent)=>{if(e.pointerId===id)end({x:e.clientX,y:e.clientY});};
      const cancel=(e:PointerEvent)=>{if(e.pointerId===id)end();};
      const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&dragged.current){e.preventDefault();e.stopPropagation();end();}};
      window.addEventListener('pointermove',move);
      window.addEventListener('pointerup',up);
      window.addEventListener('pointercancel',cancel);
      window.addEventListener('keydown',key,true);
      const off=()=>{
        window.removeEventListener('pointermove',move);
        window.removeEventListener('pointerup',up);
        window.removeEventListener('pointercancel',cancel);
        window.removeEventListener('keydown',key,true);
      };
      live.current={id,start,box:el.getBoundingClientRect(),off};
    },
  };
}

type DragHandlers=ReturnType<typeof usePipDrag>;
/** One live thumbnail in the cluster. Front card opens its tab; a back card comes to the front. */
function PipCard({source,depth,count,docked,freshness,owner,now,drag}:{source:PipSource;depth:number;count:number;docked:boolean;freshness:Freshness;owner:'agent'|'user';now:number;drag:Pick<DragHandlers,'wasDrag'>}) {
  const {url,failed:imageFailed}=useShot(source);
  const isDevice=source.target==='device'&&!!source.deviceId;
  const ended=freshness==='ended';
  const front=depth===0,title=sourceTitle(source);
  const age=source.at?formatAge(now-source.at):'';
  // The corner dot means "live" and only exists while the session is live; an ended card shows an "Ended" label instead.
  const status=ended?undefined:front&&source.failed?'failed':front&&freshness==='live'?'live':front&&(freshness==='stale'||freshness==='disconnected')?freshness:undefined;
  const tip=[title,source.failed?`Failed: ${source.failed}`:source.label,front&&age?`${ended?'Last frame':'Frame'} ${age}`:'',ended?'Session ended':''].filter(Boolean).join(' · ');
  const open=()=>openSessionTab(source);
  const click=(event:React.MouseEvent)=>{if(event.detail && drag.wasDrag())return;if(front||count===1)open();else raiseSession(sessionKey(source));};
  return <div className={`pip-card${front?' is-front':''}${front&&owner==='user'?' is-user':''}${docked?' is-docked':''}`} style={{'--depth':docked?0:depth,zIndex:docked?0:count-depth} as React.CSSProperties} data-session={sessionKey(source)} data-docked={docked||undefined}>
    <button type="button" className="pip-card-main" tabIndex={docked?-1:0} title={tip} data-status={status}
      aria-label={front?`Open ${title} in the sidebar: ${source.failed?`failed, ${source.failed}`:source.label}`:`Bring ${title} to the front`}
      onClick={click}>
      {isDevice?<Suspense fallback={<span className="pip-empty is-starting"><span className="pip-skeleton" aria-hidden="true"/></span>}><LazyDeviceThumb deviceId={source.deviceId!} active={front&&!docked}/></Suspense>
        :url?<img src={url} alt="" draggable={false} decoding="async"/>:<span className={`pip-empty${ended||imageFailed?'':' is-starting'}`} role="status">{ended||imageFailed?<span className="pip-empty-text">{imageFailed?'Preview unavailable':'No preview captured'}</span>:<><span className="pip-skeleton" aria-hidden="true"/><span className="pip-empty-text">Starting…</span></>}</span>}
      {ended&&<span className="pip-ended-badge">Ended</span>}
      {status&&<span className={`pip-card-status is-${status}`} role="img" aria-label={STATUS_LABEL[status]} title={STATUS_LABEL[status]}/>}
    </button>
    {!front&&!docked&&<button type="button" className="pip-open" aria-label={`Open ${title} in the sidebar`} title="Open in the sidebar" onClick={open}><PanelRightOpen size={12} strokeWidth={2.2}/></button>}
  </div>;
}
/** Live sessions age from their last frame; once the session is over it is simply "ended". */
const freshnessOf=(source:PipSource,running:boolean,now:number,runEndedAt:number):Freshness=>source.target==='device'?(source.deviceState==='error'?'disconnected':source.deviceState==='reconnecting'?'stale':'live'):pipPhase(source,running,now,runEndedAt)==='live'?frameFreshness(now-source.at,true):'ended';
const sourceTitle=(source:PipSource)=>source.target==='device'?source.app||'Device':source.target==='browser'?(source.url?hostOf(source.url):source.app&&source.app!=='Browser'?source.app:'Browser'):source.app||'Computer';

/** Opens a session in the right sidebar as its own tab (the sidebar opens if it was closed), or focuses the tab it already has. */
export function openSessionTab(source:PipSource):void {
  if(source.target==='device'&&source.deviceId){openTab({id:sessionTabId(source),kind:'device',deviceId:source.deviceId,title:sourceTitle(source)});return;}
  if(source.target==='browser'&&source.owner&&source.profileId&&(source.url||getState().tabs.some(tab=>tab.id===source.owner))){visitSource(source);return;}
  // The picture-only view never takes the agent tab's id: that id belongs to the live browser tab.
  openTab({id:source.target==='browser'?liveViewTabId(source):sessionTabId(source),kind:'liveView',title:sourceTitle(source),chatId:source.chatId});
}
/** A transcript screenshot opens as a tab too; the picture is held in the UI store, never in the saved workspace. */
export function openScreenshotTab(source:PipSource):void {
  const id=`shot:${source.chatId}:${source.itemId??source.at}:${(source.image?.id??'').slice(0,12)}`.replace(/[^a-zA-Z0-9_.:-]+/g,'-');
  setSnapshot(id,source);
  openTab({id,kind:'liveView',title:`Screenshot · ${sourceTitle(source)}`,chatId:source.chatId});
}

/** The sidebar tab that is on screen right now, or null when the sidebar is closed or showing something else. */
const selectVisibleTab=(state:ReturnType<typeof getState>)=>!state.resourcesHidden&&state.rightPaneMode==='resources'&&state.screen==='work'?state.activeTabId:null;

/** The virtualized live row owns this preview. Leaving the viewport or unmounting
 * releases the same session to the floating player without starting a new page. */
export function InlineSession({chatId}:{chatId:string}) {
  const {source}=useChatSources(chatId);
  const now=useNow(!!source);
  const visibleTab=useStoreSelector(selectVisibleTab);
  const ui=useComputerUi();
  if(!source?.image || pipPhase(source,true,now)!=='live' || visibleTab===sessionTabId(source))return null;
  const key=sessionKey(source);
  if(ui.floatingSession===key)return null;
  return <LiveFrame key={key} source={source} now={now} owner={ui.control[chatId]??'agent'}/>;
}

function LiveFrame({source,now,owner}:{source:PipSource;now:number;owner:'agent'|'user'}) {
  const ref=useRef<HTMLElement>(null);
  const {url,failed}=useShot(source);
  const key=sessionKey(source);
  useLayoutEffect(()=>{
    const node=ref.current;
    if(!node || typeof IntersectionObserver==='undefined')return;
    const observer=new IntersectionObserver(([entry])=>{
      if(entry)inlineVisibility(key,entry.isIntersecting && entry.intersectionRatio>=0.25);
    },{root:node.closest('.timeline'),threshold:[0,0.25]});
    observer.observe(node);
    return ()=>{observer.disconnect();inlineVisibility(key,false);};
  },[key]);
  const title=source.target==='browser' && source.app && source.app!=='Browser'?source.app:sourceTitle(source);
  const status=failed||source.failed?'failed':frameFreshness(now-source.at,true);
  const start=useRef<{x:number;y:number;rx:number;ry:number;width:number}|undefined>(undefined);
  const ghost=useRef<HTMLImageElement|null>(null);
  const clearGhost=()=>{
    ref.current?.removeAttribute('data-lifted');
    ghost.current?.remove();ghost.current=null;start.current=undefined;
  };
  useEffect(()=>clearGhost,[]);
  const moved=useRef(false);
  const float=(point?:PipPoint)=>{raiseSession(key);floatSession(key,point);};
  return <section className="inline-session" ref={ref} aria-label={`Live preview of ${title}`}>
    <div className="inline-session-head">
      <AppGlyph app={source.app} target={source.target} size={15}/>
      <strong title={source.label}>{title}</strong>
      <span className="inline-session-state" data-state={status}>{owner==='user'?'You have control':status==='live'?'Live':status==='failed'?'Failed':status==='stale'?'Last frame':'Disconnected'}</span>
    </div>
    <button className="inline-session-frame" type="button" aria-label={`Expand ${title}`} title="Drag to float or click to open"
      onPointerDown={e=>{if(e.button!==0)return;const b=e.currentTarget.getBoundingClientRect();
        start.current={x:e.clientX,y:e.clientY,width:b.width,rx:(e.clientX-b.left)/b.width,ry:(e.clientY-b.top)/b.height};
        moved.current=false;if(e.isTrusted)e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={e=>{
        const origin=start.current;if(!origin)return;
        const point={x:e.clientX,y:e.clientY};
        if(!moved.current && !exceedsDragThreshold(origin,point))return;
        moved.current=true;
        if(!ghost.current && url){
          // Move one painted image. Only scale eases, anchored to the exact grab
          // point. Translations follow pointer events without interpolation or a timer.
          const img=e.currentTarget.querySelector('img')!.cloneNode(false) as HTMLImageElement;
          img.className='pip-drag-preview';
          img.style.width=STACK_WIDTH+'px';
          img.style.transformOrigin=`${origin.rx*100}% ${origin.ry*100}%`;
          img.style.setProperty('--lift-scale',String(origin.width/STACK_WIDTH));
          document.body.append(img);
          ref.current?.setAttribute('data-lifted','');
          ghost.current=img;
        }
        if(ghost.current)ghost.current.style.translate=`${point.x-origin.rx*STACK_WIDTH}px ${point.y-origin.ry*stackHeight(STACK_WIDTH,1)}px`;
      }}
      onPointerUp={e=>{
        const origin=start.current;clearGhost();
        if(origin && moved.current)float({x:e.clientX+(.5-origin.rx)*STACK_WIDTH,y:e.clientY+(.5-origin.ry)*stackHeight(STACK_WIDTH,1)});
      }}
      onPointerCancel={clearGhost} onLostPointerCapture={clearGhost}
      onClick={e=>{if(!e.detail||!moved.current)openSessionTab(source);}}>
      {url?<img alt="" src={url} draggable={false} decoding="async"/>:failed?'Preview unavailable':'Loading preview…'}
    </button>
    <div className="inline-session-actions">
      <ControlButtons source={source} owner={owner} running/>
      <Tip label="Float preview"><button type="button" className="icon-button" aria-label="Float preview" onClick={()=>float()}><PictureInPicture2 size={16}/></button></Tip>
      <Tip label="Open in sidebar"><button type="button" className="icon-button" aria-label="Open live preview in sidebar" onClick={()=>openSessionTab(source)}><PanelRightOpen size={16}/></button></Tip>
    </div>
  </section>;
}

/** Space to keep beside the transcript so the preview card never covers its text, or undefined when it does not
 *  overlap the (centred, max-width) column at all, or when reserving would leave the transcript too narrow to read. */
function pipReserve(center:HTMLElement,anchor:{right:number;width:number},side:'left'|'right',minColumn?:number):{side:'left'|'right';px:number}|undefined {
  // The column centres inside the timeline's content box: the pane minus the summary card's own reserve (its padding).
  const timeline=center.querySelector<HTMLElement>('.chat > .timeline-shell > .timeline');
  const pad=timeline?getComputedStyle(timeline):undefined,box=center.getBoundingClientRect();
  const left=box.left+(parseFloat(pad?.paddingLeft??'')||0),right=box.right-(parseFloat(pad?.paddingRight??'')||0);
  return pipReserveFor({left,right,width:right-left},parseFloat(getComputedStyle(center).getPropertyValue('--timeline-max'))||804,window.innerWidth,anchor,side,minColumn);
}

/** Codex-style picture-in-picture: a frameless cluster of live window thumbnails at the conversation's right,
 *  under the summary card; one card per app or page the agent used lately. The user can raise any card, drag the
 *  cluster to a corner, and open a session as a sidebar tab, at which point its card steps aside. */
export function ComputerPip({paneVisible=true,onDocked}:{paneVisible?:boolean; onDocked?:(key:string|undefined)=>void}={}) {
  const chatId=useStoreSelector(state=>state.activeChatId);
  const screen=useStoreSelector(state=>state.screen);
  const visibleTabId=useStoreSelector(selectVisibleTab);
  const ui=useComputerUi();
  const {sources:recent,running}=useChatSources(chatId);
  const runEndedAt=useRunEnd(chatId,running);
  // Only a session that is live now, or ended moments ago, gets a card; the rest of the transcript's history does not.
  const clock=useNow(recent.some(candidate=>pipPhase(candidate,running,Date.now(),runEndedAt)!=='gone'));
  const devices=useDeviceUi().sessions;
  // Device sessions are live until closed (no transcript history to age out); they share the stack with browser and app cards.
  const sources=useMemo(()=>[...deviceSources(devices,chatId),...recent.filter(candidate=>pipPhase(candidate,running,clock,runEndedAt)!=='gone')].sort((a,b)=>b.at-a.at),[devices,chatId,recent,running,clock,runEndedAt]);
  useEffect(()=>wireComputerEvents(handlePreviewEvent),[]);
  useEffect(()=>wireDeviceEvents(),[]);
  const cards=useMemo(()=>orderPipSources(sources,ui.raised).slice(0,PIP_STACK_MAX),[sources,ui.raised]);
  // Front-to-back is style (depth, z-index); the elements keep a stable order so a new frame never moves them (#1315).
  const firstSeen=useRef(new Map<string,number>());
  const rendered=useMemo(()=>firstSeenOrder(cards,sessionKey,firstSeen.current),[cards]);
  const docked=useMemo(()=>dockedSessions(cards,paneVisible?visibleTabId:null),[cards,visibleTabId,paneVisible]);
  const dockedKey=docked.values().next().value;
  useLayoutEffect(()=>{onDocked?.(dockedKey);},[dockedKey,onDocked]);
  const open=cards.filter(card=>!docked.has(sessionKey(card)) && sessionKey(card)!==ui.inlineSession);
  const source=open[0]??cards[0];
  const now=clock;
  const shown=screen==='work'&&!!source;
  const perms=usePermissions(shown&&open.some(card=>card.target==='computer'));
  // Where the user left the preview survives a reload of this window: it is read once here, put back as soon as a session is live, and forgotten when the preview goes back to the chat.
  const [position,setPositionState]=useState<Placement|undefined>(()=>{const kept=loadPipPlacement();return kept?{...keepInWindow(kept,{width:kept.width,height:stackHeight(kept.width,1)}),width:clampPipWidth(kept.width,window.innerWidth)}:undefined;});
  const restoring=useRef(!!position);
  const setPosition=(next:Placement|undefined)=>{setPositionState(next);if(next)savePipPlacement(next);else clearPipPlacement();};
  useLayoutEffect(()=>{if(restoring.current)return;setPosition(undefined);},[chatId]);
  useLayoutEffect(()=>{if(restoring.current)return;if(!ui.floatingSession)setPosition(undefined);},[ui.floatingSession]);
  useLayoutEffect(()=>{
    if(!restoring.current||!source)return;
    restoring.current=false;
    if(!ui.floatingSession)floatSession(sessionKey(source));
  },[source,ui.floatingSession]);
  const frozen=useRef(false),stack=useRef<HTMLDivElement>(null);
  // A blank launcher should not compete with a new live session. Never hide an open resource.
  const lastRun=useRef<string|null>(null);
  useEffect(()=>{
    if(!running){lastRun.current=null;return;}
    if(!source || lastRun.current===chatId)return;
    lastRun.current=chatId;
    if(!getState().tabs.length && !getState().resourcesHidden && getState().rightPaneMode==='resources')setResourcesHidden(true);
  },[running,chatId,!!source]);
  useLayoutEffect(()=>{
    if(!ui.dropPoint || !source || ui.floatingSession!==sessionKey(source))return;
    const size={width:STACK_WIDTH,height:stackHeight(STACK_WIDTH,open.length)};
    const next=keepInWindow({x:ui.dropPoint.x-size.width/2,y:ui.dropPoint.y-size.height/2},size);
    setPosition({...next,width:size.width});clearDropPoint();
  },[ui.dropPoint,ui.floatingSession,source,open.length]);
  useEffect(()=>{
    if(!source && !running && ui.floatingSession?.startsWith(chatId+'|'))floatSession();
  },[running,chatId,ui.floatingSession,source]);
  const [anchor,setAnchor]=useStackAnchor(shown,ui.minimized?1:Math.max(1,open.length),position,frozen);
  useLayoutEffect(()=>{
    const center=document.querySelector<HTMLElement>('main.center')??document.querySelector<HTMLElement>('.center');
    if(!center)return;
    const active=shown&&open.length&&!ui.minimized&&!position,side='right';
    const reserve=active?pipReserve(center,anchor,side):undefined;
    const clear=()=>{
      delete center.dataset.pipSide;center.style.removeProperty('--pip-reserve');
      delete center.dataset.pipBlock;center.style.removeProperty('--pip-block-reserve');
    };
    clear();
    if(reserve){
      center.dataset.pipSide=reserve.side;
      center.style.setProperty('--pip-reserve',`${reserve.px}px`);
    }else if(active&&pipReserve(center,anchor,side,-Infinity)){
      // Clearing the card sideways would squeeze the text below 440px. Keep the scroll viewport
      // above or below it instead, so scrolling cannot bring transcript text underneath the card.
      const shell=center.querySelector<HTMLElement>('.chat > .timeline-shell');
      if(shell){
        const box=shell.getBoundingClientRect(),height=Math.max(stackHeight(anchor.width,open.length),stack.current?.getBoundingClientRect().height??0);
        const top=Math.max(0,anchor.top+height+8-box.top),bottom=Math.max(0,box.bottom-anchor.top+8);
        center.dataset.pipBlock=top<=bottom?'top':'bottom';
        center.style.setProperty('--pip-block-reserve',`${Math.ceil(Math.min(top,bottom))}px`);
      }
    }
    return clear;
  },[shown,open.length,ui.minimized,position,anchor]);
  const drag=usePipDrag(stack,frozen,(target,width)=>{
    if(source)floatSession(sessionKey(source));
    setPosition({...target,width});setAnchor({right:Math.max(0,window.innerWidth-target.x-width),top:target.y,width});
  });
  const resize=useRef<{id:number;x:number;placement:Placement}|null>(null);
  const resized=(placement:Placement,dx:number)=>resizePipPlacement(placement,dx,width=>stackHeight(width,open.length),windowRect());
  // Keep live frames moving without rebuilding the transcript or writing preferences on every pointer event.
  const paintResize=(next:Placement)=>{
    const el=stack.current;if(!el)return;
    el.style.width=next.width+'px';el.style.top=next.y+'px';
    el.style.right=Math.max(0,window.innerWidth-next.x-next.width)+'px';
    const cards=el.querySelector<HTMLElement>('.pip-cards');
    if(cards)cards.style.height=stackHeight(next.width,open.length)+'px';
  };
  const endResize=(id:number,x?:number)=>{
    const start=resize.current;if(!start||id!==start.id)return;
    resize.current=null;frozen.current=false;
    const next=x===undefined?start.placement:resized(start.placement,x-start.x);
    paintResize(next);
    if(x!==undefined)setPosition(next);
  };
  useLayoutEffect(()=>{
    if(resize.current&&(!shown||ui.minimized||!position||!open.length))endResize(resize.current.id);
  },[shown,ui.minimized,!!position,open.length]);
  const [busy,setBusy]=useState(false);
  if(!shown||!source)return null;
  const deviceSession=source.target==='device'?devices.find(session=>session.deviceId===source.deviceId):undefined;
  const owner=deviceSession?deviceSession.control:ui.control[source.chatId]??'agent';
  const freshness=freshnessOf(source,running,now,runEndedAt);
  const title=sourceTitle(source);
  // A device the user opened has no agent to take control from; an agent's device session has its own lease.
  const canTakeControl=!deviceSession||!!deviceSession.chatId;
  const setOwner=async(next:'agent'|'user')=>{setBusy(true);try{if(deviceSession)await invoke('devices.control',{id:deviceSession.deviceId,owner:next});else await invoke('computer.control',{chatId:source.chatId,owner:next});}catch(cause){notifyError(cause);}finally{setBusy(false);}};
  if(!open.length && !docked.size)return null;
  if(!open.length) return <div className="pip-stack is-empty" aria-hidden="true" ref={stack} style={{top:anchor.top,right:anchor.right,width:anchor.width}}>
    <div className="pip-cards" style={{height:stackHeight(anchor.width,1)}}>{rendered.map(card=><PipCard key={sourceKey(card)} source={card} depth={0} count={1} docked freshness={freshness} owner={owner} now={now} drag={drag}/>)}</div>
  </div>;
  if(ui.minimized) return <button type="button" className={`pip-pill is-${freshness}`} style={{top:anchor.top,right:anchor.right}} title={`Show the live view · ${source.label}`} aria-label={`Show computer use: ${source.label}`} onClick={()=>setMinimized(false)}>
    <span className="pip-dot" aria-hidden="true"/><AppGlyph app={source.app} target={source.target} size={14}/><span className="pip-pill-title">{title}</span>{open.length>1&&<span className="pip-pill-count">+{open.length-1}</span>}
  </button>;
  const peek=STACK_PEEK*(open.length-1);
  const depthOf=new Map(open.map((card,index)=>[sessionKey(card),index] as const));
  return <div ref={stack} className={`pip-stack is-${freshness}${position?' is-placed':''}${drag.dragging?' is-dragging':''}`} style={{top:anchor.top,right:anchor.right,width:anchor.width}} onPointerDown={drag.onPointerDown} role="region" aria-label={`Computer use: ${open.map(sourceTitle).join(', ')}`} data-owner={owner} data-count={open.length}>
    <div className="pip-cards" style={{height:stackHeight(anchor.width,open.length)}}>
      {rendered.map(card=>{const key=sessionKey(card),isDocked=docked.has(key)||key===ui.inlineSession;return <PipCard key={sourceKey(card)} source={card} depth={depthOf.get(key)??0} count={open.length} docked={isDocked} freshness={freshness} owner={owner} now={now} drag={drag}/>;})}
    </div>
    <div className="pip-controls" style={{top:peek+6}}>
      {ui.floatingSession===sessionKey(source)&&running&&<Tip label="Return preview to chat"><button type="button" className="pip-control" aria-label="Return preview to chat" onClick={()=>floatSession()}><PictureInPicture2 size={14}/></button></Tip>}
      <Tip label="Hide the live view"><button type="button" className="pip-control" aria-label="Hide the live view" onClick={()=>setMinimized(true)}><X size={12} strokeWidth={2.2}/></button></Tip>
      {canTakeControl&&(owner==='agent'
        ?<Tip label="Pause agent input"><button type="button" className="pip-control" aria-label="Pause agent input" disabled={busy} onClick={()=>void setOwner('user')}><Pause size={12} strokeWidth={2.2}/></button></Tip>
        :<Tip label="Resume agent input"><button type="button" className="pip-control is-user" aria-label="Resume agent input" disabled={busy} onClick={()=>void setOwner('agent')}><Play size={12} strokeWidth={2.2}/></button></Tip>)}
    </div>
    {position&&<div className="pip-resize" role="slider" tabIndex={0} aria-label="Resize the live view"
      title="Drag to resize · Double-click for default size · Option or Alt + arrows to move"
      aria-description="Use arrow keys to resize. Hold Alt to move or Shift for a larger step. Home and End choose the minimum and maximum sizes."
      aria-orientation="horizontal" aria-valuemin={PIP_MIN_WIDTH} aria-valuemax={PIP_MAX_WIDTH}
      aria-valuenow={position.width} aria-valuetext={`${position.width} pixels wide`}
      onDoubleClick={()=>setPosition(resized(position,STACK_WIDTH-position.width))}
      onPointerDown={event=>{
        if(event.button!==0||!event.isPrimary||resize.current)return;
        event.preventDefault();event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId);
        resize.current={id:event.pointerId,x:event.clientX,placement:position};frozen.current=true;
      }}
      onPointerMove={event=>{
        const drag=resize.current;
        if(drag&&drag.id===event.pointerId)paintResize(resized(drag.placement,event.clientX-drag.x));
      }}
      onPointerUp={event=>endResize(event.pointerId,event.clientX)}
      onPointerCancel={event=>endResize(event.pointerId)}
      onLostPointerCapture={event=>endResize(event.pointerId)}
      onKeyDown={event=>{
        if(resize.current)return;
        const step=event.shiftKey?64:event.altKey?8:16;
        const dx=event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0;
        const dy=event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:0;
        if(!dx&&!dy&&event.key!=='Home'&&event.key!=='End')return;
        event.preventDefault();event.stopPropagation();
        if(event.altKey&&(dx||dy)){
          const at=keepInWindow({x:position.x+dx,y:position.y+dy},{width:position.width,height:stackHeight(position.width,open.length)});
          setPosition({...at,width:position.width});
        }else{
          const delta=event.key==='Home'?PIP_MIN_WIDTH-position.width:event.key==='End'?PIP_MAX_WIDTH-position.width:dx-dy;
          setPosition(resized(position,delta));
        }
      }}/>}
    <PermissionNotice perms={perms}/>
  </div>;
}

/** What the viewer says when it has no picture: starting while live, otherwise why there is none. */
function viewerEmpty(source:PipSource|undefined,shot:boolean,live:boolean,imageFailed:boolean):string {
  if(shot)return source?imageFailed?'This screenshot could not be loaded.':'Loading the screenshot…':'This screenshot is no longer in memory.';
  if(!source)return 'This session has ended. Its screenshots are in the conversation.';
  if(imageFailed)return 'The last screenshot could not be loaded.';
  if(source.image)return 'Loading the screenshot…';
  return live?'Starting…':'This session ended before a screenshot was captured.';
}
/** A session (or one transcript screenshot) as a right-sidebar tab: the live feed with zoom, Visit/Open app, attach and export.
 *  Closing the tab hands the session back to its picture-in-picture. */
export function LiveViewTab({tab}:{tab:Pick<WorkspaceTab,'id'|'chatId'|'title'>}) {
  const ui=useComputerUi();
  const shot=tab.id.startsWith('shot:');
  const {sources,running}=useChatSources(shot?null:tab.chatId??null);
  // A live-view tab opened before its browser session was bound (an older build, or a saved layout) still finds it.
  const found=shot?ui.snapshots[tab.id]:sources.find(candidate=>sessionTabId(candidate)===tab.id||liveViewTabId(candidate)===tab.id);
  // #423: a browser session is shown by its live page, never by this picture-only view ("Starting…", "Disconnected").
  const agentPage=useStoreSelector(state=>!shot&&found?.target==='browser'&&!!found.owner&&!!found.profileId&&(!!found.url||state.tabs.some(item=>item.id===found.owner)));
  useEffect(()=>{if(agentPage&&found){visitSource(found);closeTab(tab.id);}},[agentPage,tab.id]);
  // The session can slide out of the recent list while idle; keep showing its last picture rather than blanking the tab.
  const last=useRef<PipSource|undefined>(undefined);
  if(found)last.current=found;
  const source=found??last.current;
  const {url,failed:imageFailed}=useShot(source);
  const runEndedAt=useRunEnd(shot?null:tab.chatId??null,running);
  const now=useNow(!shot&&!!source);
  useEffect(()=>wireComputerEvents(handlePreviewEvent),[]);
  const perms=usePermissions(!!source&&source.target==='computer');
  const owner=source?ui.control[source.chatId]??'agent':'agent';
  // A session that is no longer live reads "Ended" (its tab keeps the last picture), not a red "Disconnected".
  const live=!!source&&!shot&&pipPhase(source,running,now,runEndedAt)==='live';
  const freshness=live?frameFreshness(now-source!.at,true):'ended';
  const title=source?sourceTitle(source):tab.title;
  return <section className="computer-viewer" aria-label={shot?'Screenshot':'Live computer use'} data-session-tab={tab.id}>
    <header className="computer-viewer-head">
      {source?.target==='browser'?<Globe size={13} aria-hidden="true"/>:<AppWindow size={13} aria-hidden="true"/>}
      <span className="computer-viewer-title" title={source?.url||title}>{title}</span>
      {!shot&&<span className={`pip-fresh is-${freshness}`}>{FRESH_LABEL[freshness]}{source&&(freshness==='stale'||freshness==='disconnected')?` · ${formatAge(now-source.at)}`:''}</span>}
      <span className="computer-viewer-spacer"/>
      {!shot&&source&&<ControlButtons source={source} owner={owner} running={running} compact/>}
    </header>
    {source&&<div className="computer-viewer-bar">
      <span className={`computer-viewer-label${source.failed?' is-error':''}`}>{source.failed?`Failed: ${source.failed}`:source.label}</span>
      {(source.url||source.owner)&&<button type="button" className="pip-action" onClick={()=>visitSource(source)} title={source.url}><ExternalLink size={12}/>Visit</button>}
      {source.target==='computer'&&source.app&&<button type="button" className="pip-action" onClick={()=>void focusApp(source.app)}><AppWindow size={12}/>Open {source.app}</button>}
      <button type="button" className="pip-action" disabled={!url} onClick={()=>url&&void attachShot(source,url)}><Paperclip size={12}/>Attach</button>
      <button type="button" className="pip-action" disabled={!url} onClick={()=>url&&exportShot(source,url)}><Download size={12}/>Export</button>
    </div>}
    <PermissionNotice perms={perms}/>
    {source&&url
      ?<ImageFile key={url.length+':'+(source.image?.id??source.at)} asset={{dataUrl:url,mime:source.image?.mime||'image/png',size:source.image?.bytes??Math.round((url.length-url.indexOf(','))*0.75),width:source.image?.width??0,height:source.image?.height??0}} name={source.label}/>
      :<div className="computer-viewer-empty" role="status"><Eye size={16} aria-hidden="true"/>{viewerEmpty(source,shot,live,imageFailed)}</div>}
  </section>;
}
