import React,{memo,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowDown,ChevronUp,ChevronDown,Undo2,Search,ChevronLeft,ChevronRight,X} from 'lucide-react';
import {railMarkRow,railMarksOf,railWindow,type RailMark,type TurnSummary} from './timeline-navigation-model';
import './timeline-navigation.css';
import {Tip} from './Tooltip';

/** Round 2 (item 10): the rail takes the reference app's minimap look (T3 Code, MIT: `TimelineMinimap.tsx`): thin 2px
 *  strips in the left gutter, a fisheye that lengthens the strips near the pointer, a glass preview beside the hovered strip
 *  and the current turn lit. Muster keeps its own windowed, keyboard-first turn buttons and adds a mark per reply, failed
 *  work and sub-agent run inside each turn, each drawn differently (`marks`). */
export const TimelineNavigation=memo(function TimelineNavigation({turns,marks,currentId,canGoBack,onTurn,onBack,onLatest,searchQuery,onSearch,searchCount,searchIndex,onSearchStep}:{
  turns:readonly TurnSummary[];marks?:ReadonlyMap<string,readonly RailMark[]>;currentId?:string;canGoBack:boolean;
  onTurn:(id:string)=>void;onBack:()=>void;onLatest:()=>void;
  searchQuery?:string;onSearch?:(query:string)=>void;searchCount?:number;searchIndex?:number;onSearchStep?:(direction:1|-1)=>void;
}){
  const [focused,setFocused]=useState<string>(),[hovered,setHovered]=useState<string>(),[dismissed,setDismissed]=useState(false);
  const [hoverMark,setHoverMark]=useState<{turn:TurnSummary;mark:RailMark}>();
  const [previewTop,setPreviewTop]=useState<number>();
  const navRef=useRef<HTMLElement>(null);
  /** Centre the preview on the strip under the pointer, as the reference does; linkedom and first paint fall back to the middle. */
  const placePreview=(node:HTMLElement)=>{const nav=navRef.current;if(!nav)return;const a=node.getBoundingClientRect(),b=nav.getBoundingClientRect();const top=a.top-b.top+a.height/2;setPreviewTop(Number.isFinite(top)&&b.height>0?top:undefined);};
  const [searchOpen,setSearchOpen]=useState(Boolean(searchQuery));
  const searchInput=useRef<HTMLInputElement>(null);
  const [windowFocus,setWindowFocus]=useState<string>();
  const buttons=useRef(new Map<string,HTMLButtonElement>()),focusNext=useRef<string|undefined>(undefined);
  const hoverIndex=useRef<number|undefined>(undefined);
  const currentIndex=Math.max(0,turns.findIndex(turn=>turn.id===currentId));
  const focusIndex=turns.findIndex(turn=>turn.id===(focused??windowFocus));
  const index=focusIndex<0?currentIndex:focusIndex;
  const {start,end}=railWindow(turns.length,index);
  const preview=dismissed?undefined:turns.find(turn=>turn.id===(hovered??focused));
  useLayoutEffect(()=>{if(focusNext.current){buttons.current.get(focusNext.current)?.focus({preventScroll:true});focusNext.current=undefined;}},[start,end,focused]);
  const focus=(next:number)=>{const turn=turns[Math.max(0,Math.min(turns.length-1,next))];if(!turn)return;focusNext.current=turn.id;setFocused(turn.id);setWindowFocus(turn.id);setHovered(undefined);setDismissed(false);};
  const keyboard=(event:React.KeyboardEvent,index:number)=>{
    const next=event.key==='ArrowDown'?index+1:event.key==='ArrowUp'?index-1:event.key==='Home'?0:event.key==='End'?turns.length-1:event.key==='PageDown'?index+20:event.key==='PageUp'?index-20:undefined;
    if(next!==undefined){event.preventDefault();focus(next);}
  };
  const openSearch=()=>{setSearchOpen(true);requestAnimationFrame(()=>{searchInput.current?.focus();searchInput.current?.select?.();});};
  // ⌘F (menu/shortcut owner) dispatches this; the mounted conversation opens and focuses its find field.
  useEffect(()=>{if(!onSearch)return;window.addEventListener('muster:find-in-chat',openSearch);return()=>window.removeEventListener('muster:find-in-chat',openSearch);},[Boolean(onSearch)]);
  if(!turns.length&&!onSearch)return null;
  return <>
    {onSearch&&searchOpen&&<div className="timeline-search">
      <label className="timeline-search-field"><Search size={13}/><input ref={searchInput} aria-label="Find in conversation" type="search" value={searchQuery??''} placeholder="Find" onChange={event=>onSearch(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();onSearchStep?.(event.shiftKey?-1:1);}if(event.key==='Escape'){event.preventDefault();onSearch('');setSearchOpen(false);}}}/></label>
      {!!searchQuery&&<><span className="timeline-search-count" aria-live="polite">{searchCount?`${(searchIndex??-1)+1} of ${searchCount}`:'No matches'}</span><Tip label="Previous match"><button type="button" aria-label="Previous match" disabled={!searchCount} onClick={()=>onSearchStep?.(-1)}><ChevronLeft size={13}/></button></Tip><Tip label="Next match"><button type="button" aria-label="Next match" disabled={!searchCount} onClick={()=>onSearchStep?.(1)}><ChevronRight size={13}/></button></Tip></>}
      <Tip label="Close search"><button type="button" aria-label="Close conversation search" onClick={()=>{onSearch('');setSearchOpen(false);}}><X size={12}/></button></Tip>
    </div>}
    <nav ref={navRef} className={`turn-navigation${hovered||hoverMark?' is-hovering':''}`} aria-label="Conversation turns" onKeyDown={event=>{if(event.key==='Escape'){setDismissed(true);setHovered(undefined);setHoverMark(undefined);}}} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget)){setFocused(undefined);setWindowFocus(undefined);}}} onMouseLeave={()=>{hoverIndex.current=undefined;setHovered(undefined);setHoverMark(undefined);}}>
    {turns.length>1&&<div className="turn-rail" onMouseLeave={()=>{setHoverMark(undefined);}}>
      {start>0&&<button type="button" className="turn-page" aria-label="Earlier conversation turns" onClick={()=>focus(Math.max(0,start-1))}><ChevronUp size={12}/></button>}
      {(()=>{
        // One flat list of strips (turns and their marks) so the fisheye can measure distance across both.
        const strips:React.ReactNode[]=[];let slot=0;
        const hoverSlot=hoverIndex.current;const distance=(i:number)=>hoverSlot===undefined?undefined:Math.min(3,Math.abs(i-hoverSlot));
        turns.slice(start,end).forEach((turn,offset)=>{const turnIndex=start+offset,current=currentId===turn.id,i=slot++;
          strips.push(<button type="button" key={turn.id} ref={node=>{if(node)buttons.current.set(turn.id,node);else buttons.current.delete(turn.id);}}
            className={`turn-tick${current?' is-current':''}`} data-distance={distance(i)} aria-label={`Turn ${turnIndex+1}: ${turn.prompt||'User message'}`} aria-current={current?'location':undefined}
            aria-describedby={preview?.id===turn.id?'turn-navigation-preview':undefined} tabIndex={turnIndex===index?0:-1}
            onFocus={event=>{setFocused(turn.id);setHovered(undefined);setHoverMark(undefined);setDismissed(false);placePreview(event.currentTarget);}} onMouseEnter={event=>{hoverIndex.current=i;setHovered(turn.id);setHoverMark(undefined);setDismissed(false);placePreview(event.currentTarget);}}
            onKeyDown={event=>keyboard(event,turnIndex)} onClick={event=>{onTurn(turn.id);/* A pointer jump lets go of focus, so the preview does not stay pinned over the reply (the reference does the same). */if(event.detail>0){event.currentTarget.blur();setFocused(undefined);}}}><span aria-hidden="true"/></button>);
          for(const mark of railMarksOf(marks,turn.id)){const j=slot++;
            strips.push(<button type="button" key={mark.id} tabIndex={-1} className={`turn-mark${current?' is-in-turn':''}`} data-kind={mark.kind} data-distance={distance(j)}
              aria-label={`Turn ${turnIndex+1} · ${mark.kind==='reply'?'reply':mark.kind==='failed'?'failed work':'sub-agents'}: ${mark.text}`}
              onMouseEnter={event=>{hoverIndex.current=j;setHovered(undefined);setHoverMark({turn,mark});setDismissed(false);placePreview(event.currentTarget);}}
              onClick={event=>{onTurn(railMarkRow(mark));event.currentTarget.blur();setHoverMark(undefined);}}><span aria-hidden="true"/></button>);}
        });
        return strips;
      })()}
      {end<turns.length&&<button type="button" className="turn-page" aria-label="Later conversation turns" onClick={()=>focus(end)}><ChevronDown size={12}/></button>}
    </div>}
    <div className="turn-navigation-actions">
      {onSearch&&<Tip label="Find in conversation"><button type="button" aria-label="Find in conversation" aria-expanded={searchOpen} onClick={openSearch}><Search size={13}/></button></Tip>}
      <Tip label="Previous reading position"><button type="button" disabled={!canGoBack} onClick={onBack} aria-label="Back to previous reading position"><Undo2 size={13}/></button></Tip>
      <Tip label="Latest activity"><button type="button" onClick={onLatest} aria-label="Go to latest conversation activity"><ArrowDown size={13}/></button></Tip>
    </div>
      {preview&&!hoverMark&&<div id="turn-navigation-preview" role="tooltip" className="turn-preview" style={previewTop===undefined?undefined:{top:previewTop}} data-native-preview-overlay><div className="turn-preview-label">Turn {turns.indexOf(preview)+1} · loaded conversation</div><p className="turn-preview-user">{preview.prompt||'User message'}</p><p>{preview.response||'No assistant prose in this turn yet.'}</p><span>Click or press Enter to jump</span></div>}
      {hoverMark&&!dismissed&&<div role="tooltip" className="turn-preview" data-kind={hoverMark.mark.kind} style={previewTop===undefined?undefined:{top:previewTop}} data-native-preview-overlay><div className="turn-preview-label">Turn {turns.indexOf(hoverMark.turn)+1} · {hoverMark.mark.kind==='reply'?'Reply':hoverMark.mark.kind==='failed'?'Failed work':'Sub-agents'}</div><p className="turn-preview-user">{hoverMark.turn.prompt||'User message'}</p><p className={`turn-preview-mark is-${hoverMark.mark.kind}`}>{hoverMark.mark.text}</p><span>Click to jump</span></div>}
    </nav>
  </>;
});
