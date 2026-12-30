import {useEffect,useRef,useState} from 'react';
import type {PointerEvent,FocusEvent,KeyboardEvent} from 'react';
/** Transient, never changes the saved navigation width or collapsed preference. */
export function usePeek(folded:boolean){
 const [over,setOver]=useState(false),[inside,setInside]=useState(false);
 const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 useEffect(()=>{setOver(false);setInside(false);return()=>clearTimeout(timer.current)},[folded]);
 return {peek:folded&&(over||inside),bindings:{
  onPointerEnter(e:PointerEvent){if(folded&&e.pointerType==='mouse'){clearTimeout(timer.current);setOver(true)}},
  onPointerLeave(){clearTimeout(timer.current);timer.current=setTimeout(()=>setOver(false),140)},
  onFocus(e:FocusEvent){if(folded&&e.target.matches(':focus-visible'))setInside(true)},
  onBlur(e:FocusEvent){if(!e.currentTarget.contains(e.relatedTarget))setInside(false)},
  onKeyDownCapture(e:KeyboardEvent){if(e.key==='Escape'&&folded&&!e.currentTarget.querySelector('dialog[open]')){setOver(false);setInside(false)}}
 }}
}
