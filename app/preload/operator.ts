import { STINGER_CH } from '../shared/stingers';
import { DOCK_CH } from '../shared/docks';
import { aiPreloadApi } from '../ai/preloadApi';
import { contextBridge, ipcRenderer } from 'electron';
import type { IpcEvent } from '../../host/ipcBridge';
import { CH, type AppInfo, type AppStats, type NdiFrame, type NdiStatus, type OperatorApi, type RemoteInfo } from '../shared/ipc';
import type { AppExtras } from '../shared/extras';
import type { SpeechStatus, SpeechSuggestionMessage } from '../shared/speechTypes';
import type { SceneCollection } from '../shared/scenes';
import { SVC, type ServicesApi } from '../main/services/contract';

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const wrapped = (_e: unknown, value: T) => listener(value);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

contextBridge.exposeInMainWorld('churchSaved', ipcRenderer.sendSync('church:get'));
contextBridge.exposeInMainWorld('saveChurch', (c: unknown) => ipcRenderer.invoke('church:save', c));

const api: OperatorApi = {
  send: (message) => ipcRenderer.send(CH.command, message),
  startStream: () => ipcRenderer.send(CH.command, { type: 'stream:start', destinations: [] }),
  onEvent(listener) {
    const wrapped = (_e: unknown, event: IpcEvent) => listener(event);
    ipcRenderer.on(CH.event, wrapped);
    return () => ipcRenderer.removeListener(CH.event, wrapped);
  },
  onInfo(listener) {
    const wrapped = (_e: unknown, info: AppInfo) => listener(info);
    ipcRenderer.on(CH.info, wrapped);
    return () => ipcRenderer.removeListener(CH.info, wrapped);
  },
  getInfo: () => ipcRenderer.invoke(CH.getInfo),
  listAudioDevices: () => ipcRenderer.invoke(CH.listAudio),
  setAudioDevice: (name) => ipcRenderer.invoke(CH.setAudio, name),
  setVideoEncoder: (choice) => ipcRenderer.invoke(CH.setEncoder, choice),
  setProjectorDisplay: (id) => ipcRenderer.invoke(CH.setProjector, id),
  reopenProjector: () => ipcRenderer.invoke(CH.reopenProjector),
  setServerUrl: (url) => ipcRenderer.invoke(CH.setServerUrl, url),
  setStreamKey: (id, key) => ipcRenderer.invoke(CH.setStreamKey, id, key),
  forgetStreamKey: (id) => ipcRenderer.invoke(CH.forgetStreamKey, id),
  setDestination: (id, change) => ipcRenderer.invoke(CH.setDestination, id, change),
  setCameraDevice: (id) => ipcRenderer.invoke(CH.setCamera, id),
  saveNotices: (settings) => ipcRenderer.invoke(CH.saveNotices, settings),
  startNotices: () => ipcRenderer.invoke(CH.noticesStart),
  stopNotices: () => ipcRenderer.invoke(CH.noticesStop),
  openRecordingsFolder: () => ipcRenderer.invoke(CH.openRecordings),
  pcAudioArm: () => ipcRenderer.invoke(CH.pcAudioArm),
  pcAudioSet: (settings) => ipcRenderer.invoke(CH.pcAudioSet, settings),
  pcAudioData: (chunk) => ipcRenderer.send(CH.pcAudioData, chunk),
  openAppPage: (id) => ipcRenderer.invoke(CH.openAppPage, id),
  listMedia: () => ipcRenderer.invoke(CH.listMedia),
  getScenes: () => ipcRenderer.invoke(CH.getScenes),
  setScenes: (collection) => ipcRenderer.invoke(CH.setScenes, collection),
  onScenes: (listener) => subscribe<SceneCollection>(CH.scenes, listener),
  pickMedia: (kind, multiple) => ipcRenderer.invoke(CH.pickMedia, kind, multiple),
  listCaptureSources: () => ipcRenderer.invoke(CH.captureSources),
  armCapture: (sourceId) => ipcRenderer.invoke(CH.armCapture, sourceId),
  listNdiSources: () => ipcRenderer.invoke(CH.ndiSources),
  ndiWatch: (name) => ipcRenderer.invoke(CH.ndiWatch, name),
  ndiUnwatch: (name) => ipcRenderer.invoke(CH.ndiUnwatch, name),
  onNdiFrame: (listener) => subscribe<NdiFrame>(CH.ndiFrame, listener),
  onNdiStatus: (listener) => subscribe<NdiStatus>(CH.ndiStatus, listener),
  getNdiOutput: () => ipcRenderer.invoke(CH.getNdiOutput),
  setNdiOutput: (on) => ipcRenderer.invoke(CH.setNdiOutput, on === true),
  getExtras: () => ipcRenderer.invoke(CH.getExtras),
  setExtras: (update) => ipcRenderer.invoke(CH.setExtras, update),
  onExtras: (listener) => subscribe<AppExtras>(CH.extras, listener),
  onStats: (listener) => subscribe<AppStats>(CH.stats, listener),
  remoteControl: (control) => ipcRenderer.invoke(CH.remoteControl, control),
  onRemoteInfo: (listener) => subscribe<RemoteInfo>(CH.remoteInfo, listener),
  speechControl: (control) => ipcRenderer.invoke(CH.speechControl, control),
  lyricsSearch: (query) => ipcRenderer.invoke(CH.lyricsSearch, query),
  lyricsPage: (page) => ipcRenderer.invoke(CH.lyricsPage, page),
  lyricsBrowse: (query) => ipcRenderer.invoke(CH.lyricsBrowse, query),
  lyricsFind: (site, query) => ipcRenderer.invoke(CH.lyricsFind, site, query),
  lowerThirdsInfo: () => ipcRenderer.invoke(CH.lowerThirdsInfo),
  lowerThirdsPanel: () => ipcRenderer.invoke(CH.lowerThirdsPanel),
  onSpeechStatus: (listener) => subscribe<SpeechStatus>(CH.speechStatus, listener),
  onSpeechSuggestion: (listener) => subscribe<SpeechSuggestionMessage>(CH.speechSuggestion, listener),
};

// Services (profiles, plans, service log, backups, mixer status). Types live in app/main/services/contract.ts until moved to shared/ipc.ts.
const services: ServicesApi = {
  listProfiles: () => ipcRenderer.invoke(SVC.profilesList),
  loadProfile: (id) => ipcRenderer.invoke(SVC.profilesLoad, id),
  saveProfile: (name) => ipcRenderer.invoke(SVC.profilesSave, name),
  deleteProfile: (id) => ipcRenderer.invoke(SVC.profilesDelete, id),
  listPlans: () => ipcRenderer.invoke(SVC.plansList),
  loadPlan: (id) => ipcRenderer.invoke(SVC.plansLoad, id),
  savePlan: (input) => ipcRenderer.invoke(SVC.plansSave, input),
  deletePlan: (id) => ipcRenderer.invoke(SVC.plansDelete, id),
  listServiceLogs: () => ipcRenderer.invoke(SVC.logList),
  newService: (label) => ipcRenderer.invoke(SVC.logNewService, label),
  exportSongsUsed: (id) => ipcRenderer.invoke(SVC.logExportSongs, id),
  openLogFolder: () => ipcRenderer.invoke(SVC.logOpenFolder),
  listBackups: () => ipcRenderer.invoke(SVC.backupsList),
  backupNow: () => ipcRenderer.invoke(SVC.backupsRun),
  getMixerStatus: () => ipcRenderer.invoke(SVC.mixerStatus),
};

contextBridge.exposeInMainWorld('studioApi', { ...api, ...aiPreloadApi(ipcRenderer) });
contextBridge.exposeInMainWorld('servicesApi', services);
contextBridge.exposeInMainWorld('stingerApi', {
  list: () => ipcRenderer.invoke(STINGER_CH.list),
  import: () => ipcRenderer.invoke(STINGER_CH.import),
  update: (id: string, change: unknown) => ipcRenderer.invoke(STINGER_CH.update, id, change),
  remove: (id: string) => ipcRenderer.invoke(STINGER_CH.remove, id),
  cue: (cue: unknown) => void ipcRenderer.invoke(STINGER_CH.cue, cue),
});
// Memory and processor of this computer, for "Check this computer". Read only; nothing is sent anywhere.
contextBridge.exposeInMainWorld('machineInfo', () => ({ ramGB: process.getSystemMemoryInfo().total / 1048576, cores: navigator.hardwareConcurrency }));
contextBridge.exposeInMainWorld('fgckRefocus', () => ipcRenderer.send('fgck:refocus'));

contextBridge.exposeInMainWorld('teamApi', {
  control: (c: unknown) => ipcRenderer.invoke('team:control', c),
  onLookup: (answer: (q: unknown) => Promise<unknown>) =>
    ipcRenderer.on('team:lookup', (_e, id: number, q: unknown) => void answer(q).catch(() => null).then((a) => ipcRenderer.send('team:answer', id, a))),
});
contextBridge.exposeInMainWorld('dockApi', {
  load: (id: string) => ipcRenderer.invoke(DOCK_CH.load, id),
  save: (id: string, value: unknown) => ipcRenderer.invoke(DOCK_CH.save, id, value),
  send: (message: unknown) => ipcRenderer.send(DOCK_CH.send, message),
  tvState: () => ipcRenderer.invoke('dock:tvState'),
  tvUrl: () => ipcRenderer.invoke('dock:tvUrl'),
  onVideoEnded(listener: () => void) {
    const wrapped = () => listener();
    ipcRenderer.on(DOCK_CH.videoEnded, wrapped);
    return () => ipcRenderer.removeListener(DOCK_CH.videoEnded, wrapped);
  },
});
