import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('entry', {
  onBrowser: (listener: (data: unknown) => void) => {
    const forward = (_event: unknown, data: unknown) => listener(data);
    ipcRenderer.on('muster:browser-state', forward);
    return () => {
      ipcRenderer.removeListener('muster:browser-state', forward);
    };
  },
  run: (op: string, args?: Record<string, string>) => ipcRenderer.invoke('muster:entry', op, args),
});
