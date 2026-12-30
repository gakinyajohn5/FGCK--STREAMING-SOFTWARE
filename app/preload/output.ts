import { STINGER_CH } from '../shared/stingers';
import { DOCK_CH } from '../shared/docks';
import { contextBridge, ipcRenderer } from 'electron';
import type { IpcEvent } from '../../host/ipcBridge';
import { CH, type NdiFrame, type NdiStatus, type OutputApi } from '../shared/ipc';
import type { AppExtras } from '../shared/extras';
import type { SceneCollection } from '../shared/scenes';

contextBridge.exposeInMainWorld('churchSaved', ipcRenderer.sendSync('church:get'));

const api: OutputApi = {
  ready: () => ipcRenderer.send(CH.command, { type: 'output:ready' }),
  onEvent(listener) {
    const wrapped = (_e: unknown, event: IpcEvent) => listener(event);
    ipcRenderer.on(CH.event, wrapped);
    return () => ipcRenderer.removeListener(CH.event, wrapped);
  },
  getCameraDevice: () => ipcRenderer.invoke(CH.getCameraDevice),
  onCameraDevice(listener) {
    const wrapped = (_e: unknown, id: string | null) => listener(id);
    ipcRenderer.on(CH.cameraDevice, wrapped);
    return () => ipcRenderer.removeListener(CH.cameraDevice, wrapped);
  },
  getScenes: () => ipcRenderer.invoke(CH.getScenes),
  onScenes(listener) {
    const wrapped = (_e: unknown, collection: SceneCollection) => listener(collection);
    ipcRenderer.on(CH.scenes, wrapped);
    return () => ipcRenderer.removeListener(CH.scenes, wrapped);
  },
  armCapture: (sourceId) => ipcRenderer.invoke(CH.armCapture, sourceId),
  ndiWatch: (name) => ipcRenderer.invoke(CH.ndiWatch, name),
  ndiUnwatch: (name) => ipcRenderer.invoke(CH.ndiUnwatch, name),
  onNdiFrame(listener) {
    const wrapped = (_e: unknown, frame: NdiFrame) => listener(frame);
    ipcRenderer.on(CH.ndiFrame, wrapped);
    return () => ipcRenderer.removeListener(CH.ndiFrame, wrapped);
  },
  onNdiStatus(listener) {
    const wrapped = (_e: unknown, status: NdiStatus) => listener(status);
    ipcRenderer.on(CH.ndiStatus, wrapped);
    return () => ipcRenderer.removeListener(CH.ndiStatus, wrapped);
  },
  getExtras: () => ipcRenderer.invoke(CH.getExtras),
  onExtras(listener) {
    const wrapped = (_e: unknown, extras: AppExtras) => listener(extras);
    ipcRenderer.on(CH.extras, wrapped);
    return () => ipcRenderer.removeListener(CH.extras, wrapped);
  },
};

contextBridge.exposeInMainWorld('outputApi', api);

// Add-on docks: messages for the output page, and "a video finished" back to the operator.
contextBridge.exposeInMainWorld('dockOutput', {
  onMessage(listener: (message: unknown) => void) {
    ipcRenderer.on(DOCK_CH.message, (_e, message) => listener(message));
  },
});
contextBridge.exposeInMainWorld('stingerOutput', {
  onCue(listener: (cue: unknown) => void) {
    ipcRenderer.on(STINGER_CH.cue, (_e, cue) => listener(cue));
  },
});
window.addEventListener('ended', (e) => {
  if (e.target instanceof HTMLMediaElement) ipcRenderer.send(DOCK_CH.videoEnded);
}, true);
