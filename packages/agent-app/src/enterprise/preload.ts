import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('entry', {
  run: (op: string, args?: Record<string, string>) => ipcRenderer.invoke('muster:entry', op, args),
});
