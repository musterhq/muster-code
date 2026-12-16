import {ImapFlow, type ImapFlowOptions} from 'imapflow';
import type {AssistantInbox} from './assistant-inbox.ts';

export interface ImapAccount {id:string;host:string;user:string;password:string;senders:string[];port?:number}
type ImapClient=InstanceType<typeof ImapFlow>;
type Factory=(options:ImapFlowOptions)=>ImapClient;
interface CursorInbox {cursor(source:string,account:string):string|undefined;saveCursor(source:string,account:string,value:string):void;external(source:'outlook'|'atlassian'|'imap',account:string,id:string,sender:string,excerpt:string):number}
const MAX_PREVIEW=1800;
const senderOf=(envelope:any):string=>(envelope?.from?.[0]?.address??envelope?.from?.[0]?.name??'').trim().toLowerCase();
const allowed=(sender:string,senders:string[])=>senders.includes('*')||senders.some(value=>value.trim().toLowerCase()===sender);
const preview=(message:any):string=>{
  const subject=typeof message.envelope?.subject==='string'?message.envelope.subject.trim():'';
  let text='';
  if(Buffer.isBuffer(message.source))text=message.source.toString('utf8').replace(/^(.|\n)*?\r?\n\r?\n/,'').replace(/\s+/g,' ').trim();
  return (subject&&text?`${subject} · ${text}`:subject||text||'(no subject)').slice(0,MAX_PREVIEW);
};

/** Polls INBOX without flags, writes, historic replay or credential forwarding. */
export async function pollImap(inbox:AssistantInbox&CursorInbox,account:ImapAccount,create:Factory=(options)=>new ImapFlow(options)):Promise<number>{
  if(!account.id||!account.host||!account.user||!account.password||!account.senders?.length)throw Error('IMAP account is incomplete.');
  const client=create({host:account.host,port:account.port??993,secure:true,auth:{user:account.user,pass:account.password},logger:false});
  let lock:any;
  try{
    await client.connect();
    lock=await client.getMailboxLock('INBOX',{readOnly:true});
    const mailbox=client.mailbox as {uidValidity?:unknown;uidNext?:unknown}|false;
    const uidValidity=String((mailbox&&mailbox.uidValidity)??'');
    if(!uidValidity)throw Error('IMAP mailbox has no UIDVALIDITY.');
    const cursor=inbox.cursor('imap',account.id);
    const [savedValidity,savedUid]=cursor?.split(':')??[];
    if(savedValidity!==uidValidity){inbox.saveCursor('imap',account.id,`${uidValidity}:${Math.max(0,Number((mailbox&&mailbox.uidNext)??1)-1)}`);return 0;}
    const from=Math.max(1,Number(savedUid||0)+1),last=Math.max(from-1,Number((mailbox&&mailbox.uidNext)??1)-1);
    if(from>last)return 0;
    let count=0;
    for await(const message of client.fetch(`${from}:${last}`,{envelope:true,source:{maxLength:8192}},{uid:true})){
      const id=String(message.uid??'');if(!id)continue;const sender=senderOf(message.envelope);if(allowed(sender,account.senders))count+=inbox.external('imap',account.id,`${uidValidity}:${id}`,sender,preview(message));
    }
    inbox.saveCursor('imap',account.id,`${uidValidity}:${last}`);return count;
  } finally {lock?.release?.();await client.logout?.();}
}
