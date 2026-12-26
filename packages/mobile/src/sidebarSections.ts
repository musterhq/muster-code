/** Which sidebar sections are shown (#1085), remembered per computer in secure storage. Everything is visible by default, and
 *  anything unreadable or malformed falls back to visible. Only presentation is stored: no chat data. */
import {useEffect,useMemo,useReducer} from 'react';
import * as SecureStore from 'expo-secure-store';

export const SECTIONS=['pinned','folders','projects','chats'] as const;
export type Section=typeof SECTIONS[number];
export type Visibility=Record<Section,boolean>;
export const allVisible=():Visibility=>({pinned:true,folders:true,projects:true,chats:true});
const keyOf=(scope:string)=>'muster.sidebar.v1.'+scope.replace(/[^A-Za-z0-9.-]/g,c=>'_'+c.charCodeAt(0).toString(16)+'_');
export function parseVisibility(raw:string|null):Visibility{
  const out=allVisible();
  if(!raw)return out;
  try{const v=JSON.parse(raw) as Record<string,unknown>;if(v&&typeof v==='object')for(const s of SECTIONS)if(v[s]===false)out[s]=false;}catch{/* keep defaults */}
  return out;
}
// Keep writes in gesture order, including across a quick unmount and reopen.
const pending = new Map<string,Promise<void>>();
function persist(key:string,visible:Visibility) {
  const write=(pending.get(key)??Promise.resolve()).then(()=>SecureStore.setItemAsync(key,JSON.stringify(visible))).catch(()=>undefined);
  pending.set(key,write);
  void write.then(()=>{if(pending.get(key)===write)pending.delete(key);});
}

/** Each pairing owns its own preferences. Never display the last computer's state during a switch. */
export function useSidebarSections(scope:string|undefined){
  const [,refresh]=useReducer((n:number)=>n+1,0);
  const prefs=useMemo(()=>({key:scope?keyOf(scope):null,visible:allVisible(),edits:{} as Partial<Visibility>,ready:!scope}),[scope]);
  useEffect(()=>{
    const key=prefs.key;
    if(!key)return;
    let mounted=true;
    void (async()=>{
      let saved=allVisible();
      try{
        await pending.get(key);
        saved=parseVisibility(await SecureStore.getItemAsync(key));
      }catch{/* The device's secure store may be unavailable. */}
      prefs.visible={...saved,...prefs.edits};
      prefs.ready=true;
      if(Object.keys(prefs.edits).length)persist(key,prefs.visible);
      if(mounted)refresh();
    })();
    return ()=>{mounted=false;};
  },[prefs]);
  function save(change:Partial<Visibility>){
    prefs.visible={...prefs.visible,...change};
    if(!prefs.ready)Object.assign(prefs.edits,change);
    else if(prefs.key)persist(prefs.key,prefs.visible);
    refresh();
  }
  return {visible:prefs.visible,set:(s:Section,on:boolean)=>save({[s]:on}),setAll:(on:boolean)=>save({pinned:on,folders:on,projects:on,chats:on})};
}
