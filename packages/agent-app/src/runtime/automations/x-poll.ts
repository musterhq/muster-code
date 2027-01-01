import type {AssistantInbox} from './assistant-inbox.ts';
import {httpError} from './poll-failures.ts';

export interface XAccount {id:string;accessToken:string;senders?:string[]}
export async function pollXAccount(inbox:AssistantInbox,account:XAccount,fetchImpl:typeof fetch=fetch):Promise<number>{
  const headers={authorization:'Bearer '+account.accessToken};
  const me=await fetchImpl('https://api.x.com/2/users/me',{headers,redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!me.ok)throw httpError('X identity unavailable',me);
  const selfId=(await me.json()).data?.id;
  if(!selfId)throw Error('X identity did not include an id');
  const previousIdentity=inbox.xIdentity(account.id);
  if(previousIdentity&&previousIdentity!==selfId)throw Error('X account identity changed; reconnect this account explicitly.');
  inbox.setXIdentity(selfId,account.id);
  const cursor=inbox.xSince(account.id);
  const params=new URLSearchParams({'dm_event.fields':'id,text,sender_id,created_at','event_types':'MessageCreate','max_results':'100'});
  let pageToken:string|undefined,newest=cursor,pages=0,total=0;
  do{
    if(pageToken)params.set('pagination_token',pageToken); else params.delete('pagination_token');
    const r=await fetchImpl('https://api.x.com/2/dm_events?'+params,{headers,redirect:'error',signal:AbortSignal.timeout(12000)});
    if(!r.ok)throw httpError('X unavailable',r);
    const data=await r.json();
    let reachedCursor=false;
    for(const event of data.data??[]){
      if(typeof event?.id!=='string'||!/^[0-9]+$/.test(event.id)||typeof event.sender_id!=='string')continue;
      if(!newest||BigInt(event.id)>BigInt(newest))newest=event.id;
      if(cursor&&BigInt(event.id)<=BigInt(cursor)){reachedCursor=true;continue;}
      if(event.sender_id===selfId)continue;
      if(cursor)total+=inbox.x({id:String(event.id),senderId:String(event.sender_id??''),text:event.text},account.id,account.senders??['*']);
    }
    pageToken=typeof data.meta?.next_token==='string'?data.meta.next_token:undefined;
    if(!cursor||reachedCursor){pageToken=undefined;break;} // Establish a baseline without importing mailbox history.
  }while(pageToken&&++pages<10);
  if(pageToken)throw Error('X pagination limit reached; cursor was not advanced.');
  inbox.xSynced(newest??cursor??'0',account.id);
  return total;
}
