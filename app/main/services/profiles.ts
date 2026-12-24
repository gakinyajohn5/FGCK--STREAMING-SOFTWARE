/** Profile and plan validators. They copy known fields only, so a stream key (or anything unexpected) can never ride along. */
import type { AppExtras } from '../../shared/extras';
import { sanitizeExtras } from '../../shared/extras';
import { isSlide } from '../../shared/appEvents';
import type { Profile, ServicePlan } from './contract';

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim().length > 0 && v.length <= max ? v.trim() : null);

export const MAX_SLIDES = 600;

function isoOrNow(v: unknown): string {
  if (typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v))) return v;
  return new Date().toISOString();
}

/**
 * Keeps scheme, host, port and the first folder only: "rtmps://live.example.com:443/app".
 * Streaming sites put the key in the next path part (or in a query), so anything after the first folder is dropped.
 */
export function sanitizeServerUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const m = /^(rtmps?):\/\/([A-Za-z0-9.-]+(?::\d{1,5})?)(?=[/?#]|$)(\/[A-Za-z0-9._~-]+)?/.exec(raw.trim());
  return m ? `${m[1]}://${m[2]}${m[3] ?? ''}` : '';
}

export function validateProfile(raw: unknown): Profile | null {
  if (!isRec(raw) || raw.version !== 1) return null;
  const name = text(raw.name, 80);
  if (!name) return null;
  return {
    version: 1,
    id: typeof raw.id === 'string' ? raw.id.slice(0, 64) : '',
    name,
    savedAt: isoOrNow(raw.savedAt),
    extras: sanitizeExtras(raw.extras),
    audioDevice: typeof raw.audioDevice === 'string' && raw.audioDevice.length > 0 && raw.audioDevice.length <= 300 ? raw.audioDevice : null,
    serverUrl: sanitizeServerUrl(raw.serverUrl),
    projectorDisplayId: typeof raw.projectorDisplayId === 'number' && Number.isInteger(raw.projectorDisplayId) ? raw.projectorDisplayId : null,
  };
}

export function profileFromSettings(
  id: string,
  name: string,
  s: { extras: AppExtras; audioDevice: string | null; serverUrl: string; projectorDisplayId: number | null },
): unknown {
  return { version: 1, id, name, savedAt: new Date().toISOString(), extras: s.extras, audioDevice: s.audioDevice, serverUrl: s.serverUrl, projectorDisplayId: s.projectorDisplayId };
}

export function validatePlan(raw: unknown): ServicePlan | null {
  if (!isRec(raw) || raw.version !== 1) return null;
  const name = text(raw.name, 80);
  if (!name || !Array.isArray(raw.slides) || raw.slides.length > MAX_SLIDES) return null;
  if (!raw.slides.every(isSlide)) return null;
  const songTitle = typeof raw.songTitle === 'string' ? raw.songTitle.slice(0, 200) : '';
  return {
    version: 1,
    id: typeof raw.id === 'string' ? raw.id.slice(0, 64) : '',
    name,
    savedAt: isoOrNow(raw.savedAt),
    songTitle,
    slides: raw.slides.map((s) => ({ id: s.id, kind: s.kind, section: s.section, lines: [...s.lines], ...(s.ref !== undefined ? { ref: s.ref } : {}) })),
  };
}
