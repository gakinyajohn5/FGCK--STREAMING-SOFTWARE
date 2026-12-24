/** Saved layouts: what is remembered, and how it is put back. No screen code here. */
import type { Scene, SceneCollection, Source } from '../../../../shared/scenes';
import { isRec } from './c4ui';

export interface SavedSource {
  id: string;
  visible: boolean;
  outputs: Source['outputs'];
  x: number; y: number; w: number; h: number;
  fit: Source['fit'];
  opacity: number;
  rot: number; flipH: boolean; flipV: boolean;
  crop: { l: number; t: number; r: number; b: number } | null;
  /** Words placement, for the song and verse words only. */
  wordsLayout: string | null;
}
export interface Layout { id: string; name: string; sceneId: string | null; sources: SavedSource[] }

export const STARTERS = ['Worship', 'Sermon', 'Announcements'];
export const defaultLayouts = (): Layout[] => STARTERS.map((name) => ({ id: `layout-${name.toLowerCase()}`, name, sceneId: null, sources: [] }));

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
function cleanSaved(v: unknown): SavedSource | null {
  if (!isRec(v) || typeof v.id !== 'string') return null;
  const c = v.crop;
  return {
    id: v.id,
    visible: v.visible !== false,
    outputs: v.outputs === 'screen' || v.outputs === 'stream' ? v.outputs : 'both',
    x: num(v.x, 0), y: num(v.y, 0), w: num(v.w, 1), h: num(v.h, 1),
    fit: v.fit === 'contain' || v.fit === 'cover' ? v.fit : 'stretch',
    opacity: num(v.opacity, 1),
    rot: num(v.rot, 0), flipH: v.flipH === true, flipV: v.flipV === true,
    crop: isRec(c) ? { l: num(c.l, 0), t: num(c.t, 0), r: num(c.r, 0), b: num(c.b, 0) } : null,
    wordsLayout: typeof v.wordsLayout === 'string' ? v.wordsLayout : null,
  };
}

export function cleanLayouts(raw: unknown): Layout[] {
  if (!Array.isArray(raw)) return defaultLayouts(); // the file holds the list itself
  return raw.slice(0, 40).flatMap((v: unknown) => {
    if (!isRec(v) || typeof v.id !== 'string' || typeof v.name !== 'string' || !v.name.trim()) return [];
    const sources = Array.isArray(v.sources) ? v.sources.map(cleanSaved).filter((s): s is SavedSource => s !== null) : [];
    return [{ id: v.id, name: v.name.slice(0, 60), sceneId: typeof v.sceneId === 'string' ? v.sceneId : null, sources }];
  });
}

export function capture(scene: Scene): SavedSource[] {
  return scene.sources.map((s) => ({
    id: s.id, visible: s.visible, outputs: s.outputs, x: s.x, y: s.y, w: s.w, h: s.h, fit: s.fit, opacity: s.opacity,
    rot: s.rot ?? 0, flipH: s.flipH === true, flipV: s.flipV === true, crop: s.crop ? { ...s.crop } : null,
    wordsLayout: s.type === 'words' && typeof s.props.layout === 'string' ? s.props.layout : null,
  }));
}

/**
 * Puts a layout onto `col`, changing it in place. Deleted sources are skipped, locked ones are left
 * alone, and sources added after the layout was saved are not touched. False if its scene is gone.
 */
export function applyLayout(col: SceneCollection, layout: Layout): boolean {
  const scene = col.scenes.find((s) => s.id === layout.sceneId);
  if (!scene) return false;
  const saved = new Map(layout.sources.map((s) => [s.id, s]));
  for (const s of scene.sources) {
    const w = saved.get(s.id);
    if (!w || s.locked) continue;
    Object.assign(s, { visible: w.visible, outputs: w.outputs, x: w.x, y: w.y, w: w.w, h: w.h, fit: w.fit, opacity: w.opacity });
    if (w.rot) s.rot = w.rot; else delete s.rot;
    if (w.flipH) s.flipH = true; else delete s.flipH;
    if (w.flipV) s.flipV = true; else delete s.flipV;
    if (w.crop) s.crop = { ...w.crop }; else delete s.crop;
    if (w.wordsLayout) s.props = { ...s.props, layout: w.wordsLayout };
  }
  // Put the front-to-back order back, moving only the sources this layout knows about.
  const moves = (s: Source) => saved.has(s.id) && !s.locked;
  const order = layout.sources.map((w) => w.id);
  const sorted = scene.sources.filter(moves).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  scene.sources = scene.sources.map((s) => (moves(s) ? sorted.shift()! : s));
  col.activeSceneId = scene.id;
  return true;
}
