/** Which panels each preset shows. Screen panels only: nothing here touches what is live. */
export interface DockPreset {
  name: string;
  docks: Record<string, boolean>;
  sizes: { left: number; right: number; bottom: number };
  widths: Record<string, number>;
}

const SIZES = { left: 300, right: 300, bottom: 230 };
const show = (...ids: string[]): DockPreset['docks'] =>
  Object.fromEntries(['library', 'slides', 'types', 'sources', 'camera', 'layers', 'mixer', 'transitions', 'log', 'controls', 'voice', 'assist'].map((id) => [id, ids.includes(id)]));

export const BUILT_IN: DockPreset[] = [
  { name: 'Service', docks: show('library', 'slides', 'sources', 'camera', 'mixer', 'controls', 'assist'), sizes: SIZES, widths: {} },
  { name: 'Sermon', docks: show('library', 'slides', 'camera', 'mixer', 'voice', 'assist'), sizes: SIZES, widths: {} },
  { name: 'Media team', docks: show('library', 'sources', 'camera', 'mixer', 'transitions', 'controls', 'log', 'assist'), sizes: SIZES, widths: {} },
  { name: 'Everything', docks: show('library', 'slides', 'types', 'sources', 'camera', 'layers', 'mixer', 'transitions', 'log', 'controls', 'voice', 'assist'), sizes: SIZES, widths: {} },
];

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(120, Math.min(800, v)) : fallback);
const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

export function cleanPresets(raw: unknown): DockPreset[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 20).flatMap((v: unknown) => {
    const p = rec(v);
    const name = typeof p.name === 'string' ? p.name.trim().slice(0, 40) : '';
    if (!name) return [];
    const s = rec(p.sizes);
    return [{
      name,
      docks: Object.fromEntries(Object.entries(rec(p.docks)).filter(([, on]) => typeof on === 'boolean')) as Record<string, boolean>,
      sizes: { left: num(s.left, 300), right: num(s.right, 300), bottom: num(s.bottom, 230) },
      widths: Object.fromEntries(Object.entries(rec(p.widths)).filter(([, w]) => typeof w === 'number')) as Record<string, number>,
    }];
  });
}
