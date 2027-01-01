/** Run under Node 24 with --experimental-transform-types. Only listens on localhost. */
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {AssistantInbox} from '../src/runtime/automations/assistant-inbox.ts';
import {pollXAccount} from '../src/runtime/automations/x-poll.ts';
import {signWebhook} from '../src/runtime/automations/webhook.ts';
import {PollFailures,httpError,pollOnce} from '../src/runtime/automations/poll-failures.ts';

process.umask(0o077);
const config=JSON.parse(readFileSync(resolve(process.argv[2]),'utf8'));
const read=path=>readFileSync(path,'utf8').trim();
const wa=config.whatsapp,accounts=config.gmail??[],personal=config.personal, xAccounts=config.x??[], browser=config.browser;
if(!Array.isArray(accounts)||accounts.some(a=>!a.id||!a.senders?.length)||new Set(accounts.map(a=>a.id)).size!==accounts.length)throw Error('Each Gmail account needs a unique id and a sender list.');
if(!Array.isArray(xAccounts)||xAccounts.some(a=>typeof a.id!=='string'||!a.id.trim()||!a.accessTokenFile||!Array.isArray(a.senders)||!a.senders.length)||new Set(xAccounts.map(a=>a.id)).size!==xAccounts.length)throw Error('Each X account needs a unique id, token file and a sender list.');
const watchers={
  mattermost:async a=>{const {pollMattermost}=await import('../src/runtime/automations/mattermost-poll.ts');return pollMattermost(inbox,{...a,accessToken:read(a.accessTokenFile)});},
  outlook:async a=>{const {pollOutlook}=await import('../src/runtime/automations/outlook-poll.ts');return pollOutlook(inbox,{...a,accessToken:read(a.accessTokenFile)});},
  atlassian:async a=>{const {pollAtlassian}=await import('../src/runtime/automations/atlassian-poll.ts');return pollAtlassian(inbox,{...a,apiToken:read(a.apiTokenFile)});},
  imap:async a=>{const {pollImap}=await import('../src/runtime/automations/imap-poll.ts');return pollImap(inbox,{...a,password:read(a.passwordFile)});},
};
for(const source of Object.keys(watchers)){
  const items=config[source]??[];
  if(!Array.isArray(items)||items.some(a=>typeof a?.id!=='string'||!a.id.trim()||a.id.length>80||
      (source==='mattermost'?(!Array.isArray(a.channels)||!a.channels.length):source!=='atlassian'&&(!Array.isArray(a.senders)||!a.senders.length)))||
      new Set(items.map(a=>a.id)).size!==items.length)throw Error('Invalid account configuration for '+source);
}
if(!wa&&!accounts.length&&!personal&&!xAccounts.length&&!browser&&!Object.keys(watchers).some(source=>config[source]?.length))throw Error('Configure at least one account.');
const inbox=new AssistantInbox({file:config.database,url:config.hook,secret:read(config.hookSecretFile),
  ...(wa?{phoneId:wa.phoneId,senders:wa.senders,appSecret:read(wa.appSecretFile)}:{})});
async function report(source,account,state,stoppedAfter){
  const at=new Date().toISOString();
  const queueDepth=inbox.backlog(source,account);
  const success=state==='connected';
  inbox.recordHealth(source,account,state,{queueDepth,...(success?{lastSuccessAt:at}:{lastFailureAt:at})});
  const body=JSON.stringify({monitoring:'heartbeat',source,account,state,queue_depth:queueDepth,
    ...(success?{last_success_at:at}:{last_failure_at:at}),...(stoppedAfter?{stopped:'true',failures:String(stoppedAfter)}:{})});
  try{
    const timestamp=Math.floor(Date.now()/1000);
    const response=await fetch(config.hook,{method:'POST',redirect:'error',body,headers:{
      'content-type':'application/json','x-muster-timestamp':String(timestamp),
      'x-muster-signature':signWebhook(read(config.hookSecretFile),timestamp,body)
    },signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error();
    await response.body?.cancel();
  }catch{console.error('Monitoring update failed for',source);}
}
const server=(wa||browser)?createServer(async (req,res)=>{
  const finish=(status,body='')=>{res.writeHead(status,{'content-type':'text/plain'});res.end(body);};
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/browser'&&browser){
      const token=read(browser.tokenFile);
      if(req.method!=='POST'||token.length<32||req.headers['x-muster-browser-token']!==token)return finish(403);
      let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>65536)return finish(413);chunks.push(chunk);}
      const item=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const account=browser.account??'default'; if(!inbox.browser(item,browser.origins??[],account))return finish(403);
      finish(202);
      await drain();
      await report('chrome',account,'connected');
      return;
    }
    if(url.pathname!=='/whatsapp'||!wa)return finish(404);
    if(req.method==='GET'){
      if(url.searchParams.get('hub.mode')!=='subscribe'||url.searchParams.get('hub.verify_token')!==read(wa.verifyTokenFile))return finish(403);
      return finish(200,url.searchParams.get('hub.challenge')??'');
    }
    if(req.method!=='POST')return finish(405);
    let size=0;const chunks=[];
    for await(const chunk of req){size+=chunk.length;if(size>262144)return finish(413);chunks.push(chunk);}
    inbox.whatsapp(Buffer.concat(chunks).toString('utf8'),req.headers['x-hub-signature-256']??'');
    finish(200);
    await drain();
    await report('whatsapp',wa.phoneId,'connected');
  }catch(e){finish(e.message==='Invalid signature.'?403:500);}
}):null;
server?.listen(wa?.port??browser?.port??47832,'127.0.0.1');

async function pollX(account){
  await pollXAccount(inbox,{id:account.id,accessToken:read(account.accessTokenFile),senders:account.senders});
}

async function listMail(gmail){
  const headers={authorization:'Bearer '+read(gmail.accessTokenFile)};
  async function request(suffix){
    const r=await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages'+suffix,{headers,redirect:'error',signal:AbortSignal.timeout(12000)});
    if(!r.ok)throw httpError('Gmail unavailable',r);
    return r.json();
  }
  const started=Math.floor(Date.now()/1000);
  const query=new URLSearchParams({q:'in:inbox after:'+inbox.mailSince(gmail.id),maxResults:'100'});
  let pages=0;
  do{
    const result=await request('?'+query);
    for(const item of result.messages??[]){
      if(!/^[a-z0-9]+$/i.test(item.id)||inbox.seen('Gmail',JSON.stringify([gmail.id,item.id])))continue;
      const mail=await request('/'+item.id+'?format=metadata&metadataHeaders=From&metadataHeaders=Subject');
      inbox.gmail(mail,gmail.senders,gmail.id,gmail.labelLinkedIn===true);
    }
    if(!result.nextPageToken){inbox.mailSynced(started,gmail.id);return;}
    query.set('pageToken',result.nextPageToken);
  }while(++pages<10);
  throw Error("Mailbox page limit reached");
}
let delivering=false;
// Failed reads in a row per account (rate limits not counted); at the limit that account stops being read until the watcher starts again.
const failures=new PollFailures();
// No slow mailbox can block the other accounts or start overlapping reads.
function watch(source,account,sync){
  async function tick(){
    let again=true;
    try{
      again=await pollOnce(source+':'+account.id,failures,async()=>{await sync(account);await drain();},(state,stoppedAfter)=>report(source,account.id,state,stoppedAfter));
    }finally{if(again)setTimeout(tick,60000);}
  }
  void tick();
}
async function drain(){
  if(delivering||!inbox.pending())return;
  delivering=true;
  try{await inbox.deliver();}catch{console.error('Delivery uncertain. Check automation history before retrying.');}finally{delivering=false;}
}
for(const [source,sync] of Object.entries(watchers))for(const account of config[source]??[])watch(source,account,sync);
for(const account of accounts)watch('gmail',account,listMail);
for(const account of xAccounts)watch('x',account,pollX);
void drain();setInterval(drain,30000);

// Receive only. Do not invoke the gateway's normal chat-and-reply loop.
if(personal){
  if(!personal.chats?.length||!personal.gatewayModule)throw Error('Choose the gateway module and personal chat scope.');
  const {createRequire}=await import('node:module');
  const {pathToFileURL}=await import('node:url');
  const entry=resolve(personal.gatewayModule),gateway=await import(pathToFileURL(entry).href);
  const baileys=await import(pathToFileURL(createRequire(entry).resolve('@whiskeysockets/baileys')).href);
  const auth=await gateway.prepareWhatsAppAuthState({account:personal.account,sessionDir:personal.sessionDir});
  if(!auth.state.creds.registered&&!auth.state.creds.me)throw Error('Link this account in Muster before starting the watcher.');
  const alias=personal.account??'default';
  let pulse;
  const connect=()=>{
    const socket=baileys.default({auth:auth.state,printQRInTerminal:false,markOnlineOnConnect:false,syncFullHistory:false});
    socket.ev.on('creds.update',auth.saveCreds);
    socket.ev.on('messages.upsert',({type,messages})=>{
      if(type!=='notify')return;
      for(const item of messages){
        const jid=item.key?.remoteJid;
        if(!jid||item.key.fromMe||!/@(s\.whatsapp\.net|g\.us|lid)$/.test(jid))continue;
        if(!personal.chats.includes('*')&&!personal.chats.includes(jid))continue;
        if(!item.message?.conversation&&!item.message?.extendedTextMessage?.text)continue;
        const msg=gateway.whatsAppWebMessageToSurfaceMessage(item,{account:personal.account});
        if(msg&&inbox.personal(msg,personal.chats,alias))void drain();
      }
    });
    socket.ev.on('connection.update',({connection,lastDisconnect})=>{
      if(connection==='open'){
        clearInterval(pulse);
        void report('whatsapp',alias,'connected');
        pulse=setInterval(()=>void report('whatsapp',alias,'connected'),120000);
      }
      if(connection!=='close')return;
      clearInterval(pulse);
      const code=lastDisconnect?.error?.output?.statusCode;
      if(code===401||code===440){
        void report('whatsapp',alias,'disconnected');
        console.error('WhatsApp session disconnected. Check linked devices.');
        return;
      }
      void report('whatsapp',alias,'stale');
      setTimeout(connect,15000);
    });
  };
  connect();
}
