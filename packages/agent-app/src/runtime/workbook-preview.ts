import {constants,promises as fs} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveInside} from './paths.ts';
import {unpackedPath} from './unpacked-path.ts';
import type {WorkbookPreview} from '../shared/protocol.ts';

/** Preflight central-directory sizes before allowing the XLSX parser to inflate. */
export function checkWorkbookZip(data:Buffer):void {
  let end=-1;
  for(let i=data.length-22;i>=Math.max(0,data.length-65557);i--) if(data.readUInt32LE(i)===0x06054b50){end=i;break;}
  if(end<0)throw new Error('Invalid XLSX archive.');
  const count=data.readUInt16LE(end+10), start=data.readUInt32LE(end+16);
  if(count>5000 || data.readUInt16LE(end+4)!==0 || data.readUInt16LE(end+6)!==0)throw new Error('Workbook archive exceeds preview limits.');
  let pos=start,total=0;
  for(let i=0;i<count;i++) {
    if(pos+46>end || data.readUInt32LE(pos)!==0x02014b50)throw new Error('Invalid XLSX directory.');
    const flags=data.readUInt16LE(pos+8), inflated=data.readUInt32LE(pos+24);
    const compressed=data.readUInt32LE(pos+20), method=data.readUInt16LE(pos+10),local=data.readUInt32LE(pos+42);
    total+=inflated;
    if(flags&1 || inflated===0xffffffff || total>32*1024*1024)throw new Error('Encrypted or oversized workbook cannot be previewed.');
    if(local+30>start || data.readUInt32LE(local)!==0x04034b50)throw new Error('Invalid XLSX entry.');
    const offset=local+30+data.readUInt16LE(local+26)+data.readUInt16LE(local+28);
    if(offset+compressed>start || ![0,8].includes(method))throw new Error('Invalid XLSX compression.');
    const packed=data.subarray(offset,offset+compressed);
    const actual=method===0?packed:inflateRawSync(packed,{maxOutputLength:Math.max(1,inflated)});
    if(actual.length!==inflated)throw new Error('Workbook entry size does not match directory.');
    pos+=46+data.readUInt16LE(pos+28)+data.readUInt16LE(pos+30)+data.readUInt16LE(pos+32);
  }
  if(pos!==start+data.readUInt32LE(end+12))throw new Error('Invalid XLSX directory size.');
}
export async function readWorkbook(root:string,rel:string):Promise<WorkbookPreview> {
  const handle=await fs.open(await resolveInside(root,rel),constants.O_RDONLY|constants.O_NOFOLLOW);
  let bytes:Buffer;
  try {
    const stat=await handle.stat();
    if(!stat.isFile() || stat.size>8*1024*1024)throw new Error('Workbook preview supports files up to 8 MiB.');
    bytes=Buffer.alloc(stat.size);let offset=0;
    while(offset<bytes.length){const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset);if(!bytesRead)throw new Error('Workbook changed during read.');offset+=bytesRead;}
  } finally {await handle.close();}
  return readWorkbookBytes(bytes);
}

/** Memory and time one workbook may take. A few kilobytes of xlsx can describe billions of cells (a merged range, a column range, a named range). */
export const WORKBOOK_LIMITS={heapMb:384,timeoutMs:20_000,running:2,waiting:20};
const TOO_MUCH='This workbook is too large or too unusual to preview. Download it to open it.';
let running=0;
const waiting:(()=>void)[]=[];

/** The bundled reader: beside the app's runtime, or in the server's `runtime` folder. Its source in development and tests. */
function readerScript():string {
  if(typeof __dirname!=='string')return fileURLToPath(new URL('./workbook-reader-cli.ts',import.meta.url));
  const beside=unpackedPath(join(__dirname,'workbook-reader.cjs'));
  return existsSync(beside) ? beside : join(__dirname,'runtime','workbook-reader.cjs');
}
function parseApart(bytes:Buffer):Promise<Omit<WorkbookPreview,'revision'>> {
  return new Promise((resolve,reject)=>{
    // Electron runs as plain Node here. The reader needs nothing from this process, so it is given none of its environment.
    const child=spawn(process.execPath,[`--max-old-space-size=${WORKBOOK_LIMITS.heapMb}`,'--disable-warning=ExperimentalWarning',readerScript()],{stdio:['pipe','pipe','ignore'],windowsHide:true,
      env:{ELECTRON_RUN_AS_NODE:'1',...(process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})}});
    const out:Buffer[]=[];let size=0;
    const timer=setTimeout(()=>child.kill('SIGKILL'),WORKBOOK_LIMITS.timeoutMs);
    child.stdout.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>64*1024*1024)child.kill('SIGKILL');else out.push(chunk);});
    child.stdin.on('error',()=>undefined); // The reader may stop before it has read everything; 'close' reports it.
    child.on('error',error=>{clearTimeout(timer);reject(error);});
    child.on('close',code=>{
      clearTimeout(timer);
      if(code!==0){reject(new Error(TOO_MUCH));return;}
      try {
        const answer=JSON.parse(Buffer.concat(out).toString('utf8')) as {workbook?:Omit<WorkbookPreview,'revision'>;error?:string};
        if(answer.workbook)resolve(answer.workbook);else reject(new Error(answer.error || TOO_MUCH));
      } catch {reject(new Error(TOO_MUCH));}
    });
    child.stdin.end(bytes);
  });
}

/** Parses a workbook in its own short-lived process, a few at a time: a hostile or broken file ends that process and nothing else. */
export async function readWorkbookBytes(bytes:Buffer):Promise<WorkbookPreview> {
  if(bytes.length>8*1024*1024)throw new Error('Workbook preview supports files up to 8 MiB.');
  checkWorkbookZip(bytes);
  if(running>=WORKBOOK_LIMITS.running) {
    if(waiting.length>=WORKBOOK_LIMITS.waiting)throw new Error('Too many workbooks are being opened. Try again in a moment.');
    await new Promise<void>(next=>waiting.push(next)); // The one that finished hands over its place.
  } else running++;
  try {return {revision:createHash('sha256').update(bytes).digest('hex'),...await parseApart(bytes)};}
  finally {const next=waiting.shift();if(next)next();else running--;}
}
