/** Which sidebar sections are shown (#1085), remembered per computer in secure storage. Everything is visible by default, and
 *  anything unreadable or malformed falls back to visible. Only presentation is stored: no chat data. */
import {useCallback,useEffect,useRef,useState} from 'react';
import * as SecureStore from 'expo-secure-store';

export const SECTIONS=['pinned','folders','projects','chats'] as const;
export type Section=typeof SECTIONS[number];
export type Visibility=Record<Section,boolean>;
export const allVisible=():Visibility=>({pinned:true,folders:true,projects:true,chats:true});
const keyOf=(scope:string)=>'muster.sidebar.v1.'+scope.replace(/[^A-Za-z0-9._-]/g,'_').slice(0,100);
export function parseVisibility(raw:string|null):Visibility{
  const out=allVisible();
  if(!raw)return out;
  try{const v=JSON.parse(raw) as Record<string,unknown>;if(v&&typeof v==='object')for(const s of SECTIONS)if(v[s]===false)out[s]=false;}catch{/* keep defaults */}
  return out;
}
/** `scope` is the computer's id; with none (no computer yet) nothing is stored. */
export function useSidebarSections(scope:string|undefined){
  const [visible,setVisible]=useState<Visibility>(allVisible);
  const current=useRef(scope);
  current.current=scope;
  useEffect(()=>{
    setVisible(allVisible());
    if(!scope)return;
    let live=true;
    SecureStore.getItemAsync(keyOf(scope)).then(raw=>{if(live)setVisible(parseVisibility(raw));},()=>undefined);
    return()=>{live=false;};
  },[scope]);
  const save=useCallback((next:Visibility)=>{
    setVisible(next);
    if(current.current)void SecureStore.setItemAsync(keyOf(current.current),JSON.stringify(next)).catch(()=>undefined);
  },[]);
  return {visible,set:(s:Section,on:boolean)=>save({...visible,[s]:on}),setAll:(on:boolean)=>save({pinned:on,folders:on,projects:on,chats:on})};
}
