/**
 * #1264: children get only stdin, stdout and stderr. On Linux, node-pty forks and execs without closing anything, and
 * libuv closes only its own close-on-exec descriptors, so a shell or command would inherit Muster's other ones
 * (Chromium's sockets, the debugging port, profile and cache files). They start through `muster-exec`
 * (src/native/exec-clean.c), which closes every descriptor above stderr and then execs the program with the same pid.
 * macOS (node-pty uses POSIX_SPAWN_CLOEXEC_DEFAULT) and Windows are unchanged.
 */
import {accessSync,constants,statSync} from 'node:fs';
import {delimiter,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {unpackedPath} from './unpacked-path.ts';

let found:string|undefined;
/** The shipped helper (next to muster-write), or undefined where it is not used or not built. */
export function cleanExecHelper():string|undefined {
  if(process.platform!=='linux')return undefined;
  if(found)return found;
  const file=typeof __dirname==='string'?unpackedPath(join(__dirname,'../runtime','muster-exec')):join(dirname(fileURLToPath(import.meta.url)),'../../dist/runtime','muster-exec');
  return executable(file)?(found=file):undefined;
}
function executable(file:string):boolean {
  try{return statSync(file).isFile()&&(accessSync(file,constants.X_OK),true);}catch{return false;}
}
/** Resolved the way execvp does, so a missing program still fails as the direct spawn did (ENOENT), not inside the helper. */
function resolvable(command:string,env:NodeJS.ProcessEnv|undefined,cwd:string|undefined):boolean {
  if(!command||command.includes('\0'))return false;
  if(command.includes('/'))return executable(resolve(cwd??process.cwd(),command));
  return (env?.PATH??process.env.PATH??'').split(delimiter).some(dir=>dir!==''&&executable(join(resolve(cwd??process.cwd(),dir),command)));
}
/** The command and arguments to spawn so the program starts with only stdio open. Unchanged without the helper. */
export function withCleanFds(command:string,args:readonly string[],options:{env?:NodeJS.ProcessEnv;cwd?:string|URL}={}):{command:string;args:string[]} {
  const helper=cleanExecHelper(),cwd=options.cwd instanceof URL?fileURLToPath(options.cwd):options.cwd;
  return helper&&resolvable(command,options.env,cwd)?{command:helper,args:[command,...args]}:{command,args:[...args]};
}
/** Only stdin, stdout and stderr: an extra pipe or an IPC channel would be closed by the helper. */
export function stdioOnly(stdio:unknown):boolean {
  return stdio===undefined||typeof stdio==='string'?stdio!=='ipc':Array.isArray(stdio)&&stdio.length<=3&&!stdio.includes('ipc');
}
