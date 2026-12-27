/** Hosted worker files on this Mac: the backend downloads `/api/outputs/:id` with the connection's own sign-in and says what the server said;
 *  `paperclip.file.fetch` checks the SHA-256 (the server's and the list's) before anything is kept; a download into Downloads never replaces a
 *  file the person already has. The server is faked; nothing here talks to a real one. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test,type TestContext} from 'node:test';
import {createPaperclipDomain} from '../src/runtime/domains/paperclip.ts';
import {MusterServerBackend} from '../src/runtime/server/muster-server-backend.ts';
import {SERVER_SECRET} from '../src/runtime/server/config.ts';
import {uniqueDownloadPath} from '../src/main/download-path.ts';
import type {DomainContext} from '../src/runtime/domains/types.ts';

const ID='11111111-1111-4111-8111-111111111111',BAD='22222222-2222-4222-8222-222222222222',GONE='33333333-3333-4333-8333-333333333333';
const BYTES=Buffer.from('sku,qty\nA1,3\n'),SHA=createHash('sha256').update(BYTES).digest('hex');
const BASE='https://muster.example.com';
interface Seen{url:string;authorization?:string}
function fakeServer(){
  const seen:Seen[]=[];
  const fetch=(async(input:string,init:RequestInit={})=>{
    const url=new URL(input),headers=Object.fromEntries(Object.entries((init.headers??{}) as Record<string,string>).map(([k,v])=>[k.toLowerCase(),v]));
    seen.push({url:url.pathname,authorization:headers.authorization});
    if(url.pathname===`/api/outputs/${ID}`)return new Response(BYTES,{status:200,headers:{'content-type':'text/csv','content-disposition':`attachment; filename="report.csv"; filename*=UTF-8''r%C3%A9sum%C3%A9%20report.csv`,'x-muster-sha256':SHA}});
    // A server whose own header disagrees with the bytes it sent (a corrupted or swapped body).
    if(url.pathname===`/api/outputs/${BAD}`)return new Response(Buffer.from('tampered'),{status:200,headers:{'content-type':'text/csv','content-disposition':'attachment; filename="bad.csv"','x-muster-sha256':SHA}});
    if(url.pathname===`/api/outputs/${GONE}`)return new Response(JSON.stringify({error:'removed'}),{status:410});
    if(url.pathname.startsWith('/api/outputs/'))return new Response(JSON.stringify({error:'nope'}),{status:404});
    return new Response(JSON.stringify({ok:true,value:{server:{name:'Acme',version:'0.2.10'}}}),{status:200,headers:{'content-type':'application/json'}});
  }) as never;
  return {seen,fetch};
}

// Spec: MUS-SPEC-13-1275K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275k)
test('the backend downloads a hosted file with this connection\'s own sign-in and reads its name and checksum',async()=>{
  const server=fakeServer(),backend=new MusterServerBackend({baseUrl:BASE,token:'mst_token'},{fetch:server.fetch});
  const file=await backend.hostedFile(ID,10*1048576);
  assert.deepEqual([file.bytes.equals(BYTES),file.contentType,file.name,file.sha256],[true,'text/csv','résumé report.csv',SHA]);
  assert.deepEqual(server.seen,[{url:`/api/outputs/${ID}`,authorization:'Bearer mst_token'}]);
  await assert.rejects(backend.hostedFile(ID,4),/larger than Muster will open/);
  await assert.rejects(backend.hostedFile('../../etc/passwd',100),/not on the server/);
  assert.equal(server.seen.length,2,'a path-shaped id never reaches the server');
  await assert.rejects(backend.hostedFile('44444444-4444-4444-8444-444444444444',100),/not on the server, or you may not open its ticket/);
  await assert.rejects(backend.hostedFile(GONE,100),/removed, or was too large to be kept/);
});

async function connected(t:TestContext){
  const dir=await mkdtemp(join(tmpdir(),'muster-hosted-files-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const values=new Map<string,string>([[SERVER_SECRET,'mst_token']]);
  const secrets={status:(id:string)=>({stored:values.has(id),updatedAt:null,secureStorage:true}),get:(id:string)=>values.get(id),set(id:string,v:string){values.set(id,v);return this.status(id);},clear(id:string){values.delete(id);return this.status(id);}};
  const memory=new DatabaseSync(':memory:');t.after(()=>memory.close());
  const context={dataDir:dir,db:()=>memory,store:{snapshot:()=>({folders:[]})},emit(){},hooks:{},async invoke(command:string){if(command==='mailbox.list')return {messages:[],unacked:0,pending:0};if(command==='project.list')return [];throw new Error(`unexpected ${command}`);}} as unknown as DomainContext;
  const server=fakeServer();
  const domain=createPaperclipDomain(context,{fetch:server.fetch,secrets:()=>secrets as never,timers:{setTimeout:(()=>0) as never,clearTimeout:(()=>undefined) as never}});
  t.after(()=>domain.dispose?.());
  await domain.handlers['paperclip.config.set']!({mode:'custom',baseUrl:BASE,token:'mst_token',backend:'muster-server'});
  return {dir,domain,server,call:(input:Record<string,unknown>)=>Promise.resolve(domain.handlers['paperclip.file.fetch']!(input)) as Promise<any>};
}

// Spec: MUS-SPEC-13-1275L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275l)
test('paperclip.file.fetch keeps a private, checked copy and refuses a file whose checksum is wrong',async t=>{
  const h=await connected(t);
  const ok=await h.call({id:ID,sha256:SHA});
  assert.deepEqual([ok.kind,ok.name,ok.size,ok.mime],['cached','résumé report.csv',BYTES.length,'text/csv']);
  assert.ok((await readFile(ok.path)).equals(BYTES));
  assert.equal(((await stat(ok.path)).mode&0o777),0o600,'the cached copy is private');
  // The list's checksum is not the server's current one: nothing is kept.
  await assert.rejects(h.call({id:ID,sha256:'f'.repeat(64)}),/checksum mismatch\)\. Nothing was saved/);
  // The server's own header disagrees with the bytes it sent.
  await assert.rejects(h.call({id:BAD}),/checksum mismatch\)\. Nothing was saved/);
  const cacheRoot=join(h.dir,'server-outputs');
  const kept:string[]=[];for(const origin of await readdir(cacheRoot))for(const folder of await readdir(join(cacheRoot,origin)))kept.push(...await readdir(join(cacheRoot,origin,folder)));
  assert.deepEqual(kept,['résumé report.csv'],'only the file that checked out is on disk');
  await assert.rejects(h.call({id:'not-an-id'}),/Unknown file/);
  await assert.rejects(h.call({id:GONE}),/removed, or was too large/);
});

// Spec: MUS-SPEC-13-1275M (docs/spec/clauses/13-muster-server.md#mus-spec-13-1275m)
test('a download never replaces a file in Downloads: report.pdf, report (1).pdf, report (2).pdf',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'muster-downloads-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  assert.equal(await uniqueDownloadPath(dir,'report.pdf'),join(dir,'report.pdf'));
  await writeFile(join(dir,'report.pdf'),'mine');
  assert.equal(await uniqueDownloadPath(dir,'report.pdf'),join(dir,'report (1).pdf'));
  await writeFile(join(dir,'report (1).pdf'),'mine too');
  assert.equal(await uniqueDownloadPath(dir,'report.pdf'),join(dir,'report (2).pdf'));
  await writeFile(join(dir,'notes'),'x');
  assert.equal(await uniqueDownloadPath(dir,'notes'),join(dir,'notes (1)'));
  assert.equal(await uniqueDownloadPath(dir,'../../evil.sh'),join(dir,'evil.sh'),'a name with a path keeps only its last part');
});

// Spec: MUS-SPEC-13-1276H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1276h)
test('paperclip.file.remove asks the server to remove that file with this sign-in, and says a refusal in plain words',async t=>{
  const asked:{command?:string;input?:{id?:string};authorization?:string}[]=[];
  const fetch=(async(input:string,init:RequestInit={})=>{
    const url=new URL(input),body=init.body?JSON.parse(String(init.body)):{};
    if(url.pathname!=='/rpc')return new Response(JSON.stringify({ok:true,value:{server:{name:'Acme',version:'0.2.10'}}}),{status:200});
    asked.push({command:body.command,input:body.input,authorization:(init.headers as Record<string,string>).authorization});
    if(body.input.id===GONE)return new Response(JSON.stringify({ok:false,error:'File not found.',code:'not-found'}),{status:404});
    return new Response(JSON.stringify({ok:true,value:{id:body.input.id,name:'report.csv',state:'removed',sha256:SHA}}),{status:200});
  }) as never;
  const backend=new MusterServerBackend({baseUrl:BASE,token:'mst_token'},{fetch});
  assert.deepEqual(await backend.hostedFileRemove(ID),{id:ID,name:'report.csv',state:'removed'},'only the id, name and state come back');
  assert.deepEqual(asked,[{command:'server.output.remove',input:{id:ID},authorization:'Bearer mst_token'}]);
  await assert.rejects(backend.hostedFileRemove(GONE),/not on the server, or you may not change its project/);
  await assert.rejects(backend.hostedFileRemove('../../x'),/not on the server/);
  assert.equal(asked.length,2,'a path-shaped id never reaches the server');
  t.diagnostic('ok');
});
