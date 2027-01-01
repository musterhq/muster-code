import type {AssistantInbox} from './assistant-inbox.ts';
import {httpError} from './poll-failures.ts';
const siteOf=(value:string)=>{const site=value.trim().replace(/\/$/,'');let url:URL;try{url=new URL(site);}catch{throw Error('Atlassian site must be an HTTPS Jira Cloud URL.');}if(url.protocol!=='https:'||!/^([a-z0-9-]+)\.atlassian\.net$/i.test(url.hostname)||url.pathname!=='/')throw Error('Atlassian site must be an HTTPS Jira Cloud URL.');return url.origin;};
export interface AtlassianAccount{id:string;site:string;email:string;apiToken:string}
export async function pollAtlassian(inbox:AssistantInbox,account:AtlassianAccount,fetchImpl:typeof fetch=fetch):Promise<number>{
 if(!account.id||!account.email||!account.apiToken)throw Error('Atlassian account is incomplete.');
 const origin=siteOf(account.site),cursor=inbox.cursor('atlassian',account.id),auth=Buffer.from(`${account.email}:${account.apiToken}`).toString('base64');
 let nextPageToken:string|undefined,total=0,newest=cursor??'';
 for(let page=0;page<100;page++){
   const response=await fetchImpl(origin+'/rest/api/3/search/jql',{
     method:'POST',headers:{accept:'application/json','content-type':'application/json',authorization:'Basic '+auth},
     body:JSON.stringify({jql:'assignee = currentUser() ORDER BY updated DESC, key DESC',maxResults:100,fields:['summary','updated','status'],nextPageToken}),
     redirect:'error',signal:AbortSignal.timeout(15000)
   });
   if(!response.ok)throw httpError('Jira sync failed ('+response.status+').',response);
   const data=await response.json() as {issues:Array<{id:string;key:string;fields:{summary?:string;updated:string;status?:{name:string}}}>;nextPageToken?:string};
   let reached=false;
   for(const issue of data.issues){
     const updated=new Date(issue.fields.updated).toISOString();
     if(updated>newest)newest=updated;
     if(!cursor)continue;
     if(updated<=cursor){reached=true;continue;}
     total+=inbox.external('atlassian',account.id,issue.id+'@'+updated,issue.key,[issue.fields.status?.name,issue.fields.summary||issue.key].filter(Boolean).join(' · '));
   }
   nextPageToken=data.nextPageToken;
   if(!cursor||reached||!nextPageToken){
     inbox.saveCursor('atlassian',account.id,newest||'1970-01-01T00:00:00.000Z');
     return total;
   }
 }
 throw Error('Jira pagination limit reached.');
}
