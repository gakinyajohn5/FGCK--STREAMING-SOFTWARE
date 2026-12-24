import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('h', {
  list: () => ipcRenderer.invoke('h:list'),
  arm: (id: string) => ipcRenderer.invoke('h:arm', id),
  result: (r: unknown) => ipcRenderer.send('h:result', r),
});
