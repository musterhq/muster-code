import {execFile as execFileCb,spawn,type ChildProcess} from 'node:child_process';
import {promisify} from 'node:util';
const execFile=promisify(execFileCb);
const APP=/^[a-zA-Z][\w]*(?:\.[a-zA-Z][\w]*)+$/;
const delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const surfaceIds=(raw:string)=>Array.from(raw.matchAll(/^Display ([1-9]\d*) \(Virtual display\): displayName="scrcpy"$/gm),m=>m[1]!);
type Display={logical:string;surface:string};
export class AndroidWorkspace {
 private child?:ChildProcess;
 private display?:Display;
 private timer?:ReturnType<typeof setTimeout>;
 private serial='';
 private app='';
 private generation=0;
 private readonly tools:{adb:string;scrcpy:string};
 constructor(tools:{adb:string;scrcpy:string}){this.tools=tools;}
 get active(){return !!this.child&&!!this.display;}
 private async adb(...args:string[]){
   return (await execFile(this.tools.adb,['-s',this.serial,...args],{timeout:5000,maxBuffer:8*1024*1024})).stdout;
 }
 private surfaces(){return this.adb('shell','dumpsys','SurfaceFlinger','--display-id').then(surfaceIds);}
 async start(serial:string,app:string){
   if(!/^[\w][\w.:-]{0,160}$/.test(serial)||!APP.test(app)||this.child)throw Error('Invalid Android workspace target.');
   this.serial=serial;this.app=app;
   const gen=++this.generation;
   const [before,tasks]=await Promise.all([this.surfaces(),this.adb('shell','dumpsys','activity','activities')]);
   if(tasks.includes(app+'/')||tasks.includes(':'+app+' '))throw Error('Close this app on the phone before starting its workspace.');
   if(gen!==this.generation)throw Error('Workspace cancelled.');
   const child=this.child=spawn(this.tools.scrcpy,['-s',serial,'--new-display=900x1600/320','--no-audio','--no-clipboard-autosync','--no-vd-system-decorations','--start-app='+app,'--window-title=Muster · Android workspace'],{stdio:['ignore','pipe','pipe']});
   let log='';
   const read=(buf:Buffer)=>{log=(log+buf.toString()).slice(-8192);};
   child.stdout?.on('data',read);child.stderr?.on('data',read);
   const ended=()=>{if(this.child===child)this.stop();};
   child.once('error',ended);child.once('exit',ended);
   try{
     const until=Date.now()+15000;
     while(this.child===child&&Date.now()<until){
       await delay(180);
       const logical=/New display: [^\n]*\(id=([1-9]\d*)\)/.exec(log)?.[1];
       if(!logical)continue;
       const added=(await this.surfaces()).filter(id=>!before.includes(id));
       if(added.length>1)throw Error('Ambiguous Android displays.');
       if(!added[0]||this.child!==child)continue;
       const display={logical,surface:added[0]};
       if(!await this.focused(display)||this.child!==child)continue;
       this.display=display;
       this.timer=setTimeout(()=>this.stop(),900000);
       return;
     }
     throw Error('Could not open this app on a separate display. Check scrcpy and phone access.');
   }catch(error){if(this.child===child)this.stop();throw error;}
 }
 stop(){
   this.generation++;
   clearTimeout(this.timer);
   const child=this.child;
   this.child=undefined;this.display=undefined;
   if(child?.pid&&child.exitCode===null&&!child.signalCode)child.kill();
 }
 private async focused(display:Display){
   const windows=await this.adb('shell','dumpsys','window','displays');
   const section=windows.split(/(?=^  Display: mDisplayId=)/m).find(s=>s.startsWith('  Display: mDisplayId='+display.logical+' '));
   return !!section?.split('\n').find(line=>line.trimStart().startsWith('mCurrentFocus=Window{')&&line.includes(' '+this.app+'/'));
 }
 private async checked(){
   const d=this.display;
   if(!d||!await this.focused(d)||!(await this.surfaces()).includes(d.surface)||this.display!==d)
     throw Error('Selected app unavailable. Return to the workspace or start a new session.');
   return d;
 }
 async screenshot(){
   const d=await this.checked();
   if(d!==this.display)throw Error('Workspace closed.');
   const {stdout:png}=await execFile(this.tools.adb,['-s',this.serial,'exec-out','screencap','-p','-d',d.surface],{encoding:'buffer',timeout:5000,maxBuffer:16*1024*1024});
   if(d!==await this.checked()||png.length<24||png.readUInt32BE(0)!==0x89504e47)throw Error('Invalid workspace image.');
   return {png,width:png.readUInt32BE(16),height:png.readUInt32BE(20)};
 }
 private async input(...args:string[]){
   const d=await this.checked();
   if(d!==this.display)throw Error('Workspace closed.');
   await this.adb('shell','input','-d',d.logical,...args);
 }
 async tap(x:number,y:number){
   if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||x>=900||y<0||y>=1600)throw Error('Tap outside workspace.');
   await this.input('tap',String(x),String(y));
 }
 async type(text:string){
   if(!/^[a-zA-Z0-9 ._@,+-]{1,500}$/.test(text))throw Error('Use simple text in the Android workspace.');
   await this.input('text',text.replaceAll(' ','%s'));
 }
 async back(){await this.input('keyevent','4');}
}
