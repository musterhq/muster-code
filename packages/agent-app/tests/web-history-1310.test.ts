import assert from 'node:assert/strict';
import {test} from 'node:test';
import {installNavHistory} from '../src/renderer/navHistory.ts';
import {installWebHistory,type HistoryWindow} from '../src/renderer/webHistory.ts';

/** A browser tab: entries with their state, and a popstate for every Back, Forward or jump. */
function tab(entries:unknown[]=[null],at=entries.length-1){
  const listeners=new Set<(event:{state:unknown})=>void>(),log={left:false};
  const go=(to:number)=>{if(to<0){log.left=true;return;}if(to>=entries.length)return;at=to;for(const l of [...listeners])l({state:entries[at]});};
  const win:HistoryWindow={history:{get state(){return entries[at];},pushState(s){entries.splice(at+1,Infinity,structuredClone(s));at++;},replaceState(s){entries[at]=structuredClone(s);},back:()=>go(at-1),forward:()=>go(at+1)},
    addEventListener:(_t,l)=>{listeners.add(l);},removeEventListener:(_t,l)=>{listeners.delete(l);}};
  return {win,log,entries,at:()=>at,jump:(by:number)=>go(at+by)};
}
function app(start:string|null,gone=new Set<string>()){
  let where=start;const listeners=new Set<()=>void>();
  const open=(to:string|null)=>{where=to;for(const l of listeners)l();};
  const deps={subscribe:(l:()=>void)=>{listeners.add(l);return()=>{listeners.delete(l);};},current:()=>where,exists:(id:string)=>!gone.has(id),select:open};
  return {deps,open,where:()=>where};
}

// Spec: MUS-SPEC-13-1310Z (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310z)
test('In the web app the browser’s Back and Forward walk the app’s own locations, one history with the in-app arrows, and a reload keeps the place',()=>{
  const browser=tab(),muster=app(null),nav=installWebHistory(browser.win,installNavHistory(muster.deps),muster.deps);
  for(const to of ['chat:lead','hub:ticket-1','hub:ticket-2'])muster.open(to);
  assert.equal(browser.entries.length,3,'the first place is named on the entry the page opened with');
  browser.win.history.back();assert.equal(muster.where(),'hub:ticket-1');
  browser.win.history.back();assert.equal(muster.where(),'chat:lead');
  assert.equal(nav.history.canBack,false);assert.equal(browser.log.left,false);
  browser.win.history.forward();assert.equal(muster.where(),'hub:ticket-1');
  assert.equal(nav.goForward(),true);assert.equal(muster.where(),'hub:ticket-2','the in-app arrow moves the browser too');assert.equal(browser.at(),2);
  assert.equal(nav.goForward(),false);
  browser.jump(-2);assert.equal(muster.where(),'chat:lead','a jump over several entries lands where the browser says');
  muster.open('settings:account');assert.equal(browser.entries.length,2,'a new place drops what was ahead');
  browser.win.history.back();browser.win.history.back();assert.equal(browser.log.left,true,'before the first place, Back leaves as in any site');
  nav.dispose();

  // Reloaded on the second place: the page stays there, and Back still works although the app’s own memory is empty.
  const again=app('chat:lead'),reloaded=tab(browser.entries,1),next=installWebHistory(reloaded.win,installNavHistory(again.deps),again.deps);
  next.resume();assert.equal(again.where(),'settings:account');
  reloaded.win.history.back();assert.equal(again.where(),'chat:lead');
  next.resume();assert.equal(again.where(),'chat:lead','it resumes once');
  next.dispose();
  // A place that is gone is not opened.
  const third=app('chat:new',new Set(['chat:deleted'])),last=installWebHistory(tab([{nav:4,at:'chat:deleted'}]).win,installNavHistory(third.deps),third.deps);
  last.resume();assert.equal(third.where(),'chat:new');
});
