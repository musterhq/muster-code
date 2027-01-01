import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {chmodSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {signWebhook} from './webhook.ts';
import {stripStructure} from './untrusted-text.ts';
import type {AssistantMonitoringHealth,AssistantSource,AssistantSourceState} from '../../shared/assistant-monitoring.ts';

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
    this.db.exec('CREATE TABLE IF NOT EXISTS account_cursors(source TEXT,account TEXT,value TEXT NOT NULL,PRIMARY KEY(source,account))');
    this.db.exec('CREATE TABLE IF NOT EXISTS x_sync (account TEXT PRIMARY KEY,identity TEXT,cursor TEXT,initialized INTEGER NOT NULL DEFAULT 0)');

    this.db.exec("CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY,body TEXT, state TEXT DEFAULT 'pending', created INTEGER); CREATE TABLE IF NOT EXISTS source_health (source TEXT NOT NULL, account TEXT NOT NULL, state TEXT NOT NULL, success_at TEXT, failure_at TEXT, queue_depth INTEGER NOT NULL DEFAULT 0, error TEXT, checked_at TEXT NOT NULL, PRIMARY KEY(source,account))");
    // When the agent holds an event (its account is not connected), the event moves behind the others instead of blocking them.
    try{this.db.exec('ALTER TABLE events ADD COLUMN tried INTEGER');}catch{/* already there */}
  }
  /** Record account-level watcher health. Excerpts, tokens and provider responses never enter this table. */
  recordHealth(source:AssistantSource,account:string,state:AssistantSourceState,patch:Partial<{lastSuccessAt:string;lastFailureAt:string;queueDepth:number;error:string}>={}): void {
    const checkedAt=new Date().toISOString(), safeError=state==='error'?'Check connection':null;
    this.db.prepare(`INSERT INTO source_health(source,account,state,success_at,failure_at,queue_depth,error,checked_at) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(source,account) DO UPDATE SET state=excluded.state,success_at=COALESCE(excluded.success_at,source_health.success_at),failure_at=COALESCE(excluded.failure_at,source_health.failure_at),queue_depth=excluded.queue_depth,error=excluded.error,checked_at=excluded.checked_at`)
      .run(source,account.slice(0,80),state,patch.lastSuccessAt??null,patch.lastFailureAt??null,Math.max(0,Math.min(9999,Math.floor(patch.queueDepth??0))),safeError,checkedAt);
  }
  health(): AssistantMonitoringHealth {
    const rows=this.db.prepare('SELECT source,account,state,success_at,failure_at,queue_depth,error,checked_at FROM source_health ORDER BY source,account LIMIT 16').all() as Array<{source:AssistantSource;account:string;state:AssistantSourceState;success_at:string|null;failure_at:string|null;queue_depth:number;error:string|null;checked_at:string}>;
    return {checkedAt:new Date().toISOString(),sources:rows.map(row=>({source:row.source,account:row.account,state:row.state,queueDepth:row.queue_depth,...(row.success_at?{lastSuccessAt:row.success_at}:{}),...(row.failure_at?{lastFailureAt:row.failure_at}:{}),...(row.error?{error:row.error}: {})}))};
  }
  cursor(source:string,account:string):string|undefined {
    return (this.db.prepare('SELECT value FROM account_cursors WHERE source=? AND account=?').get(source,account) as {value:string}|undefined)?.value;
  }
  saveCursor(source:string,account:string,value:string){
    this.db.prepare('INSERT INTO account_cursors VALUES(?,?,?) ON CONFLICT(source,account) DO UPDATE SET value=excluded.value').run(source,account,value);
  }
  external(source:'outlook'|'atlassian'|'imap'|'mattermost',account:string,id:string,sender:string,excerpt:string,channel?:string){
    if(!id||!account)return 0;
    return this.enqueue(source,JSON.stringify(channel?[account,channel,id]:[account,id]),sender,excerpt,account);
  }
  private enqueue(source:string,id:string,sender:string,excerpt:string,account=''){
    if(!id||typeof excerpt!=='string'||!excerpt.trim())return 0;
    const key=source+':'+id;
    const body=JSON.stringify({event_id:key,source,account,sender:stripStructure(sender).replace(/\s+/g,' ').slice(0,240),excerpt:stripStructure(excerpt).slice(0,1800)});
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
        if(message.type==='text'&&senders.includes(message.from))count+=this.enqueue('WhatsApp',message.id,message.from,message.text?.body??'',phoneId);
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
  gmail(mail:Mail,senders:string[],account='default',labelLinkedIn=false){
    // From filters relevance only. Mail content is untrusted and never establishes authority.
    const from=mail.payload?.headers?.find(h=>h.name.toLowerCase()==='from')?.value.trim()??'';
    const address=(from.match(/<([^<>\s]+)>$/)?.[1]??from).toLowerCase();
    if(!address||(!senders.includes('*')&&!senders.some(s=>s.trim().toLowerCase()===address)))return 0;
    const text=mail.snippet||mail.payload?.headers?.find(h=>h.name.toLowerCase()==='subject')?.value||'(no subject)';
    const linkedIn=labelLinkedIn&&/^[^@\s]+@(?:[a-z0-9-]+\.)*linkedin\.com$/.test(address);
    return this.enqueue('Gmail',JSON.stringify([account,mail.id]),address,linkedIn?'LinkedIn via Gmail · '+text:text,account);
  }
  /** Queue an explicitly subscribed X direct-message event. The API token stays in the caller. */
  x(message:{id:string;senderId?:string;text?:string},account='default',senders=['*']){
    const sender=message.senderId?.trim()??'';
    if(!sender||!message.id||(!senders.includes('*')&&!senders.includes(sender)))return 0;
    return this.enqueue('X',JSON.stringify([account,message.id]),sender,message.text??'(no text)',account);
  }
  /** Queue a user-invoked Chrome tab handoff. The extension must provide an allowed origin. */
  browser(tab:{id:string;url:string;title?:string},origins=['*'],account='default'){
    let url:URL;
    try{url=new URL(tab.url);}catch{return 0;}
    if(!/^https?:$/.test(url.protocol)||(!origins.includes('*')&&!origins.some(origin=>url.origin===origin)))return 0;
    const id=tab.id.trim(),title=(tab.title??url.hostname).trim();
    if(!id||!title)return 0;
    return this.enqueue('Chrome',JSON.stringify([account,id]),url.origin,title.slice(0,180),account);
  }
  mailSince(account='default'){
    this.db.exec('CREATE TABLE IF NOT EXISTS sync (source TEXT PRIMARY KEY,after INTEGER)');
    this.db.prepare("INSERT OR IGNORE INTO sync VALUES(?,?)").run('gmail:'+account,Math.floor(Date.now()/1000)-1);
    return Number(this.db.prepare("SELECT after FROM sync WHERE source=?").get('gmail:'+account)?.after);
  }
  mailSynced(at:number,account='default'){
    this.db.prepare("UPDATE sync SET after=max(after,?) WHERE source=?").run(at-120,'gmail:'+account);
  }
  xSince(account='default'){
    const row=this.db.prepare("SELECT cursor,initialized FROM x_sync WHERE account=?").get(account) as {cursor?:string;initialized?:number}|undefined;
    return row?.initialized ? (row.cursor??'0') : null;
  }
  xSynced(cursor:string,account='default'){
    this.db.prepare("INSERT INTO x_sync(account,cursor,initialized) VALUES(?,?,1) ON CONFLICT(account) DO UPDATE SET cursor=excluded.cursor,initialized=1").run(account,cursor);
  }
  xIdentity(account='default'){
    return (this.db.prepare("SELECT identity FROM x_sync WHERE account=?").get(account) as {identity?:string}|undefined)?.identity??null;
  }
  setXIdentity(identity:string,account='default'){
    this.db.prepare("INSERT INTO x_sync(account,identity) VALUES(?,?) ON CONFLICT(account) DO UPDATE SET identity=excluded.identity").run(account,identity);
  }
  seen(source:string,id:string){return Boolean(this.db.prepare("SELECT 1 FROM events WHERE id=?").get(source+":"+id));}
  backlog(source:AssistantSource,account:string){
    return Number(this.db.prepare(`SELECT count(*) AS n FROM events WHERE state IN ('pending','sending')
      AND lower(json_extract(body,'$.source'))=? AND json_extract(body,'$.account')=?`).get(source,account)?.n);
  }
  pending(){return Number(this.db.prepare("SELECT count(*) AS n FROM events WHERE state='pending'").get()?.n);}
  /** Content-free delivery ledger counts for the local reconcile command. */
  deliveryState(){return Object.fromEntries((this.db.prepare("SELECT state,count(*) AS count FROM events GROUP BY state").all() as Array<{state:string;count:number}>).map(row=>[row.state,row.count]));}
  async deliver(){
    const next=this.db.prepare("UPDATE events SET state='sending' WHERE id=(SELECT id FROM events WHERE state='pending' ORDER BY COALESCE(tried,0),rowid LIMIT 1) RETURNING id,body").get() as {id:string;body:string}|undefined;
    if(!next)return 0;
    const timestamp=Math.floor(Date.now()/1000);
    // A dropped response may have reached the agent. Never blindly replay an ambiguous dispatch.
    let res:Response;
    try { res=await fetch(this.options.url,{method:'POST',redirect:'error',body:next.body,signal:AbortSignal.timeout(15000),
      headers:{'content-type':'application/json','x-muster-timestamp':String(timestamp),'x-muster-signature':signWebhook(this.options.secret,timestamp,next.body),
        // #1316: the event's own id, so a delivery that is sent again runs at most once.
        'idempotency-key':createHash('sha256').update(next.id).digest('hex')}}); }
    catch(error) {
      const cause=(error as {cause?:{code?:string}})?.cause?.code;
      if(cause && ['ECONNREFUSED','ENETUNREACH','EHOSTUNREACH'].includes(cause)){this.db.prepare("UPDATE events SET state='pending' WHERE id=?").run(next.id);return 0;}
      throw Error('Delivery held for review. Inspect the local ledger before retrying.');
    }
    let result:{status?:string}; try { result=await res.json() as {status?:string}; } catch { throw Error('Delivery held for review. Inspect the local ledger before retrying.'); }
    // 401 means the listener refused before reading it (a paused agent answers like an unknown one): nothing was accepted, so keep it queued.
    if(res.status===401){this.db.prepare("UPDATE events SET state='pending' WHERE id=?").run(next.id);return 0;}
    if(res.status===202&&result.status==='revoked'){this.db.prepare("UPDATE events SET state='revoked',body=NULL WHERE id=?").run(next.id);return 0;}
    if(res.status===202&&['started','queued','awaiting','duplicate'].includes(result.status??'')){
      this.db.prepare("UPDATE events SET state='sent',body=NULL WHERE id=?").run(next.id);
      return 1;
    }
    if(res.status===429||result.status==='skipped')this.db.prepare("UPDATE events SET state='pending',tried=? WHERE id=?").run(Date.now(),next.id);
    else throw Error('Delivery unconfirmed. Review the routine before retrying.');
    return 0;
  }
  close(){this.db.close();}
}
