/** #1371: what a chat waits on after its turn ended (#1280), for its working row. Read with `waits.list` whenever the
 *  snapshot's summary for the chat changes, and kept current by `waitsChanged` events. */
import {useEffect,useState} from 'react';
import type {ChatWaits,WaitEntry} from '../shared/domains/waits-protocol';
import {invoke,subscribe} from './bridge';

const NONE:readonly WaitEntry[]=[];

export function useChatWaits(chatId:string|undefined,summary:ChatWaits|undefined):readonly WaitEntry[] {
  const [entries,setEntries]=useState<{chatId?:string;list:readonly WaitEntry[]}>({list:NONE});
  const key=summary?JSON.stringify(summary):'';
  useEffect(()=>{
    if(!chatId||!key){setEntries({list:NONE});return;}
    let live=true;
    invoke('waits.list',{chatId}).then(list=>{if(live)setEntries({chatId,list:list??NONE});},()=>undefined);
    const off=subscribe(event=>{if(event.type==='waitsChanged'&&event.chatId===chatId)setEntries({chatId,list:event.entries});});
    return()=>{live=false;off();};
  },[chatId,key]);
  return entries.chatId===chatId&&key?entries.list:NONE;
}

/** "sleep 45", "sleep 45 and 2 more": what the working row names; the timer runs from the oldest entry's start. */
export function waitingLabel(entries:readonly WaitEntry[]):{label:string;since:string}|undefined {
  const first=entries[0];
  if(!first)return undefined;
  return {label:`Waiting on ${first.name}${entries.length>1?` and ${entries.length-1} more`:''}`,since:first.startedAt};
}
