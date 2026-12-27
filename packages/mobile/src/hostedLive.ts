/** The phone's one live channel to a hosted Muster Server, owned by the session instead of by a screen: it starts when the phone has a
 *  hosted session and the app is in the foreground, stops when the app goes to the background or the person signs out, and every
 *  screen that shows tickets or the inbox listens to it for a debounced refresh. It sits beside, not instead of, the 30-second
 *  poll the workspace screens already have: if the socket is down they still catch up, and say so. */
import {useEffect,useState} from 'react';
import {AppState} from 'react-native';
import * as client from './hostedClient';
import {startHostedEvents,type HostedEventsDeps,type HostedEventsState} from './hostedEvents';

type Event=Record<string,unknown>;
const events=new Set<(event:Event)=>void>(),states=new Set<(state:HostedEventsState)=>void>();
let running:{stop():void}|null=null,state:HostedEventsState='stopped';

const setState=(next:HostedEventsState)=>{state=next;for(const listener of [...states])listener(next);};
export const hostedLiveState=():HostedEventsState=>state;
export function onHostedEvent(listener:(event:Event)=>void):()=>void{events.add(listener);return()=>{events.delete(listener);};}
export function onHostedLiveState(listener:(state:HostedEventsState)=>void):()=>void{states.add(listener);return()=>{states.delete(listener);};}

export function startHostedLive(overrides:Partial<HostedEventsDeps>={}):void{
  if(running)return;
  running=startHostedEvents({
    mint:client.mintEventsTicket,address:client.eventsAddress,socket:url=>new WebSocket(url) as never,
    onEvent:event=>{for(const listener of [...events])listener(event);},
    onState:next=>{if(next==='signed-out'||next==='unsupported'||next==='stopped')running=null;setState(next);},
    ...overrides,
  });
}
export function stopHostedLive():void{const old=running;running=null;old?.stop();}

export interface LiveEnvironment{
  hasSession():Promise<boolean>;
  onSessionChange(listener:()=>void):()=>void;
  /** 'active' | 'background' | 'inactive' changes. */
  onAppState(listener:(state:string)=>void):()=>void;
  appState():string;
  start():void;stop():void;
}
const realEnvironment:LiveEnvironment={
  hasSession:async()=>!!(await client.sessionOrigin()),
  onSessionChange:client.onSessionChange,
  onAppState:listener=>{const sub=AppState.addEventListener('change',listener);return()=>sub.remove();},
  appState:()=>AppState.currentState??'active',
  start:()=>startHostedLive(),stop:stopHostedLive,
};
/** Keep the channel matching the session and the foreground. Returns the function that ends it all. */
export function watchHostedLive(environment:LiveEnvironment=realEnvironment):()=>void{
  let ended=false,generation=0;
  const apply=async()=>{
    const mine=++generation;
    const wanted=environment.appState()!=='background'&&await environment.hasSession().catch(()=>false);
    if(ended||mine!==generation)return;
    if(wanted)environment.start();else environment.stop();
  };
  const offs=[environment.onSessionChange(()=>void apply()),environment.onAppState(()=>void apply())];
  void apply();
  return()=>{ended=true;for(const off of offs)off();environment.stop();};
}

/** True for a frame that changes a ticket or the inbox of this workspace (every workspace when none is given). */
export const changesWorkspace=(event:Event,projectId?:string):boolean=>
  event.type==='projectChanged'&&(!projectId||event.projectId===projectId);

/** Run `refresh` (debounced) when a ticket in this workspace changes, and once more when the channel comes back after being down. */
export function useLiveRefresh(refresh:()=>void,projectId?:string,wait=400):HostedEventsState{
  const [live,setLive]=useState(state);
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined,wasDown=state==='down';
    const soon=()=>{clearTimeout(timer);timer=setTimeout(refresh,wait);};
    const offEvent=onHostedEvent(event=>{if(changesWorkspace(event,projectId))soon();});
    const offState=onHostedLiveState(next=>{setLive(next);if(next==='live'&&wasDown)soon();wasDown=next==='down';});
    return()=>{clearTimeout(timer);offEvent();offState();};
  },[refresh,projectId,wait]);
  return live;
}
