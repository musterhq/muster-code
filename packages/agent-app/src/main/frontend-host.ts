import {BrowserWindow,WebContentsView,clipboard,dialog,session} from 'electron';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readFrontendSnapshot,frontendResponse,watchFrontend} from './frontend-snapshot.ts';
import {FrontendAccess,type FrontendHost} from './frontend-access.ts';

export const frontendScheme='muster-view';
const controllers=new WeakMap<BrowserWindow,ReturnType<typeof create>>();
type Assets=Awaited<ReturnType<typeof readFrontendSnapshot>>;
export function openCustomFrontend(restore=false){
  const win=BrowserWindow.getFocusedWindow();
  if(!win)return;
  const controller=controllers.get(win);
  if(restore)controller?.restore();else void controller?.choose();
}
export function wireFrontend(win:BrowserWindow,host:FrontendHost){
  const control=create(win,host);
  controllers.set(win,control);
  return control;
}
function create(win:BrowserWindow,host:FrontendHost){
  let generation=0,dispose:(()=>void)|undefined,choosing=false;
  function restore(){
    generation++;
    dispose?.();dispose=undefined;
    if(!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.focus();
  }
  const warning=(message:string)=>{if(!win.isDestroyed())void dialog.showMessageBox(win,{type:'warning',message});};
  const keyboard=(event:Electron.Event,key:Electron.Input)=>{
    if(!key.shift||!(key.control||key.meta)||key.type!=='keyDown'||key.isAutoRepeat)return;
    if(key.key==='Escape'){event.preventDefault();restore();}
    else if(key.key.toLowerCase()==='u'){event.preventDefault();void choose();}
  };
  async function choose(){
    if(choosing||win.isDestroyed())return;
    choosing=true;
    const start=generation;
    try{
      const selection=await dialog.showOpenDialog(win,{title:'Use Custom Frontend',buttonLabel:'Review frontend',properties:['openDirectory','dontAddToRecent']});
      const dir=selection.filePaths[0];
      if(selection.canceled||!dir||start!==generation)return;
      const snapshot=await readFrontendSnapshot(dir);
      const grant=await host.authorization();
      if(start!==generation)return;
      const work=host.mode==='enterprise', approved=!work||grant.digest===snapshot.digest;
      const detail=approved
        ? 'This folder can display chat titles, recent work and agent names. It cannot send messages or run commands. '+(work?'Only the exact version approved in Frappe is allowed.':'Edits to this folder will update the view until you close it. Only choose code you trust.')
        : 'Ask your System Manager to approve this version in Muster Settings → Branding & labels. Your current view will stay open.';
      const choice=await dialog.showMessageBox(win,{type:'question',title:'Custom frontend',
        message:approved?'Use '+(work&&grant.name?grant.name:'this frontend')+' in this window?':'Approval required for this version',
        detail:detail+'\n\n'+dir+'\n\nSHA-256\n'+snapshot.digest+'\n\nRestore the standard app from View or press Ctrl/⌘ + Shift + Escape.',
        buttons:approved?['Cancel','Copy fingerprint','Trust and use']:['Cancel','Copy fingerprint'],defaultId:0,cancelId:0,noLink:true});
      if(choice.response===1){clipboard.writeText(snapshot.digest);return;}
      if(choice.response!==2||!approved||start!==generation)return;
      if((await host.authorization()).identity!==grant.identity)return;
      restore();
      await mount(dir,snapshot,generation);
    }catch{if(generation===start)warning('Couldn’t open this frontend. Choose a local build folder with index.html and sign in before using an organisation frontend.');}
    finally{choosing=false;}
  }
  async function mount(dir:string,assets:Assets,token:number){
    const access=await FrontendAccess.start(host,assets.digest);
    if(generation!==token)return;
    const partition=session.fromPartition('muster-view-'+randomUUID(),{cache:false});
    const origin=frontendScheme+'://local/';
    const view=new WebContentsView({webPreferences:{session:partition,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false,
      devTools:false,preload:join(__dirname,'../preload/frontend.cjs')}});
    const wc=view.webContents;
    const active=()=>token===generation&&!win.isDestroyed()&&!wc.isDestroyed();
    const resize=()=>{if(active()){const [width,height]=win.getContentSize();view.setBounds({x:0,y:0,width,height});}};
    let watching=()=>{},pending=false,serial=0,read:ReturnType<typeof access.snapshot>|undefined;
    const fail=()=>{if(active()){restore();warning('Muster restored its standard view. Check the frontend files and the approved version.');}};
    const verify=async()=>{if(pending||!active())return;pending=true;try{await access.check();}catch{fail();}finally{pending=false;}};
    const guard=host.mode==='enterprise'?setInterval(()=>void verify(),10000):undefined;
    const disposeView=()=>{
      clearInterval(guard);watching();access.close();win.off('resize',resize);win.off('focus',verify);
      if(!win.isDestroyed())win.contentView.removeChildView(view);
      if(!wc.isDestroyed())wc.close();
      partition.protocol.unhandle(frontendScheme);
      void partition.clearStorageData().catch(()=>{});
    };
    dispose=disposeView;
    partition.setPermissionCheckHandler(()=>false);
    partition.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
    partition.on('will-download',event=>event.preventDefault());
    partition.webRequest.onBeforeRequest((req,done)=>done({cancel:!active()||req.method!=='GET'||!req.url.startsWith(origin)}));
    partition.protocol.handle(frontendScheme,request=>{
      const url=new URL(request.url);
      if(!active()||url.host!=='local'||url.username||url.password||request.method!=='GET')return new Response(null,{status:403});
      return frontendResponse(assets.files,url.pathname);
    });
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    wc.on('will-navigate',event=>event.preventDefault());
    wc.on('will-frame-navigate',event=>event.preventDefault());
    wc.on('will-attach-webview',event=>event.preventDefault());
    wc.on('before-input-event',keyboard);
    wc.on('render-process-gone',fail);
    wc.on('unresponsive',fail);
    wc.on('destroyed',()=>{if(generation===token)restore();});
    wc.ipc.handle('muster:frontend',async(event,command:unknown,id:unknown)=>{
      if(!active()||event.senderFrame!==wc.mainFrame||event.senderFrame.url.split('#')[0]!==origin+'index.html')throw Error('Unavailable');
      try{
        if(command==='restore'){restore();return;}
        if(command==='refresh'){await access.check();if(active())wc.reload();return;}
        if(command==='snapshot'){
          if(!read)read=access.snapshot().finally(()=>{read=undefined;});
          const data=await read;
          if(!active())throw Error();
          return data;
        }
        if(command==='chat' && typeof id==='string' && await access.visible(id) && active()){
          restore();await host.openChat(id);return;
        }
        if(command==='new'){await access.check();if(active()){restore();await host.newChat();return;}}
        throw Error();
      }catch{fail();throw Error('Frontend access unavailable');}
    });
    win.on('resize',resize);win.on('focus',verify);
    try{
      const refresh=async()=>{
        const seq=++serial;
        try{
          const next=await readFrontendSnapshot(dir);
          if(!active()||seq!==serial||next.digest===assets.digest)return;
          if(host.mode==='enterprise'){fail();return;}
          restore();await mount(dir,next,generation);
        }catch{if(seq===serial)fail();}
      };
      watching=watchFrontend(dir,()=>void refresh());
      win.contentView.addChildView(view);
      resize();view.setVisible(false);
      await wc.loadURL(origin+'index.html');
      if(active()){await access.check();view.setVisible(true);wc.focus();}
    }catch{fail();}
  }
  win.webContents.on('before-input-event',keyboard);
  win.webContents.on('did-start-navigation',restore);
  win.once('closed',restore);
  return {choose,restore};
}
