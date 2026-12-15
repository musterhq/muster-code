import {NativeEventEmitter, NativeModules, Platform, type EmitterSubscription} from 'react-native';
import {useSyncExternalStore} from 'react';

export type FoldingFeature = {bounds:{left:number;top:number;right:number;bottom:number};orientation:'horizontal'|'vertical';state:'flat'|'half-opened';separating:boolean;occluding:boolean};
export type WindowLayout = {width:number;height:number;features:FoldingFeature[]};
type WindowManagerBridge = {start?():void; stop?():void; getCurrent?():WindowLayout|null};
const bridge = (NativeModules as {MusterWindowManager?:WindowManagerBridge}).MusterWindowManager;
const emitter = bridge && Platform.OS === 'android' ? new NativeEventEmitter(NativeModules.MusterWindowManager) : null;
const normal:WindowLayout = {width:0,height:0,features:[]};

let latest=normal;
let subscription:EmitterSubscription|undefined;
const observers=new Set<()=>void>();
function subscribe(wake:()=>void){
  if(!bridge||!emitter)return ()=>{};
  observers.add(wake);
  if(!subscription){
    subscription=emitter.addListener('MusterWindowLayout',(value:unknown)=>{
      const next=value as WindowLayout;
      if(!Array.isArray(next?.features))return;
      latest=next;
      observers.forEach(notify=>notify());
    });
    bridge.start?.();
  }
  return ()=>{
    observers.delete(wake);
    if(!observers.size){
      subscription?.remove();subscription=undefined;bridge.stop?.();latest=normal;
    }
  };
}
/** One listener across the navigation stack, including during a fold or route transition. */
export function useWindowLayout():WindowLayout{
  return useSyncExternalStore(subscribe,()=>latest,()=>normal);
}

export const foldForLayout = (layout:WindowLayout): FoldingFeature|undefined => layout.features.find(feature => feature.separating || feature.occluding);
