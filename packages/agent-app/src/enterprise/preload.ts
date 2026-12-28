import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('entry', {
  onSearch: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('muster:work-search', handler);
    return () => { ipcRenderer.removeListener('muster:work-search', handler); };
  },
  onNewChat: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('muster:work-new-chat', handler);
    return () => { ipcRenderer.removeListener('muster:work-new-chat', handler); };
  },
  onBrowser: (listener: (data: unknown) => void) => {
    const forward = (_event: unknown, data: unknown) => listener(data);
    ipcRenderer.on('muster:browser-state', forward);
    return () => {
      ipcRenderer.removeListener('muster:browser-state', forward);
    };
  },
  run: (op: string, args?: Record<string, string>) => ipcRenderer.invoke('muster:entry', op, args),
});
