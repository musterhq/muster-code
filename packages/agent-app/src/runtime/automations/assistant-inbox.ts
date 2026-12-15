import {createHmac,timingSafeEqual} from 'node:crypto';
import {chmodSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {signWebhook} from './webhook.ts';

interface Options {
  file:string; url:string; secret:string;
  phoneId?:string; senders?:string[]; appSecret?:string;
}
interface Mail {id:string;snippet?:string;payload?:{headers?:{name:string;value:string}[]}}
interface Messages {
  object?:string;
  entry?:{changes?:{field:string;value:{metadata?:{phone_number_id?:string};messages?:{id:string;from:string;type:string;text?:{body?:string}}[]}}[]}[];
}
/** A dedicated local spool per assistant. Only an explicit allowlist can put input on its routine. */
export class AssistantInbox {
  private db:DatabaseSync;
  private options:Options;
  constructor(options:Options){
    if(!/^http:\/\/127\.0\.0\.1:\d+\/hooks\/[a-zA-Z0-9_-]+$/.test(options.url)||!options.secret)throw Error('A signed local automation hook is required.');
    this.options=options;
    this.db=new DatabaseSync(options.file);
    chmodSync(options.file,0o600);
    this.db.exec("CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY,body TEXT, state TEXT DEFAULT 'pending', created INTEGER)");
  }
  private enqueue(source:string,id:string,sender:string,excerpt:string,account=''){
    if(!id||typeof excerpt!=='string'||!excerpt.trim())return 0;
    const key=source+':'+id;
    const body=JSON.stringify({event_id:key,source,account,sender:sender.slice(0,240),excerpt:excerpt.slice(0,1800)});
    return Number(this.db.prepare('INSERT OR IGNORE INTO events(id,body,created) VALUES(?,?,?)').run(key,body,Date.now()).changes);
  }
  whatsapp(body:string,signature:string){
    const {appSecret,phoneId,senders}=this.options;
    if(!appSecret||!phoneId||!senders?.length)throw Error('WhatsApp is not configured.');
    const expected=Buffer.from('sha256='+createHmac('sha256',appSecret).update(body).digest('hex'));
    const signed=Buffer.from(signature);
    if(signed.length!==expected.length||!timingSafeEqual(signed,expected))throw Error('Invalid signature.');
    const payload:Messages=JSON.parse(body);
    if(payload.object!=='whatsapp_business_account')return 0;
    let count=0;
    for(const entry of payload.entry??[])for(const {field,value} of entry.changes??[]){
      if(field!=='messages'||value.metadata?.phone_number_id!==phoneId)continue;
      for(const message of value.messages??[]){
        if(message.type==='text'&&senders.includes(message.from))count+=this.enqueue('WhatsApp',message.id,message.from,message.text?.body??'');
      }
    }
    return count;
  }
  personal(message:{conversationId:string;senderId:string;text:string;raw?:{message?:{key?:{id?:string;fromMe?:boolean}}}},allowed:string[],account='default'){
    const key=message.raw?.message?.key;
    if(!key?.id||key.fromMe||!message.conversationId||!message.senderId)return 0;
    if(!allowed.includes('*')&&!allowed.includes(message.conversationId))return 0;
    return this.enqueue('WhatsApp',JSON.stringify([account,message.conversationId,key.id]),message.senderId,message.text,account);
  }
  gmail(mail:Mail,senders:string[],account='default'){
    // From filters relevance only. Mail content is untrusted and never establishes authority.
    const from=mail.payload?.headers?.find(h=>h.name.toLowerCase()==='from')?.value.trim()??'';
    const address=(from.match(/<([^<>\s]+)>$/)?.[1]??from).toLowerCase();
    if(!address||(!senders.includes('*')&&!senders.some(s=>s.trim().toLowerCase()===address)))return 0;
    return this.enqueue('Gmail',JSON.stringify([account,mail.id]),address,mail.snippet||mail.payload?.headers?.find(h=>h.name.toLowerCase()==='subject')?.value||'(no subject)',account);
  }
  mailSince(account='default'){
    this.db.exec('CREATE TABLE IF NOT EXISTS sync (source TEXT PRIMARY KEY,after INTEGER)');
    this.db.prepare("INSERT OR IGNORE INTO sync VALUES(?,?)").run('gmail:'+account,Math.floor(Date.now()/1000)-1);
    return Number(this.db.prepare("SELECT after FROM sync WHERE source=?").get('gmail:'+account)?.after);
  }
  mailSynced(at:number,account='default'){
    this.db.prepare("UPDATE sync SET after=max(after,?) WHERE source=?").run(at-120,'gmail:'+account);
  }
  seen(source:string,id:string){return Boolean(this.db.prepare("SELECT 1 FROM events WHERE id=?").get(source+":"+id));}
  pending(){return Number(this.db.prepare("SELECT count(*) AS n FROM events WHERE state='pending'").get()?.n);}
  async deliver(){
    const next=this.db.prepare("UPDATE events SET state='sending' WHERE id=(SELECT id FROM events WHERE state='pending' ORDER BY rowid LIMIT 1) RETURNING id,body").get() as {id:string;body:string}|undefined;
    if(!next)return 0;
    const timestamp=Math.floor(Date.now()/1000);
    // A dropped response may have reached the agent. Never blindly replay an ambiguous dispatch.
    const res=await fetch(this.options.url,{method:'POST',redirect:'error',body:next.body,signal:AbortSignal.timeout(15000),
      headers:{'content-type':'application/json','x-muster-timestamp':String(timestamp),'x-muster-signature':signWebhook(this.options.secret,timestamp,next.body)}});
    const result=await res.json() as {status?:string};
    if(res.status===202&&['started','queued','awaiting'].includes(result.status??'')){
      this.db.prepare("UPDATE events SET state='sent',body=NULL WHERE id=?").run(next.id);
      return 1;
    }
    if(res.status===429||result.status==='skipped')this.db.prepare("UPDATE events SET state='pending' WHERE id=?").run(next.id);
    else throw Error('Delivery unconfirmed. Review the routine before retrying.');
    return 0;
  }
  close(){this.db.close();}
}
