import { device } from '../../shared/device-noun.ts';
import {randomUUID} from 'node:crypto';
import {lstatSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {hostname} from 'node:os';
import type {BrowserWindow} from 'electron';
import {ComputerTools, helperProcess, type HelperCall} from '../agent-tools/computer-mcp.ts';
import {unpackedPath} from '../../runtime/unpacked-path.ts';
import {redactSecrets} from '../../runtime/secret-redaction.ts';

type Grant = {site_id:string; user:string; allowed:boolean};
type App = {id:string; name:string};
type Target = App & {bundleId:string; pid:number};
type Preview = {token:string; number:number; controls:Map<number,{action:string; line:string}>};
type Result = {apps:App[]} | (App & {state:string; text:string}) | {done:true} | {stopped:true};
type Session = {
  scope:string; owner:string; helper:ReturnType<typeof helperProcess>; apps:Target[];
  selected?:Target; preview?:Preview; timer?:ReturnType<typeof setTimeout>;
};
const supported = new Set([
  'com.apple.TextEdit','com.apple.Notes','com.apple.Preview','com.apple.iWork.Pages','com.apple.iWork.Numbers',
  'com.apple.iWork.Keynote','com.apple.mail','com.apple.iCal','com.apple.reminders','com.apple.AddressBook',
  'com.microsoft.Word','com.microsoft.Excel','com.microsoft.Powerpoint','com.microsoft.Outlook',
]);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const unsafe = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;
const secure = /password|passcode|secret|securetext|verification code|one.time code|private key|security code|\bpin\b/i;
const stale = () => Error('The app or its controls changed. Choose the app and read it again.');
const denied = () => Error('Computer access is unavailable for this work conversation.');
const ownerOf = (grant:Grant) => JSON.stringify([grant.site_id,grant.user]);

function target(raw:unknown):Target | undefined {
  const row=raw as Record<string,unknown> | undefined;
  if (!row || row.owner !== true || row.hidden === true || typeof row.id!=='string' || !uuid.test(row.id) ||
      typeof row.pid!=='number' || !Number.isSafeInteger(row.pid) || row.pid<=1 ||
      typeof row.bundleId!=='string' || !supported.has(row.bundleId) || typeof row.name!=='string' ||
      !row.name.trim() || row.name.length>80 || unsafe.test(row.name)) return;
  return {id:row.id,pid:row.pid,bundleId:row.bundleId,name:row.name};
}

/** A single local lease. No model tool registration, process paths or screenshots
 * cross this boundary. App identity is matched locally against a single proposal. */
export class WorkComputer {
  private session?:Session;
  private epoch=0;
  private busy=false;
  constructor(private readonly authorize:(workspace:string)=>Promise<Grant>,
    private readonly helperPath:string,private readonly win:BrowserWindow) {}

  protected launch():ReturnType<typeof helperProcess> {
    if(process.platform!=='darwin')throw Error('Computer use is available on macOS only.');
    const expected=unpackedPath(join(__dirname,'muster-computer'));
    const file=lstatSync(expected,{throwIfNoEntry:false});
    if(this.helperPath!==expected || !file?.isFile() || file.isSymbolicLink() || !(file.mode & 0o111))
      throw Error('The computer-use helper is missing. Install the complete desktop app.');
    return helperProcess(expected,{MUSTER_WORK_COMPUTER:'1',MUSTER_COMPUTER_CURSOR:'0'});
  }

  protected async confirm(message:string,detail:string):Promise<boolean> {
    const {dialog}=createRequire(__filename)('electron') as typeof import('electron');
    const choice=await dialog.showMessageBox(this.win,{type:'question',title:'Computer use',message,detail,
      buttons:['Cancel','Allow once'],defaultId:0,cancelId:0,noLink:true});
    return choice.response===1;
  }

  clear() {
    this.epoch++;
    const old=this.session;
    this.session=undefined;
    clearTimeout(old?.timer);
    old?.helper.close();
  }

  private touch(session:Session) {
    clearTimeout(session.timer);
    session.timer=setTimeout(()=>{if(this.session===session)this.clear();},120000);
    session.timer.unref();
  }

  private foreground() {
    return !this.win.isDestroyed() && this.win.isVisible() && this.win.isFocused() && !this.win.isMinimized();
  }

  async run(args:Record<string,string>):Promise<Result> {
    const {action,workspace,conversation,id}=args;
    if(action==='stop'){this.clear();return {stopped:true};}
    if(this.busy)throw Error('Finish the current computer request first.');
    const fields=['workspace','conversation','action'];
    const input=action==='click'||action==='set_value';
    if(action==='list')fields.push('purpose');
    if(action==='read'||input)fields.push('id');
    if(input)fields.push('state','element');
    if(action==='set_value')fields.push('value');
    if(!['list','read','click','set_value'].includes(action)||!workspace||workspace.length>160||unsafe.test(workspace)||
        !uuid.test(conversation)||Object.keys(args).some(key=>!fields.includes(key)||typeof args[key]!=='string'))
      throw Error('Choose an available computer action.');
    this.busy=true;
    if(action==='list')this.clear();
    const epoch=this.epoch,scope=JSON.stringify([workspace,conversation]);
    const grant=async(expected?:string)=>{
      const current=await this.authorize(workspace).catch(()=>null);
      if(epoch!==this.epoch || !this.foreground() || !current?.allowed || !current.user || !current.site_id ||
         (expected!==undefined && expected!==ownerOf(current))){
        if(epoch===this.epoch)this.clear();
        throw denied();
      }
      return ownerOf(current);
    };
    const consent=async(message:string,detail:string,owner:string)=>{
      const ok=await this.confirm(message,detail).catch(()=>false);
      await grant(owner);
      if(!ok)throw Error('Computer request cancelled.');
    };
    try{
      if(action==='list'){
        const owner=await grant();
        if(!args.purpose?.trim()||args.purpose.length>600||unsafe.test(args.purpose.replace(/[\n\r\t]/g,' ')))
          throw Error('Enter a task of up to 600 characters to start computer use.');
        const helper=this.launch();
        const session: Session={scope,owner,helper,apps:[]};
        this.session=session;
        this.touch(session);
        const result=await helper('work_list',{}).catch(()=>null);
        await grant(owner);
        if(!Array.isArray(result?.apps)){this.clear();throw Error('Couldn’t list work apps. Check the installation and try again.');}
        session.apps=result.apps.map(target).filter((app):app is Target=>!!app).slice(0,60);
        if(!session.apps.length){this.clear();return {apps:[]};}

        try {
          await consent('Start computer use on '+hostname()+'?',
            'Muster will match the requested app on ' + device().lower + '. Supported apps currently open: '+session.apps.map(a=>a.name).join(', ')+
            '. Muster will read its front window once, as text only. Review the text before sharing it. Every input needs your approval.'+
            '\n\nYour task\n'+args.purpose,owner);
        } catch(error) {if(this.session===session)this.clear();throw error;}
        return {apps:session.apps.map(({id,name})=>({id,name}))};
      }
      const session=this.session;
      if(!session || session.scope!==scope){this.clear();throw stale();}
      await grant(session.owner);
      const app=session.apps.find(item=>item.id===id);
      if(!app || (session.selected && (!input || session.selected.id!==id)))throw stale();
      const preview=session.preview;
      const element=Number(args.element);
      if(input){
        const control=preview?.controls.get(element);
        if(!preview||preview.token!==args.state||!control||control.action!==action||!/^\d{1,6}$/.test(args.element))throw stale();
        if(action==='set_value'&&(!args.value?.trim()||args.value.length>500||unsafe.test(args.value)||redactSecrets(args.value)!==args.value))
          throw Error('Enter up to 500 characters of plain text without credentials.');
        session.preview=undefined;
        await consent(action==='click'?'Click this control in '+app.name+'?':'Replace this field in '+app.name+'?',
          control.line+(action==='set_value'?'\n\nNew value\n'+args.value:'')+'\n\nOnly this action will run.',session.owner);
      }else{
        session.preview=undefined;
        session.selected=app;
      }

      // ComputerTools normally refreshes after an input. The work adapter
      // permits exactly one native operation, so another read needs consent.
      let sent=false,done=false,number=0;
      const controls:Preview['controls']=new Map();
      const adapter:HelperCall=async command=>{
        if(sent||this.session!==session||!this.foreground())throw stale();
        sent=true;
        if(input){
          if(command!==(action==='click'?'perform_action':'set_value'))throw stale();
          const reply=await session.helper(action==='click'?'work_press':'work_set',
            {id,state:preview!.number,element,...(action==='set_value'?{value:args.value}:{})});
          if(reply.done!==true)throw stale();
          done=true;
          return {via:'accessibility'};
        }
        if(command!=='state')throw stale();
        const reply=await session.helper('work_state',{id});
        const actual=target(reply.app);
        if(!actual||actual.id!==id||actual.pid!==app.pid||actual.name!==app.name||actual.bundleId!==app.bundleId||
           !Number.isSafeInteger(reply.state)||!Array.isArray(reply.lines)||!Array.isArray(reply.controls))throw stale();
        number=Number(reply.state);
        const lines:string[]=[];
        let remaining=2850;
        for(const raw of reply.lines){
          if(typeof raw!=='string'||unsafe.test(raw)||secure.test(raw))continue;
          const match=/^\s*\[(\d{1,6})\] (\w+)/.exec(raw);
          if(!match)continue;
          const line=redactSecrets(raw).slice(0,520);
          if(line.length+1>remaining)break;
          remaining-=line.length+1;
          lines.push(line);
          const role=match[2],index=Number(match[1]);
          if(!reply.controls.some(control=>control?.element===index&&control.role===role)||line!==raw)continue;
          if(['Button','CheckBox','RadioButton'].includes(role))controls.set(index,{action:'click',line});
          if(['TextField','TextArea'].includes(role))controls.set(index,{action:'set_value',line});
        }
        return {app:{name:app.name},windows:[{}],state:number,lines};
      };
      const tools=new ComputerTools(adapter,{lockWaitMs:0});
      const result=await tools.call(input?(action==='click'?'perform_action':'set_value'):'get_app_state',
        {app:id,full:true,element,value:args.value});
      await grant(session.owner);
      if(result.isError||!sent||(input?!done:!number)){
        this.clear();
        throw Error(input?'Couldn’t confirm the action. Check the app before trying again.':
          'Couldn’t read the app. Open a visible document and check Accessibility permission for Muster.');
      }
      this.touch(session);
      if(input)return {done:true};
      const text=result.content.flatMap(item=>item.type==='text'?[item.text]:[]).join('\n').slice(0,3000);
      const token=randomUUID();
      session.preview={token,number,controls};
      return {id,name:app.name,state:token,text};
    }finally{this.busy=false;}
  }
}
