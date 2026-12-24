/** Sermon markers: what is remembered and the YouTube chapter list. No screen code here. */
import { isRec } from './c4ui';

export interface Marker {
  id: string;
  /** When that stream or recording started (clock time), which groups one service together. */
  session: number;
  from: 'stream' | 'recording';
  /** Time since it started. */
  ms: number;
  name: string;
}
export interface MarkerData { key: string; markers: Marker[] }

/** F7 is not used by any other shortcut in the app. */
export const DEFAULT_KEY = 'F7';

export function cleanMarkers(raw: unknown): MarkerData {
  if (!isRec(raw)) return { key: DEFAULT_KEY, markers: [] };
  const markers = (Array.isArray(raw.markers) ? raw.markers : []).flatMap((m: unknown): Marker[] => {
    if (!isRec(m) || typeof m.id !== 'string' || typeof m.session !== 'number' || typeof m.ms !== 'number') return [];
    if (!Number.isFinite(m.session) || !Number.isFinite(m.ms) || m.ms < 0) return [];
    return [{ id: m.id, session: m.session, from: m.from === 'recording' ? 'recording' : 'stream', ms: m.ms, name: typeof m.name === 'string' ? m.name.slice(0, 100) : '' }];
  });
  const key = typeof raw.key === 'string' && raw.key.length < 40 ? raw.key : DEFAULT_KEY; // '' means no key
  return { key, markers: markers.slice(-500) };
}

/** 05:09, or 1:05:09 after an hour, as YouTube reads it. */
export function stamp(ms: number): string {
  const t = Math.floor(ms / 1000), h = Math.floor(t / 3600);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${h ? `${h}:` : ''}${two(Math.floor(t / 60) % 60)}:${two(t % 60)}`;
}

export function chapters(markers: readonly Marker[]): { text: string; warnings: string[] } {
  const list = [...markers].sort((a, b) => a.ms - b.ms).map((m) => ({ s: Math.floor(m.ms / 1000), name: m.name.replace(/\s+/g, ' ').trim() || 'Marker' }));
  if (list.length === 0 || list[0].s > 0) list.unshift({ s: 0, name: 'Start' });
  const warnings: string[] = [];
  if (list.length < 3) warnings.push('YouTube needs at least three chapters.');
  if (list.some((c, i) => i > 0 && c.s - list[i - 1].s < 10)) warnings.push('Two chapters are less than 10 seconds apart. YouTube will not accept that.');
  return { text: list.map((c) => `${stamp(c.s * 1000)} ${c.name}`).join('\n'), warnings };
}
