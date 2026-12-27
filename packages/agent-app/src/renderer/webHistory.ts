import type {NavHistoryHandle} from './navHistory.ts';

/** The part of the browser's window this needs (a fake in tests). */
export interface HistoryWindow {
  history:{state:unknown;pushState(state:unknown,unused:string):void;replaceState(state:unknown,unused:string):void;back():void;forward():void};
  addEventListener(type:'popstate',listener:(event:{state:unknown})=>void):void;
  removeEventListener(type:'popstate',listener:(event:{state:unknown})=>void):void;
}
interface Mark {nav:number;at:string|null}
const markOf=(state:unknown):Mark|null=>{const nav=(state as {nav?:unknown}|null)?.nav;return typeof nav==='number'?state as Mark:null;};

/** `resume`: after a reload, go back to the place this browser entry names. Once, and only while nobody has moved yet. */
export interface WebHistoryHandle extends NavHistoryHandle {resume():void}

/**
 * In the web app the browser's own Back and Forward walk the app's locations (a chat, a ticket, a Settings section) instead of leaving the app.
 * Each new location gets one browser entry that names it, so an entry from before a reload still leads somewhere.
 * The in-app arrows go through the browser too, so there is one history and not two.
 */
export function installWebHistory(win:HistoryWindow,nav:NavHistoryHandle,deps:{current():string|null;exists(at:string):boolean;select(at:string):void}):WebHistoryHandle {
  const was=markOf(win.history.state)?.at??null;
  let index=markOf(win.history.state)?.nav??0,moving=false,resumed=false;
  const name=()=>win.history.replaceState({nav:index,at:deps.current()},'');
  name();
  const offRecord=nav.history.onRecord(()=>{if(moving)return;index++;win.history.pushState({nav:index,at:deps.current()},'');});
  // The first location, and one that settles late, is named on the entry it belongs to.
  const offChange=nav.history.subscribe(()=>{if(!moving&&markOf(win.history.state)?.at!==deps.current())name();});
  const onPop=(event:{state:unknown})=>{
    const mark=markOf(event.state);
    if(!mark||mark.nav===index)return;
    const back=mark.nav<index;let steps=Math.abs(mark.nav-index),moved=false;
    index=mark.nav;moving=true;
    try{
      while(steps-->0&&(back?nav.goBack():nav.goForward()))moved=true;
      if(!moved&&mark.at!==null&&mark.at!==deps.current()&&deps.exists(mark.at)){const at=mark.at;nav.history.suppressed(()=>deps.select(at));}
    }finally{moving=false;}
  };
  win.addEventListener('popstate',onPop);
  const resume=()=>{
    if(resumed)return;
    resumed=true;
    if(was===null||nav.history.canBack||was===deps.current()||!deps.exists(was))return;
    nav.history.suppressed(()=>deps.select(was));name();
  };
  return {history:nav.history,resume,
    goBack:()=>{if(!nav.history.canBack)return false;win.history.back();return true;},
    goForward:()=>{if(!nav.history.canForward)return false;win.history.forward();return true;},
    dispose:()=>{offRecord();offChange();win.removeEventListener('popstate',onPop);nav.dispose();}};
}
