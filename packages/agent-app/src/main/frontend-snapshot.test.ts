import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, realpath, rename, rm, symlink, truncate, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {frontendResponse, readFrontendSnapshot, watchFrontend} from './frontend-snapshot.ts';

// Spec: MUS-SPEC-15-1163A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1163a)
test('Serve a deterministic offline frontend snapshot and notice nested or replaced builds until stopped', async t => {
  const root=await mkdtemp(join(await realpath(tmpdir()),'frontend-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  const dir=join(root,'build'), other=join(root,'next');
  const entries=[
    ['index.html','<script src="assets/app.js"></script>'], ['assets/app.js','throw Error("do not execute")'],
    ['assets/main.css','body{}'], ['assets/book.woff2','font'], ['assets/blue dot.png','image'], ['README.md','# Notes'],
  ];
  for (const folder of [dir,other]) {
    await mkdir(join(folder,'assets'),{recursive:true});
    for (const [name,body] of folder===dir?entries:[...entries].reverse()) await writeFile(join(folder,name),body);
  }
  const original=await readFrontendSnapshot(dir);
  const expected=createHash('sha256');
  for(const entry of [...entries].sort(([a],[b])=>Buffer.compare(Buffer.from(a),Buffer.from(b)))) {
    for(const field of entry) {
      const length=Buffer.alloc(4);
      length.writeUInt32BE(Buffer.byteLength(field));
      expected.update(length).update(field);
    }
  }
  assert.equal(original.digest,expected.digest('hex'));
  assert.equal((await readFrontendSnapshot(other)).digest,original.digest);
  const get=(name:string)=>frontendResponse(original.files,name);
  const home=get('/');
  assert.equal(await home.text(),entries[0][1]);
  assert.match(home.headers.get('content-type')!,/^text\/html/);
  assert.equal(home.headers.get('x-content-type-options'),'nosniff');
  assert.equal(home.headers.get('cache-control'),'no-store');
  const policy=home.headers.get('content-security-policy')!.split(';').map(part=>part.trim());
  for (const directive of ["default-src 'none'","script-src 'self'","style-src 'self' 'unsafe-inline'","connect-src 'none'",
    "frame-src 'none'","frame-ancestors 'none'","form-action 'none'","base-uri 'none'","object-src 'none'","worker-src 'self'"])
    assert.ok(policy.includes(directive),directive);
  for(const [name,mime] of [['assets/blue%20dot.png','image/png'],['assets/book.woff2','font/woff2'],['assets/app.js','text/javascript'],['assets/main.css','text/css'],['README.md','text/plain']]){
    const reply=get('/'+name);
    assert.equal(reply.status,200);assert.equal(reply.headers.get('content-type')?.split(';')[0],mime);
    assert.equal(reply.headers.get('content-security-policy'),home.headers.get('content-security-policy'));
  }
  for(const path of ['','/../index.html','/%2e%2e/index.html','//index.html','/assets%2fapp.js','/assets%5capp.js',
    '/%252e%252e/index.html','/index.html%00','/C:/index.html','/missing.js','/index.html?x','/index.html#x','/%FF','/./index.html','/assets//app.js']){
    const reply=get(path);assert.ok(!reply.ok,path);assert.equal(reply.headers.get('x-content-type-options'),'nosniff');
  }
  let events=0;
  const stop=watchFrontend(dir,()=>{events++;});
  t.after(stop);
  const changed=async(n:number)=>{
    for(let i=0;events<n&&i<100;i++)await delay(40);
    assert.ok(events>=n,'a changed build was detected');
  };
  const js=join(dir,'assets/app.js');
  await writeFile(js,'one');await writeFile(js,'two');await writeFile(js,'three');
  await changed(1);await delay(350);
  assert.equal(events,1);
  assert.equal(await get('/assets/app.js').text(),entries[1][1]);
  const edited=await readFrontendSnapshot(dir);
  assert.notEqual(edited.digest,original.digest);
  await rename(dir,join(root,'old'));await rename(other,dir);
  await changed(2);
  await rename(js,join(dir,'assets/new.js'));await changed(3);
  assert.notEqual((await readFrontendSnapshot(dir)).digest,original.digest);
  stop();stop();const stopped=events;
  await writeFile(js,'again');await delay(400);assert.equal(events,stopped);
  const unsafe=join(root,'unsafe');await mkdir(unsafe);
  await assert.rejects(readFrontendSnapshot(unsafe));
  await writeFile(join(unsafe,'index.html'),'work');
  for (const name of ['.env','key.pem','preview.svg','script.cjs']) {
    await writeFile(join(unsafe,name),'private');await assert.rejects(readFrontendSnapshot(unsafe));await rm(join(unsafe,name));
  }
  await symlink(dir,join(unsafe,'linked'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(readFrontendSnapshot(unsafe));await assert.rejects(readFrontendSnapshot(join(unsafe,'linked')));
  await rm(join(unsafe,'linked'),{recursive:true});
  await writeFile(join(unsafe,'huge.png'),'');await truncate(join(unsafe,'huge.png'),16*1024*1024+1);
  await assert.rejects(readFrontendSnapshot(unsafe));await rm(join(unsafe,'huge.png'));
  await mkdir(join(unsafe,...Array(13).fill('d')),{recursive:true});
  await assert.rejects(readFrontendSnapshot(unsafe));
});
