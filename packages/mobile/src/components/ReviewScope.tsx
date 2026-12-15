import {useCallback,useState,type ReactNode} from 'react';
import {Keyboard} from 'react-native';
import type {MobileConnection} from '../shared';
import {publicPull} from '../publicPull';
import {HostedClientError,reviewHostedPull} from '../hostedClient';
import {PullReviewPane} from './PullReviewPane';
import {PullLinkContext,openWebLink,type PullTarget} from './replyLinks';

/** Leave the live chat mounted while the selected PR loads and while reviewing. */
export function ReviewScope({chatId,connection,children}:{chatId:string;connection?:MobileConnection;children:ReactNode}){
  const [pull,setPull]=useState<PullTarget|null>(null);
  const show=useCallback((target:PullTarget)=>{Keyboard.dismiss();setPull(target);},[]);
  const load=useCallback(async()=>{
    if(!pull)throw Error('No selected pull request.');
    const {repo,number}=pull;
    if(connection)return connection.call('pr.review',{chatId,repo,number});
    try{return await reviewHostedPull(chatId,repo,number);}
    catch(error){
      if(!(error instanceof HostedClientError)||error.code!=='unsupported'||error.status!==undefined)throw error;
      return publicPull(repo,number);
    }
  },[chatId,connection,pull]);
  return <>
    <PullLinkContext.Provider value={show}>{children}</PullLinkContext.Provider>
    {pull?<PullReviewPane repo={pull.repo} number={pull.number} load={load}
      onClose={()=>setPull(null)} onExternal={()=>openWebLink(pull.url)}/>:null}
  </>;
}
