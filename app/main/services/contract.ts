/**
 * Types and channel names for the Claude 4 services (profiles, plans, service log, backups, mixer).
 * Pure: no Electron imports, so the preload, the main process, tests and (type-only) the operator can share it.
 * Until Claude 1 moves these into app/shared/ipc.ts (see REQUESTS.md), the operator reaches them as `window.servicesApi`.
 * No type here can carry the stream key.
 */
import type { SlideItem } from '../../../types';
import type { AppExtras } from '../../shared/extras';

export const SVC = {
  profilesList: 'svc:profiles:list',
  profilesLoad: 'svc:profiles:load',
  profilesSave: 'svc:profiles:save',
  profilesDelete: 'svc:profiles:delete',
  plansList: 'svc:plans:list',
  plansLoad: 'svc:plans:load',
  plansSave: 'svc:plans:save',
  plansDelete: 'svc:plans:delete',
  logList: 'svc:log:list',
  logNewService: 'svc:log:new',
  logExportSongs: 'svc:log:exportSongs',
  logOpenFolder: 'svc:log:openFolder',
  backupsList: 'svc:backups:list',
  backupsRun: 'svc:backups:run',
  mixerStatus: 'svc:mixer:status',
} as const;

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export interface ItemSummary {
  id: string;
  name: string;
  savedAt: string; // ISO time
}

/** What a profile remembers. It never has a stream key. The server address is cut to host plus one folder. */
export interface Profile {
  version: 1;
  id: string;
  name: string;
  savedAt: string;
  extras: AppExtras;
  audioDevice: string | null;
  serverUrl: string;
  projectorDisplayId: number | null;
}

export interface ServicePlan {
  version: 1;
  id: string;
  name: string;
  savedAt: string;
  songTitle: string;
  slides: SlideItem[];
}

/** Save a plan. Without `slides` the plan is a snapshot of what the operator has loaded right now. */
export interface PlanInput {
  id?: string;
  name: string;
  songTitle?: string;
  slides?: SlideItem[];
}

export interface ServiceLogInfo {
  id: string; // file name without .csv
  rows: number;
  startedAt: string;
  current: boolean;
}

export interface ExportResult {
  path: string;
  songs: number;
}

export interface BackupInfo {
  id: string;
  createdAt: string;
  files: number;
}

export interface MixerStatus {
  volume: number;
  muted: boolean;
  /** 'live' = applied without a break (azmq). 'restart' = the feeder was restarted. 'idle' = no feeder running, applied at next start. */
  lastApply: 'live' | 'restart' | 'idle' | 'none';
  liveControl: boolean;
}

export interface ServicesApi {
  listProfiles(): Promise<Result<ItemSummary[]>>;
  loadProfile(id: string): Promise<Result<Profile>>;
  /** Saves the current stream/sound/projector settings under `name`. */
  saveProfile(name: string): Promise<Result<ItemSummary>>;
  deleteProfile(id: string): Promise<Result<true>>;
  listPlans(): Promise<Result<ItemSummary[]>>;
  loadPlan(id: string): Promise<Result<ServicePlan>>;
  savePlan(input: PlanInput): Promise<Result<ItemSummary>>;
  deletePlan(id: string): Promise<Result<true>>;
  listServiceLogs(): Promise<Result<ServiceLogInfo[]>>;
  /** Starts a fresh log file (a second service on the same day). */
  newService(label?: string): Promise<Result<ServiceLogInfo>>;
  /** Writes the "songs used" CSV for a service (the current one when `id` is omitted). */
  exportSongsUsed(id?: string): Promise<Result<ExportResult>>;
  openLogFolder(): Promise<Result<true>>;
  listBackups(): Promise<Result<BackupInfo[]>>;
  backupNow(): Promise<Result<BackupInfo | null>>;
  getMixerStatus(): Promise<Result<MixerStatus>>;
}

declare global {
  interface Window {
    servicesApi?: ServicesApi;
  }
}
