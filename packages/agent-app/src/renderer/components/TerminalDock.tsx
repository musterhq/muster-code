import React,{useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {PanelRight,X} from 'lucide-react';
import {DOCK_MIN,dockMaxHeight,needsSettle,setTerminalDock,subscribeTerminalDock,terminalDock} from '../processSummary';
import {focusComposer} from '../focus';
import {useStoreSelector} from '../useStore';
import {openTerminalTab,toggleTerminal,TerminalsPanel} from './ProcessesTab';
import './terminal-dock.css';
import {Tip} from './Tooltip';

/** The room the dock and the timeline share, read live: it does not change as the dock grows or shrinks, so the cap is stable. */
const sharedRoom=(dock:HTMLElement|null)=>{
  const timeline=typeof document!=='undefined'?document.querySelector<HTMLElement>('.timeline'):null;
  return dock&&timeline&&timeline.clientHeight>0?dock.offsetHeight+timeline.clientHeight:undefined;
};
const maxHeightFor=(dock:HTMLElement|null)=>dockMaxHeight(typeof window!=='undefined'?Number(window.innerHeight):800,sharedRoom(dock));
const clampFor=(dock:HTMLElement|null,value:number)=>Math.round(Math.max(DOCK_MIN,Math.min(maxHeightFor(dock),value)));
/** ⌃` toggles the bottom panel from anywhere in the window, including inside a shell. */
const isToggle=(event:KeyboardEvent)=>event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey&&(event.code==='Backquote'||event.key==='`');

/** Bottom terminal panel under the conversation: the same PTYs (one live xterm per
 * shell, moved rather than rebuilt) as the right-pane Terminal tab, resizable, and
 * remembered per window. Mounted once by the chat surface; renders nothing when hidden. */
export function TerminalDock({chatId}:{chatId:string}) {
  const dock=useSyncExternalStore(subscribeTerminalDock,terminalDock);
  const title=useStoreSelector(state=>state.snapshot?.chats.find(chat=>chat.id===chatId)?.title)||'Conversation';
  const panel=useRef<HTMLElement>(null),tried=useRef(0),drag=useRef<{y:number;height:number}|null>(null);
  const target=useRef({chatId,title});target.current={chatId,title};
  // The cap reads the live layout, which does not exist on the first paint and changes with the window: settle once after mount and on resize.
  const [,settle]=useState(0);
  useLayoutEffect(()=>{
    const el=panel.current;if(!el)return;
    const want=clampFor(el,dock.height),got=el.offsetHeight,again=needsSettle(want,got,tried.current);
    tried.current=again?tried.current+1:0;
    if(again)settle(n=>n+1);
  });
  useEffect(()=>{const on=()=>settle(n=>n+1);window.addEventListener('resize',on);return()=>window.removeEventListener('resize',on);},[]);
  useEffect(()=>{
    const key=(event:KeyboardEvent)=>{
      if(!isToggle(event)||event.isComposing||event.defaultPrevented)return;
      event.preventDefault();event.stopPropagation();
      const current=terminalDock(),inside=!!panel.current?.contains(document.activeElement);
      // F30: ⌃` honours Settings › "Default terminal location" — Right opens the chat's Terminal tab in the
      // resource pane instead of silently switching the user's choice to Bottom.
      if(current.placement==='pane'){openTerminalTab(target.current.chatId,target.current.title,'terminals');return;}
      if(current.open){setTerminalDock({open:false});if(inside)focusComposer();}
      else toggleTerminal(target.current.chatId,target.current.title);
    };
    window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);
  },[]);
  if(dock.placement!=='panel'||!dock.open)return null;
  const maxHeight=()=>maxHeightFor(panel.current),clamp=(value:number)=>clampFor(panel.current,value);
  const height=clamp(dock.height);
  const hide=()=>{const inside=!!panel.current?.contains(document.activeElement);setTerminalDock({open:false});if(inside)focusComposer();};
  const move=(event:React.PointerEvent<HTMLDivElement>)=>{if(drag.current)setTerminalDock({height:clamp(drag.current.height+drag.current.y-event.clientY)},false);};
  const end=(event:React.PointerEvent<HTMLDivElement>)=>{
    if(!drag.current)return;drag.current=null;
    try{event.currentTarget.releasePointerCapture(event.pointerId);}catch{}
    setTerminalDock({height:terminalDock().height});
  };
  return <section ref={panel} className="terminal-dock" style={{height}} aria-label="Terminal panel">
    <div className="terminal-dock-resize" role="separator" aria-orientation="horizontal" aria-label="Resize terminal panel" aria-valuemin={DOCK_MIN} aria-valuemax={maxHeight()} aria-valuenow={height} tabIndex={0}
      onPointerDown={event=>{event.preventDefault();drag.current={y:event.clientY,height};event.currentTarget.setPointerCapture(event.pointerId);}}
      onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      onDoubleClick={()=>setTerminalDock({height:clamp(260)})}
      onKeyDown={event=>{const step=event.shiftKey?64:16,next=event.key==='ArrowUp'?height+step:event.key==='ArrowDown'?height-step:null;if(next===null)return;event.preventDefault();setTerminalDock({height:clamp(next)});}}/>
    <TerminalsPanel key={chatId} chatId={chatId} active actions={<>
      <Tip label="Move to right pane"><button type="button" className="terminal-tool" aria-label="Move terminals to the right pane" onClick={()=>{setTerminalDock({placement:'pane',open:false});openTerminalTab(chatId,title,'terminals');}}><PanelRight size={13}/></button></Tip>
      <Tip label="Hide panel" shortcut="⌃`"><button type="button" className="terminal-tool" aria-label="Hide terminal panel" onClick={hide}><X size={13}/></button></Tip>
    </>}/>
  </section>;
}
