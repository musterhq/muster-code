import type {AssistantInbox} from './assistant-inbox.ts';
import {httpError} from './poll-failures.ts';

export interface MattermostAccount { id:string; site:string; accessToken:string; channels:string[] }
interface Post { id:string; user_id:string; message:string; create_at:number; delete_at?:number; type?:string }
interface Cursor { time:number; ids:string[] }

/** Only explicitly selected channels are read. A first sync establishes a baseline. */
export async function pollMattermost(inbox:AssistantInbox,account:MattermostAccount,fetchImpl:typeof fetch=fetch){
  const site=new URL(account.site);
  if(site.protocol!=='https:'||site.username||site.password||site.search||site.hash||site.pathname!=='/'||
    !account.id||!account.accessToken||!account.channels.length||account.channels.some(id=>!/^[A-Za-z0-9]{1,64}$/.test(id)))
    throw Error('Check the Mattermost server, account and channel IDs.');
  async function get<T>(path:string):Promise<T>{
    const response=await fetchImpl(site.origin+'/api/v4/'+path,{
      headers:{authorization:'Bearer '+account.accessToken},redirect:'error',signal:AbortSignal.timeout(15000)
    });
    if(!response.ok)throw httpError('Mattermost request failed ('+response.status+').',response);
    return response.json() as Promise<T>;
  }
  const self=(await get<{id:string}>('users/me')).id;
  if(!self)throw Error('Mattermost identity unavailable.');
  let delivered=0;
  for(const channel of new Set(account.channels)){
    const key=JSON.stringify([site.origin,account.id,self,channel]);
    const saved=inbox.cursor('mattermost',key);
    const previous:Cursor=saved?JSON.parse(saved):{time:0,ids:[]};
    const next={time:previous.time,ids:new Set(previous.ids)};
    const batch=new Map<string,Post>();
    for(let page=0;page<100;page++){
      const data=await get<{posts:Record<string,Post>;order:string[]}>('channels/'+channel+'/posts?per_page=100&page='+page);
      let done=false;
      for(const id of data.order){
        const post=data.posts[id];
        if(!post||!Number.isSafeInteger(post.create_at)||!post.id)throw Error('Incomplete Mattermost page.');
        if(post.create_at<previous.time){done=true;continue;}
        if(post.create_at===previous.time&&previous.ids.includes(post.id))continue;
        if(post.create_at>next.time){next.time=post.create_at;next.ids.clear();}
        if(post.create_at===next.time)next.ids.add(post.id);
        if(saved&&post.user_id!==self&&!post.delete_at&&!post.type&&post.message)batch.set(post.id,post);
      }
      if(done||data.order.length<100||!saved)break;
      if(page===99)throw Error('Mattermost backlog needs review.');
    }
    for(const post of [...batch.values()].sort((a,b)=>a.create_at-b.create_at))
      delivered+=inbox.external('mattermost',account.id,post.id,post.user_id,post.message,channel);
    inbox.saveCursor('mattermost',key,JSON.stringify({time:next.time,ids:[...next.ids]}));
  }
  return delivered;
}
