import {createHash} from 'node:crypto';
import {constants, lstatSync, opendirSync, realpathSync, watch, type BigIntStats, type FSWatcher} from 'node:fs';
import {lstat, open, opendir, realpath} from 'node:fs/promises';
import {basename, dirname, extname, isAbsolute, join, relative, resolve} from 'node:path';

const MAX_FILES=2048, MAX_DIRS=128, MAX_DEPTH=12;
const MAX_FILE_BYTES=16*1024*1024, MAX_TOTAL_BYTES=64*1024*1024;
const types = new Map(Object.entries({
  html:'text/html; charset=utf-8', htm:'text/html; charset=utf-8',
  js:'text/javascript; charset=utf-8', mjs:'text/javascript; charset=utf-8', css:'text/css; charset=utf-8',
  txt:'text/plain; charset=utf-8', json:'application/json', webmanifest:'application/manifest+json',
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp',
  ico:'image/x-icon', avif:'image/avif', bmp:'image/bmp',
  woff:'font/woff', woff2:'font/woff2', ttf:'font/ttf', otf:'font/otf',
}));
const mime = (path:string) => path==='README.md'?'text/plain; charset=utf-8':types.get(extname(path).slice(1).toLowerCase());
const headers = {
  'content-security-policy': [
    "default-src 'none'", "script-src 'self'", "script-src-attr 'none'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self'", "font-src 'self'", "worker-src 'self'", "manifest-src 'self'", "connect-src 'none'",
    "frame-src 'none'", "frame-ancestors 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'none'",
  ].join('; '),
  'x-content-type-options':'nosniff', 'cache-control':'no-store', 'referrer-policy':'no-referrer',
  'x-dns-prefetch-control':'off', 'x-frame-options':'DENY', 'cross-origin-opener-policy':'same-origin',
  'cross-origin-resource-policy':'same-origin',
  'permissions-policy':'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), display-capture=(), usb=(), serial=(), hid=(), payment=()',
};

// URLs and filesystem names must denote the same single component on every OS.
function validName(name:string) {
  return !!name && !name.startsWith('.') && !/[. ]$/.test(name) && Buffer.byteLength(name)<=255 &&
    !/[\\/:*?"<>|#%\x00-\x1f\x7f\ufffd\u202a-\u202e\u2066-\u2069]/.test(name) &&
    !/^(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
}
function rootPath(dir:string) {
  if (!isAbsolute(dir) || /^[\\/]{2}/.test(dir) || dir.split(/[\\/]/).includes('..') || resolve(dir)===dirname(resolve(dir)))
    throw Error('Choose a local frontend build folder.');
  return resolve(dir);
}
const changed=()=>Error('The frontend changed while loading. Wait for the build to finish and try again.');
const unsafe=()=>Error('The frontend must contain only local, supported files and folders without links.');
const tooLarge=()=>Error('This frontend exceeds the build limits of 2,048 files, 128 folders, 12 levels, 16 MiB per file or 64 MiB in total.');
function same(before:BigIntStats, after:BigIntStats) {
  return before.dev===after.dev && before.ino===after.ino && before.mode===after.mode &&
    before.size===after.size && before.mtimeNs===after.mtimeNs && before.ctimeNs===after.ctimeNs;
}

/** No executable imports or URL handling here. Serve only bytes copied from a
 * complete build. Recheck the tree before offering a digest for approval. */
export async function readFrontendSnapshot(dir:string):Promise<{digest:string;files:Map<string,Buffer>}> {
  const selected=rootPath(dir);
  const initial=await lstat(selected,{bigint:true});
  if (!initial.isDirectory() || initial.isSymbolicLink()) throw unsafe();
  const root=await realpath(selected);
  const files=new Map<string,Buffer>(), seen=new Set<string>(), stamps=new Map<string,BigIntStats>();
  let directories=0,total=0;
  async function collect(folder:string,prefix:string,depth:number,stat:BigIntStats) {
    if (++directories>MAX_DIRS || depth>MAX_DEPTH) throw tooLarge();
    if (relative(root,await realpath(folder))!==relative(root,folder)) throw unsafe();
    stamps.set(folder,stat);
    for await (const item of await opendir(folder)) {
      const path=join(folder,item.name);
      const before=await lstat(path,{bigint:true});
      if (before.isSymbolicLink() || (!before.isDirectory()&&!before.isFile())) throw unsafe();
      if (before.isFile() && (item.name==='.DS_Store'||item.name==='Thumbs.db')) continue;
      const name=prefix+item.name;
      const key=name.normalize('NFC').toLowerCase();
      if (!validName(item.name) || Buffer.byteLength(name)>1024 || seen.has(key)) throw unsafe();
      seen.add(key);
      if (before.isDirectory()) {
        await collect(path,name+'/',depth+1,before);
        continue;
      }
      if (!mime(name) || before.nlink!==1n) throw unsafe();
      if (files.size>=MAX_FILES || before.size>MAX_FILE_BYTES || (total+=Number(before.size))>MAX_TOTAL_BYTES) throw tooLarge();
      const handle=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
      try {
        if (!same(before,await handle.stat({bigint:true})) || relative(root,await realpath(path))!==relative(root,path)) throw changed();
        const buffer=Buffer.alloc(Number(before.size));
        for(let offset=0;offset<buffer.length;) {
          const {bytesRead}=await handle.read(buffer,offset,buffer.length-offset,offset);
          if (!bytesRead) throw changed();
          offset+=bytesRead;
        }
        if (!same(before,await handle.stat({bigint:true}))) throw changed();
        files.set(name,buffer);
        stamps.set(path,before);
      } finally {await handle.close();}
    }
  }
  await collect(root,'',0,initial);
  if (!files.get('index.html')?.length) throw Error('Choose a build folder containing index.html.');
  for (const [path,before] of stamps) if (!same(before,await lstat(path,{bigint:true}))) throw changed();
  if (!same(initial,await lstat(selected,{bigint:true}))) throw changed();

  // SHA-256 over bytewise sorted UTF-8 relative POSIX paths. Each path and
  // each body is individually prefixed by its unsigned 32-bit big-endian size.
  const hash=createHash('sha256'), length=Buffer.alloc(4);
  const ordered=[...files].map(([name,body])=>({path:Buffer.from(name),body})).sort((a,b)=>Buffer.compare(a.path,b.path));
  for(const {path,body} of ordered) for(const field of [path,body]) {
    length.writeUInt32BE(field.length);hash.update(length);hash.update(field);
  }
  return {digest:hash.digest('hex'),files};
}

/** The protocol handler validates the origin and method. A pathname is never
 * converted to a disk path, nor is a missing asset replaced by an HTML page. */
export function frontendResponse(files:Map<string,Buffer>,pathname:string):Response {
  const fail=(status:number)=>new Response(status===404?'Not found':'Invalid path',{
    status,headers:{...headers,'content-type':'text/plain; charset=utf-8'},
  });
  if (!pathname.startsWith('/') || pathname.length>3073 || /%2f|%5c/i.test(pathname)) return fail(400);
  let path:string;
  try {path=pathname==='/'?'index.html':decodeURIComponent(pathname.slice(1));} catch {return fail(400);}
  const parts=path.split('/');
  if(parts.length>MAX_DEPTH+1 || !parts.every(validName) || Buffer.byteLength(path)>1024)return fail(400);
  const type=mime(path), file=files.get(path);
  if (!type||!file)return fail(404);
  return new Response(Uint8Array.from(file),{headers:{...headers,'content-type':type}});
}

/** Watch only directories inside the selected build, never recursive symlink
 * targets. Watching its parent by basename also catches replace-by-rename.
 * Notifications are invalidations, never approval of the replacement bytes. */
export function watchFrontend(dir:string,change:()=>void):()=>void {
  const root=rootPath(dir);
  let stopped=false, timer:ReturnType<typeof setTimeout>|undefined;
  const watchers=new Set<FSWatcher>();
  function close() {
    for (const watcher of watchers) watcher.close();
    watchers.clear();
  }
  function schedule() {
    if(stopped)return;
    clearTimeout(timer);
    timer=setTimeout(()=>{
      if(stopped)return;
      close();subscribe();change();
    },200);
    timer.unref();
  }
  function attach(folder:string,parent=false) {
    const watcher=watch(folder,{persistent:false},(_event,name)=>{
      if(!parent || !name || name.toLowerCase()===basename(root).toLowerCase())schedule();
    });
    watcher.on('error',()=>{watcher.close();watchers.delete(watcher);schedule();});
    watchers.add(watcher);
  }
  function subscribe() {
    let count=0;
    function visit(folder:string,depth:number) {
      if(depth>MAX_DEPTH||watchers.size>=MAX_DIRS+1)throw tooLarge();
      if(!lstatSync(folder).isDirectory())return;
      attach(folder);
      const handle=opendirSync(folder);
      try {
        for(let item=handle.readSync();item;item=handle.readSync()) {
          if(++count>MAX_FILES+MAX_DIRS*3)throw tooLarge();
          if(item.isDirectory()&&validName(item.name))visit(join(folder,item.name),depth+1);
        }
      } finally {handle.closeSync();}
    }
    try {
      attach(dirname(root),true);
      if(lstatSync(root).isDirectory())visit(realpathSync(root),0);
    } catch { /* Keep parent watches while a replacement is absent or incomplete. */ }
  }
  subscribe();
  return ()=>{stopped=true;clearTimeout(timer);close();};
}
