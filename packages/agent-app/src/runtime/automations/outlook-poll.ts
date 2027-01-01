import type {AssistantInbox} from './assistant-inbox.ts';
import {httpError,isRateLimitError} from './poll-failures.ts';

const GRAPH_ORIGIN='https://graph.microsoft.com';
const START=`${GRAPH_ORIGIN}/v1.0/me/mailFolders/inbox/messages/delta?$select=id,from,subject,bodyPreview,receivedDateTime&changeType=created`;
const safeUrl=(value:string)=>{const url=new URL(value);if(url.origin!==GRAPH_ORIGIN||url.protocol!=='https:'||!url.pathname.startsWith('/v1.0/'))throw Error('Outlook returned an unsafe pagination link.');return url.href;};
const senderOf=(item:any)=>String(item?.from?.emailAddress?.address??'').trim().toLowerCase();
const relevant=(sender:string,senders:string[])=>Boolean(sender&& (senders.includes('*')||senders.some(value=>value.trim().toLowerCase()===sender)));

/** Poll one Microsoft Graph Inbox delta feed. The first poll records a baseline and never imports old mail. */
export async function pollOutlook(inbox:AssistantInbox,account:{id:string;accessToken:string;senders:string[]},fetchImpl:typeof fetch=fetch):Promise<number>{
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(account.id)||!account.accessToken||!Array.isArray(account.senders)||!account.senders.length)throw Error('Invalid Outlook account configuration.');
  const saved=inbox.cursor('outlook',account.id);
  const baseline=!saved||saved.startsWith('baseline:');
  let next=saved?.replace(/^baseline:/,'')??START, pages=0, total=0;
  try {
    while(next&&pages++<10){
      const url=safeUrl(next), response=await fetchImpl(url,{headers:{authorization:`Bearer ${account.accessToken}`,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
      if(!response.ok)throw httpError('Graph request failed.',response);
      const body=await response.json() as {value?:any[];['@odata.nextLink']?:string;['@odata.deltaLink']?:string};
      for(const item of body.value??[]){if(baseline||item?.['@removed']||typeof item?.id!=='string')continue;const sender=senderOf(item);if(!relevant(sender,account.senders))continue;total+=inbox.external('outlook',account.id,item.id,sender,String(item.bodyPreview??item.subject??'(no subject)').slice(0,1800));}
      if(body['@odata.nextLink']) { next=safeUrl(body['@odata.nextLink']); inbox.saveCursor('outlook',account.id,(baseline?'baseline:':'')+next); }
      else {next='';if(!body['@odata.deltaLink'])throw Error('Missing delta link');inbox.saveCursor('outlook',account.id,safeUrl(body['@odata.deltaLink']));}
    }

    return total;
  } catch(error){throw Object.assign(Error(error instanceof Error&&/unsafe pagination|pagination limit/.test(error.message)?error.message:'Outlook sync failed.'),{rateLimited:isRateLimitError(error)});}
}
