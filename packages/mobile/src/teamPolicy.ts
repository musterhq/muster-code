/** The server's team policy (#1077) as the phone sees it. Only a phone signed in to a server has one; a standalone phone paired
 *  to a computer never reads it. Anything but the exact contract, including an older server, counts as "no policy". */
import {useEffect,useState} from 'react';
import {teamPolicy,type TeamPolicy} from './hostedClient';

export interface PolicyView{loaded:boolean;policy:TeamPolicy|null}
export function usePolicy(signedIn:boolean|null,refreshKey:unknown=0):PolicyView{
  const [view,setView]=useState<PolicyView>({loaded:false,policy:null});
  useEffect(()=>{
    if(!signedIn){setView({loaded:signedIn===false,policy:null});return;}
    let live=true;
    setView({loaded:false,policy:null});
    teamPolicy().then(policy=>{if(live)setView({loaded:true,policy});},()=>{if(live)setView({loaded:true,policy:null});});
    return()=>{live=false;};
  },[signedIn,refreshKey]);
  return view;
}
export const personalAgentsAllowed=(v:PolicyView)=>v.policy?.personalAgents===true;
export const modelControlsAllowed=(v:PolicyView)=>v.policy?.showModelControls===true||v.policy?.canManage===true;
