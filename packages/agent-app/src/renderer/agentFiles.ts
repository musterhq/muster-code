import type {TimelineItem} from '../shared/protocol';
export interface AttachmentChip {id:string;name:string;mime?:string;kind?:string}
export function attachmentsOf(item:TimelineItem):AttachmentChip[]{
  if(!Array.isArray(item.data?.attachments))return [];
  return item.data.attachments.filter((a):a is AttachmentChip=>!!a&&typeof a==='object'&&
    typeof a.id==='string'&&typeof a.name==='string').slice(0,10);
}
export function recentAgentFiles(chatId:string,items:readonly TimelineItem[]){
  const recent=new Map<string,AttachmentChip>();
  for(let i=items.length-1;i>=0&&recent.size<20;i--){
    const item=items[i]!;
    if(item.chatId!==chatId || (item.kind!=='user'&&item.kind!=='assistant'))continue;
    for(const file of attachmentsOf(item)){
      if(file.id&&!recent.has(file.id))recent.set(file.id,file);
      if(recent.size===20)break;
    }
  }
  return [...recent.values()];
}
