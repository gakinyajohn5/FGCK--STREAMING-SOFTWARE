/** Non-secret settings and the autosaved studio state, written atomically in the user data folder. */
import type { PlatformId } from '../../host/destinations';
import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { NoticeSettings } from '../shared/ipc';
import { DEFAULT_EXTRAS, sanitizeExtras, type AppExtras } from '../shared/extras';
import { log } from './log';

export interface Settings {
  projectorDisplayId: number | null;
  audioDevice: string | null;
  serverUrl: string; // the Custom platform's address
  platformsOn: Record<PlatformId, boolean>;
  tiktokServer: string;
  cameraDeviceId: string | null;
  videoEncoder: 'auto' | 'x264';
  notices: NoticeSettings;
  extras: AppExtras;
}

export const DEFAULT_SETTINGS: Settings = {
  projectorDisplayId: null,
  audioDevice: null,
  serverUrl: '',
  platformsOn: { youtube: false, facebook: false, tiktok: false, custom: false },
  tiktokServer: '',
  cameraDeviceId: null,
  videoEncoder: 'auto',
  notices: { items: [], intervalSeconds: 12 },
  extras: DEFAULT_EXTRAS,
};

function dir(): string {
  const d = app.getPath('userData');
  mkdirSync(d, { recursive: true });
  return d;
}

export function writeJsonAtomic(name: string, value: unknown): void {
  const path = join(dir(), name);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value), 'utf8');
  renameSync(tmp, path);
}

export function readJson(name: string): unknown {
  const path = join(dir(), name);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    log(`Could not read ${name}: ${error instanceof Error ? error.message : 'unknown error'}`);
    return null;
  }
}

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The platform an address saved before platforms existed belongs to. */
export function platformOfServer(server: string): PlatformId {
  const host = /^rtmps?:\/\/([^/:]+)/i.exec(server.trim())?.[1]?.toLowerCase() ?? '';
  if (/(^|\.)youtube\.com$/.test(host)) return 'youtube';
  if (/(^|\.)facebook\.com$/.test(host)) return 'facebook';
  if (/(^|\.)tiktok[a-z0-9-]*\.com$/.test(host)) return 'tiktok';
  return 'custom';
}
function platformsOn(raw: unknown, oldServer: string): Settings['platformsOn'] {
  const old = raw === undefined && oldServer.trim() ? platformOfServer(oldServer) : null;
  const on = (id: PlatformId): boolean => old === id || (typeof raw === 'object' && raw !== null && (raw as Record<string, unknown>)[id] === true);
  return { youtube: on('youtube'), facebook: on('facebook'), tiktok: on('tiktok'), custom: on('custom') };
}

export function loadSettings(): Settings {
  const raw = readJson('settings.json');
  if (!isRec(raw)) return { ...DEFAULT_SETTINGS };
  const n = isRec(raw.notices) ? raw.notices : {};
  const items = Array.isArray(n.items)
    ? n.items
        .filter((i): i is Record<string, unknown> => isRec(i) && typeof i.id === 'string' && typeof i.title === 'string' && typeof i.body === 'string')
        .slice(0, 50)
        .map((i) => ({ id: String(i.id).slice(0, 80), title: String(i.title).slice(0, 120), body: String(i.body).slice(0, 600) }))
    : [];
  return {
    projectorDisplayId: typeof raw.projectorDisplayId === 'number' ? raw.projectorDisplayId : null,
    audioDevice: typeof raw.audioDevice === 'string' && raw.audioDevice ? raw.audioDevice : null,
    serverUrl: typeof raw.serverUrl === 'string' ? raw.serverUrl.slice(0, 300) : '',
    platformsOn: platformsOn(raw.platformsOn, typeof raw.serverUrl === 'string' ? raw.serverUrl : ''),
    tiktokServer: typeof raw.tiktokServer === 'string' ? raw.tiktokServer.slice(0, 300) : '',
    extras: sanitizeExtras(raw.extras),
    cameraDeviceId: typeof raw.cameraDeviceId === 'string' && raw.cameraDeviceId ? raw.cameraDeviceId : null,
    videoEncoder: raw.videoEncoder === 'x264' ? 'x264' : 'auto',
    notices: {
      items,
      intervalSeconds: typeof n.intervalSeconds === 'number' && n.intervalSeconds >= 3 ? Math.min(n.intervalSeconds, 600) : 12,
    },
  };
}

export function saveSettings(settings: Settings): void {
  try {
    writeJsonAtomic('settings.json', settings);
  } catch (error) {
    log(`Could not save settings: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}
