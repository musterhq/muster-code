/** Signed update, install and recovery on macOS (18-1287), SIMULATED.
 *
 *  The real AppUpdater runs against a local fake GitHub (the same URL mapping as app-updater-e2e.test.ts) and a real `codesign`. The
 *  "publisher" is a throwaway self-signed code-signing certificate in a temporary keychain that this test creates and deletes; the
 *  "other publisher" is a second one. Nothing here is an Apple Developer ID, nothing is notarized or stapled, and the feed is not
 *  GitHub. What it proves is the updater's own logic: it installs only a release that is signed by the same publisher as the running
 *  app and matches its published checksum, refuses everything else without touching the installed app, and its install script swaps the
 *  bundle without ever leaving the installed path half-written.
 *
 *  Opt in with MUSTER_TEST_UPDATE_SIGNING=1 (macOS only; scripts/sim/run-update-signing-tests.sh sets it). It creates a keychain file
 *  in a temp directory, never adds it to the search list and never changes trust settings. */
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test,{after,type TestContext} from 'node:test';
import {AppUpdater,updateAssetName,type GitHubRelease} from '../src/main/app-updater.ts';
import type {UpdateStatus} from '../src/shared/update-protocol.ts';

const ENABLED=process.platform==='darwin'&&Boolean(process.env.MUSTER_TEST_UPDATE_SIGNING);
const SKIP=!ENABLED&&'simulated signed-update run: macOS with MUSTER_TEST_UPDATE_SIGNING=1 (scripts/sim/run-update-signing-tests.sh)';
const sha256=(data:Uint8Array)=>createHash('sha256').update(data).digest('hex');
const sh=(file:string,args:string[])=>execFileSync(file,args,{encoding:'utf8',stdio:['ignore','pipe','pipe']});
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const ARCH='arm64',ID='dev.muster.sim.agent',APP='Muster Agent.app';

/** Two self-signed code-signing identities in one temporary keychain. Created once, deleted when the file is done. */
let keys:Promise<{keychain:string;dir:string}>|undefined;
function keychain():Promise<{keychain:string;dir:string}> {
  keys??=(async()=>{
    const dir=realpathSync(mkdtempSync(path.join(tmpdir(),'muster-sim-sign-')));
    const keychain=path.join(dir,'sim.keychain-db');
    sh('/usr/bin/security',['create-keychain','-p','simpass',keychain]);
    sh('/usr/bin/security',['set-keychain-settings','-t','900',keychain]);
    sh('/usr/bin/security',['unlock-keychain','-p','simpass',keychain]);
    for(const name of ['A','B']){
      const cnf=path.join(dir,`${name}.cnf`);
      writeFileSync(cnf,`[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=Muster Sim Publisher ${name}\n[v3]\nbasicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\n`);
      sh('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-config',cnf,'-keyout',path.join(dir,`${name}.key`),'-out',path.join(dir,`${name}.pem`)]);
      // Legacy PBE and SHA-1 MAC: the macOS keychain cannot read the newer defaults of OpenSSL 3 and later.
      sh('openssl',['pkcs12','-export','-inkey',path.join(dir,`${name}.key`),'-in',path.join(dir,`${name}.pem`),'-out',path.join(dir,`${name}.p12`),'-passout','pass:simpass','-certpbe','PBE-SHA1-3DES','-keypbe','PBE-SHA1-3DES','-macalg','sha1']);
      sh('/usr/bin/security',['import',path.join(dir,`${name}.p12`),'-k',keychain,'-P','simpass','-T','/usr/bin/codesign']);
    }
    try{sh('/usr/bin/security',['set-key-partition-list','-S','apple-tool:,apple:','-s','-k','simpass',keychain]);}catch{/* only needed on some macOS versions */}
    return {keychain,dir};
  })();
  return keys;
}
if(ENABLED)after(async()=>{
  if(!keys)return;
  const {keychain,dir}=await keys;
  try{sh('/usr/bin/security',['delete-keychain',keychain]);}catch{/* already gone */}
  rmSync(dir,{recursive:true,force:true});
});

type Signer='A'|'B'|'adhoc';
interface BundleOptions {version:string;signer:Signer;id?:string;/** The version written into the app's own Info.plist when it differs from the release's. */plistVersion?:string;exit?:number;/** Change a byte of the program after signing. */tamper?:boolean}
/** A tiny but real, signed .app bundle: a shell program that prints its version and exits with `exit`. */
async function bundle(dir:string,o:BundleOptions):Promise<string> {
  const app=path.join(dir,APP);
  rmSync(app,{recursive:true,force:true});
  mkdirSync(path.join(app,'Contents/MacOS'),{recursive:true});
  writeFileSync(path.join(app,'Contents/MacOS/agent'),`#!/bin/sh\necho "muster-sim ${o.version}"\nexit ${o.exit??0}\n`,{mode:0o755});
  writeFileSync(path.join(app,'Contents/Info.plist'),`<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${o.id??ID}</string><key>CFBundleExecutable</key><string>agent</string><key>CFBundleShortVersionString</key><string>${o.plistVersion??o.version}</string><key>CFBundleVersion</key><string>1</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`);
  const {keychain:kc}=await keychain();
  sh('/usr/bin/codesign',o.signer==='adhoc'?['--force','--sign','-',app]:['--force','--sign',`Muster Sim Publisher ${o.signer}`,'--keychain',kc,app]);
  if(o.tamper)writeFileSync(path.join(app,'Contents/MacOS/agent'),`#!/bin/sh\necho "muster-sim ${o.version} TAMPERED"\nexit 0\n`,{mode:0o755});
  return app;
}
const zipOf=(app:string,zip:string)=>{sh('/usr/bin/ditto',['-c','-k','--keepParent',app,zip]);return readFileSync(zip);};

/** A local GitHub with one or more releases (zip + SHA256SUMS each); the updater's two GitHub hosts are mapped onto it. */
async function feed(releases:{version:string;zip:Buffer;sums?:string}[]) {
  const files=new Map<string,Buffer>(),list:GitHubRelease[]=releases.map(r=>{
    const name=updateAssetName('mac-bundle',r.version,ARCH)!;
    files.set(name,r.zip);files.set(`SHA256SUMS-${r.version}`,Buffer.from(r.sums??`${sha256(r.zip)}  ${name}\n`));
    const asset=(n:string,file:string,size:number)=>({name:n,size,browser_download_url:`https://github.com/o/r/releases/download/agent-v${r.version}/${file}`,url:`https://api.github.com/repos/o/r/releases/assets/${file}`});
    return {tag_name:`agent-v${r.version}`,html_url:`https://github.com/o/r/releases/tag/agent-v${r.version}`,draft:false,prerelease:false,body:'',
      assets:[asset(name,name,r.zip.length),asset('SHA256SUMS',`SHA256SUMS-${r.version}`,files.get(`SHA256SUMS-${r.version}`)!.length)]};
  });
  const server=createServer((request,response)=>{
    const url=request.url??'',send=(status:number,body:Buffer|string,type='application/octet-stream')=>{response.writeHead(status,{'content-type':type,'content-length':String(Buffer.byteLength(body))});response.end(body);};
    if(url.startsWith('/api/repos/o/r/releases?'))return send(200,JSON.stringify(list),'application/json');
    const file=files.get(decodeURIComponent(url.split('/').pop()!));
    return file?send(200,file):send(404,'not found');
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=(server.address() as AddressInfo).port;
  const fetchImpl=((input:string|URL,init?:RequestInit)=>{
    const href=String(input);
    const local=href.startsWith('https://api.github.com/')?`http://127.0.0.1:${port}/api/${href.slice('https://api.github.com/'.length)}`:href.startsWith('https://github.com/')?`http://127.0.0.1:${port}/gh/${href.slice('https://github.com/'.length)}`:undefined;
    if(!local)throw new Error(`the updater fetched a non-GitHub URL: ${href}`);
    return fetch(local,init);
  }) as typeof fetch;
  return {fetchImpl,close:()=>new Promise<void>(resolve=>server.close(()=>resolve()))};
}

/** The installed v1.0.0 copy, an updater pointed at it, and a stand-in for "open the app again" that records what it was asked to open. */
async function world(t:TestContext,running:Signer='A') {
  const root=realpathSync(mkdtempSync(path.join(tmpdir(),'muster-sim-upd-')));
  t.after(()=>{try{sh('/bin/chmod',['-R','u+rwX',root]);}catch{/* nothing to restore */}rmSync(root,{recursive:true,force:true});});
  const apps=path.join(root,'Applications');mkdirSync(apps);
  const installed=await bundle(apps,{version:'1.0.0',signer:running});
  const opened=path.join(root,'opened.txt');
  const relaunch=path.join(root,'relaunch.sh');
  writeFileSync(relaunch,`#!/bin/sh\necho "$1" > '${opened}'\n`,{mode:0o755});
  // install.sh waits for this pid to exit; a process that has already ended stands in for "Muster has quit".
  const gone=spawn('/usr/bin/true');await new Promise(resolve=>gone.on('exit',resolve));
  const events:UpdateStatus[]=[];let quits=0;
  const make=(live:{fetchImpl:typeof fetch})=>new AppUpdater({current:'1.0.0',arch:ARCH,exe:path.join(installed,'Contents/MacOS/agent'),repo:'o/r',channel:'stable',settingsFile:path.join(root,'updates.json'),stagingDir:path.join(root,'pending'),
    emit:s=>events.push(s),quit:()=>{quits++;},fetch:live.fetchImpl,retryDelaysMs:[0,0],install:{method:'mac-bundle'},platform:'darwin',pid:gone.pid,relaunch});
  const staging=path.join(root,'build');mkdirSync(staging);
  const release=async(version:string,o:Omit<BundleOptions,'version'|'signer'>&{signer?:Signer;sums?:'wrong'}={}) => {
    const dir=path.join(staging,version);mkdirSync(dir,{recursive:true});
    const app=await bundle(dir,{signer:'A',version,...o});
    const zip=zipOf(app,path.join(dir,'release.zip'));
    return {version,zip,...(o.sums==='wrong'?{sums:`${'0'.repeat(64)}  ${updateAssetName('mac-bundle',version,ARCH)}\n`}:{})};
  };
  const installedVersion=()=>/CFBundleShortVersionString<\/key><string>([^<]+)/.exec(readFileSync(path.join(installed,'Contents/Info.plist'),'utf8'))?.[1];
  const intact=()=>{sh('/usr/bin/codesign',['--verify','--deep','--strict',installed]);return !existsSync(`${installed}.new`)&&!existsSync(`${installed}.previous`);};
  const waitForRelaunch=async()=>{for(let end=Date.now()+20_000;Date.now()<end&&!existsSync(opened);)await sleep(100);assert.ok(existsSync(opened),'the install script finished and asked to open the app again');};
  return {root,apps,installed,opened,events,quits:()=>quits,make,release,installedVersion,intact,waitForRelaunch};
}
const designatedOf=(app:string)=>{const r=execFileSync('/usr/bin/codesign',['-d','-r-',app],{encoding:'utf8',stdio:['ignore','pipe','pipe']});return /designated => (.+)/.exec(r)?.[1];};

// Spec: MUS-SPEC-18-1287A (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1287a)
test('Simulated signed update: a newer release signed by the same publisher is verified, swapped in and the app is opened again, with nothing left behind',{skip:SKIP},async t=>{
  const w=await world(t);
  const before=designatedOf(w.installed);
  assert.match(before??'',/certificate leaf = H"/,'the running app is signed by the test publisher, with a certificate requirement (not a bare hash)');
  const live=await feed([await w.release('2.0.0',{signer:'A'})]);t.after(()=>live.close());
  const updater=w.make(live);
  const result=await updater.check();
  assert.equal(result.phase,'ready',String(result.message));
  assert.equal(w.installedVersion(),'1.0.0','nothing has moved yet: the installed app is only replaced once Muster has quit');
  assert.equal((await updater.install()).phase,'installing');
  assert.equal(w.quits(),1,'Muster is asked to quit');
  await w.waitForRelaunch();
  assert.equal(readFileSync(w.opened,'utf8').trim(),w.installed,'the app is opened again at the same place');
  assert.equal(w.installedVersion(),'2.0.0','the new version is installed');
  assert.ok(w.intact(),'the installed bundle verifies and no .new or .previous copy is left');
  assert.equal(designatedOf(w.installed),before,'the installed app is still signed by the same publisher');
  assert.equal(sh(path.join(w.installed,'Contents/MacOS/agent'),[]).trim(),'muster-sim 2.0.0','and it runs');
  assert.equal(existsSync(path.join(w.root,'pending','2.0.0')),false,'the staged copy is cleaned up');
});

// Spec: MUS-SPEC-18-1287B (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1287b)
test('Simulated signed update: a release signed by another publisher, with a broken signature, a wrong checksum, another app or a wrong version is refused and the installed app is untouched',{skip:SKIP},async t=>{
  const cases:{name:string;make:(w:Awaited<ReturnType<typeof world>>)=>ReturnType<Awaited<ReturnType<typeof world>>['release']>;message:RegExp}[]=[
    {name:'a different publisher',make:w=>w.release('2.0.0',{signer:'B'}),message:/isn.t signed by the same publisher/},
    {name:'a bundle changed after signing',make:w=>w.release('2.0.0',{signer:'A',tamper:true}),message:/signature is invalid/},
    {name:'a download that does not match SHA256SUMS',make:w=>w.release('2.0.0',{signer:'A',sums:'wrong'}),message:/didn.t match its published checksum/},
    {name:'a different app',make:w=>w.release('2.0.0',{signer:'A',id:'dev.muster.sim.other'}),message:/different app/},
    {name:'a version that is not the one advertised',make:w=>w.release('2.0.0',{signer:'A',plistVersion:'2.0.1'}),message:/version doesn.t match/},
  ];
  for(const c of cases){
    const w=await world(t);
    const live=await feed([await c.make(w)]);
    const updater=w.make(live);
    const result=await updater.check();
    assert.equal(result.phase,'error',`${c.name}: refused`);
    assert.match(String(result.message),c.message,c.name);
    assert.equal((await updater.install()).phase,'error','and install() does nothing for it: there is no staged update');
    assert.equal(w.quits(),0,`${c.name}: Muster is not asked to quit`);
    assert.equal(w.installedVersion(),'1.0.0',`${c.name}: the installed app is still 1.0.0`);
    assert.ok(w.intact(),`${c.name}: and it still verifies, with nothing left beside it`);
    assert.equal(existsSync(path.join(w.root,'pending','2.0.0')),false,`${c.name}: nothing is left staged`);
    assert.equal(existsSync(w.opened),false,`${c.name}: the install script never ran`);
    await live.close();
  }
});

// Spec: MUS-SPEC-18-1287C (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1287c)
test('Simulated signed update: an older or equal release is not offered, and a copy that is not properly signed cannot verify updates at all',{skip:SKIP},async t=>{
  const w=await world(t);
  const live=await feed([await w.release('0.9.0',{signer:'A'}),await w.release('1.0.0',{signer:'A'})]);t.after(()=>live.close());
  const result=await w.make(live).check();
  assert.equal(result.phase,'up-to-date','a downgrade and the same version are not offered');
  assert.equal(w.installedVersion(),'1.0.0');

  const adhoc=await world(t,'adhoc');
  assert.match(designatedOf(adhoc.installed)??'',/cdhash/,'control: the running app is ad-hoc signed, so its requirement is a bare hash');
  const live2=await feed([await adhoc.release('2.0.0',{signer:'A'})]);t.after(()=>live2.close());
  const refused=await adhoc.make(live2).check();
  assert.equal(refused.phase,'error');
  assert.match(String(refused.message),/isn.t signed, so it can.t verify updates/,'an ad-hoc signed copy (a developer build) has no publisher to compare with');
  assert.ok(adhoc.intact());
});

// Spec: MUS-SPEC-18-1287D (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1287d)
test('Simulated signed update: when the copy into place fails the installed app is left exactly as it was and is opened again',{skip:SKIP},async t=>{
  const w=await world(t);
  const live=await feed([await w.release('2.0.0',{signer:'A'})]);t.after(()=>live.close());
  const updater=w.make(live);
  assert.equal((await updater.check()).phase,'ready');
  // The verified copy becomes unreadable between verification and installation (a full or failing disk behaves the same for ditto).
  const staged=path.join(w.root,'pending','2.0.0','app',APP);
  chmodSync(path.join(staged,'Contents'),0o000);
  t.after(()=>{try{chmodSync(path.join(staged,'Contents'),0o755);}catch{/* removed */}});
  assert.equal((await updater.install()).phase,'installing');
  await w.waitForRelaunch();
  assert.equal(w.installedVersion(),'1.0.0','the old version is still installed');
  assert.ok(w.intact(),'it still verifies and no half-copied .new or .previous bundle is left beside it');
  assert.equal(readFileSync(w.opened,'utf8').trim(),w.installed,'and the old app is the one opened again');
  assert.equal(sh(path.join(w.installed,'Contents/MacOS/agent'),[]).trim(),'muster-sim 1.0.0');
});

// Spec: MUS-SPEC-18-1287E (docs/spec/clauses/18-updates-release-and-packaging.md#mus-spec-18-1287e)
test('Simulated signed update, KNOWN GAP pinned: a correctly signed release that does not start is installed and nothing rolls it back',{skip:SKIP},async t=>{
  const w=await world(t);
  const live=await feed([await w.release('2.0.0',{signer:'A',exit:1})]);t.after(()=>live.close());
  const updater=w.make(live);
  assert.equal((await updater.check()).phase,'ready','signature and checksum are all the updater checks: a release that exits at start is indistinguishable here');
  await updater.install();
  await w.waitForRelaunch();
  await sleep(1500);
  assert.equal(w.installedVersion(),'2.0.0');
  assert.throws(()=>sh(path.join(w.installed,'Contents/MacOS/agent'),[]),'the installed release exits with an error');
  assert.equal(existsSync(`${w.installed}.previous`),false,
    'GAP: the previous version is deleted as soon as the swap succeeds, and there is no start-up health check, so no automatic rollback exists. When one is built, this case changes to expect 1.0.0 back.');
});
