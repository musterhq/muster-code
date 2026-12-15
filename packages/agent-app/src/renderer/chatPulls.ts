import {useSyncExternalStore} from 'react';
import {invoke} from './bridge';
import {startActiveInterval} from './windowActivity';
import type {GitHubPullRequest} from '../shared/domains/github-protocol';

type Link = {chatId:string; folderId:string; number:number; url:string};
type Signal = Link & Pick<GitHubPullRequest,'state'|'draft'>;
const key='muster.chatPulls.v1';
const links=new Map<string,Link>();
const signals=new Map<string,Signal>();
const listeners=new Set<()=>void>();
const inFlight=new Map<string,Promise<GitHubPullRequest>>();
const valid=(link:Link)=>typeof link?.chatId==='string' && typeof link.folderId==='string' &&
  Number.isSafeInteger(link.number) && link.number>0 && typeof link.url==='string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/i.test(link.url);
try {
  const saved=JSON.parse(localStorage.getItem(key) ?? '[]');
  if(Array.isArray(saved))for(const link of saved.slice(-12))if(valid(link))links.set(link.chatId,link);
} catch { /* An ephemeral window still follows newly opened requests. */ }

function publish(link:Link, pr:GitHubPullRequest) {
  if(links.get(link.chatId)!==link)return;
  const previous=signals.get(link.chatId);
  if(pr.number!==link.number || pr.url.toLowerCase()!==link.url.toLowerCase())signals.delete(link.chatId);
  else if(previous?.state===pr.state && previous.draft===pr.draft)return;
  else signals.set(link.chatId,{...link,state:pr.state,draft:pr.draft});
  listeners.forEach(fn=>fn());
}
function read(link:Link) {
  const id=JSON.stringify([link.folderId,link.number]);
  let pending=inFlight.get(id);
  if(!pending) {
    pending=invoke('github.pr.get',{folderId:link.folderId,number:link.number,refresh:true}).finally(()=>inFlight.delete(id));
    inFlight.set(id,pending);
  }
  void pending.then(pr=>publish(link,pr)).catch(()=>{ /* retain last confirmed state while offline */ });
}
/** Only an explicitly opened or created request belongs to the chat. Never infer from the folder's current branch. */
export function linkChatPull(chatId:string,folderId:string,number:number,url:string,pr?:GitHubPullRequest) {
  const link={chatId,folderId,number,url};
  if(!valid(link))return;
  links.delete(chatId);links.set(chatId,link);signals.delete(chatId);
  if(links.size>12){const oldest=links.keys().next().value!;links.delete(oldest);signals.delete(oldest);}
  try {localStorage.setItem(key,JSON.stringify([...links.values()]));} catch { /* session only */ }
  listeners.forEach(fn=>fn());
  if(pr)publish(link,pr);else read(link);
}
export function observeChatPulls() {
  const refresh=()=>{for(const link of links.values())if(signals.get(link.chatId)?.state!=='merged')read(link);};
  refresh();
  const stop=startActiveInterval(refresh,60_000);
  window.addEventListener('focus',refresh);
  return ()=>{stop();window.removeEventListener('focus',refresh);};
}
function subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener);};}
export function useChatPull(chatId:string) {
  return useSyncExternalStore(subscribe,()=>signals.get(chatId));
}

/** A single unambiguous link in the latest reply can be followed without opening its tab.
 * The local repository must match before asking for that number. */
export function followReplyPull(chatId:string,folderId:string,text:string) {
  const urls=new Set(text.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d{0,8}(?=[\s)\]>]|[.,;:!](?:\s|$)|$)/gi));
  const [url]=urls;
  const previous=links.get(chatId);
  if(urls.size!==1 || !url || previous?.url===url)return;
  const [, , ,owner,repo,,number]=url.split('/');
  let live=true;
  void invoke('github.repo',{folderId}).then(info=>{
    if(live && links.get(chatId)===previous && info.nameWithOwner.toLowerCase()===(owner+'/'+repo).toLowerCase() &&
        (!info.forge || info.forge==='github'))linkChatPull(chatId,folderId,Number(number),url);
  }).catch(()=>{ /* No verified local repository. */ });
  return ()=>{live=false;};
}

export function updateLinkedPulls(folderId:string,pr:GitHubPullRequest) {
  for(const link of links.values())if(link.folderId===folderId && link.number===pr.number)publish(link,pr);
}
