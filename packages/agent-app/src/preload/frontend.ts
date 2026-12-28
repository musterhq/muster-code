import {contextBridge,ipcRenderer} from 'electron';
const call=(command:string,id?:string)=>ipcRenderer.invoke('muster:frontend',command,id);
contextBridge.exposeInMainWorld('musterFrontend',Object.freeze({
  snapshot:()=>call('snapshot'),openChat:(id:string)=>call('chat',id),
  newChat:()=>call('new'),restore:()=>call('restore'),refresh:()=>call('refresh'),
}));
