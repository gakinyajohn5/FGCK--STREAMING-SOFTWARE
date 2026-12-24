import type { BgCategory } from '../types';

export interface BackgroundDef {
  id: string;
  name: string;
  category: BgCategory;
  /** CSS value for background-image (static look of the scene). */
  cssBackground: string;
  accentColor: string;
  /** Overlay darkness the background wants before the operator dimmer is applied (0-1). */
  recommendedOverlayOpacity: number;
}

export interface CustomBackgroundAsset {
  imageUrl: string;
  recommendedOverlayOpacity: number;
}

export const DEFAULT_BACKGROUND_ID = 'sacred-01';

type Row = [suffix: string, name: string, from: string, to: string];

function build(category: BgCategory, prefix: string, overlay: number, rows: Row[]): BackgroundDef[] {
  return rows.map(([suffix, name, from, to]) => ({
    id: `${prefix}-${suffix}`,
    name,
    category,
    cssBackground:
      `radial-gradient(ellipse at 50% 35%, ${to}66 0%, transparent 60%), ` +
      `linear-gradient(135deg, ${from} 0%, ${to} 130%)`,
    accentColor: to,
    recommendedOverlayOpacity: overlay,
  }));
}

const SACRED = build('sacred', 'sacred', 0.35, [
  ['01', 'Jesus Carrying Cross', '#7c2d12', '#f59e0b'],
  ['02', 'Calvary Three Crosses', '#4c1d95', '#fb923c'],
  ['03', 'Empty Tomb Glory', '#1e3a8a', '#fef08a'],
  ['04', 'Crown of Thorns & Light', '#3b0764', '#eab308'],
  ['05', 'Descending Dove & Glory', '#0c4a6e', '#bae6fd'],
  ['06', 'Stained Glass Sanctuary', '#be185d', '#2563eb'],
  ['07', 'Gethsemane Prayer Light', '#064e3b', '#38bdf8'],
  ['08', 'Bethlehem Starry Hills', '#090d24', '#fcd34d'],
]);

const TUNNELS = build('tunnels', 'tunnels', 0.42, [
  ['01', 'Neon Square Tunnel', '#ec4899', '#22d3ee'],
  ['02', 'Neon Triangle Tunnel', '#a855f7', '#f43f5e'],
  ['03', 'Neon Hexagon Tunnel', '#3b82f6', '#c084fc'],
  ['04', 'Neon Cross Tunnel', '#2563eb', '#e879f9'],
  ['05', 'Synthwave Ring Warp', '#d946ef', '#38bdf8'],
  ['06', 'Chromatic Archway', '#ec4899', '#818cf8'],
  ['07', 'Cyber Grid Corridor', '#0f172a', '#22d3ee'],
  ['08', 'Starfield Warp Inward', '#090d24', '#a855f7'],
]);

const WORSHIP = build('worship', 'worship', 0.3, [
  ['01', 'Dark Blue Cross', '#061233', '#2563eb'],
  ['02', 'Neon Purple Lines', '#2e1065', '#d946ef'],
  ['03', 'Neon Teal & Orange', '#14b8a6', '#f97316'],
  ['04', 'Swirling Blue Ink', '#0284c7', '#082f49'],
  ['05', 'Magenta Rays', '#4a044e', '#db2777'],
  ['06', 'Plexus Constellation', '#0f172a', '#38bdf8'],
  ['07', 'Liquid Mesh Gradient', '#6d28d9', '#ec4899'],
  ['08', 'Aurora Borealis Wave', '#065f46', '#2dd4bf'],
  ['09', 'Golden Particles', '#451a03', '#fbbf24'],
  ['10', 'Velvet Violet Waves', '#2e1065', '#8b5cf6'],
  ['11', 'Cathedral Light Beams', '#1e1b4b', '#e879f9'],
  ['12', 'Prism Bokeh', '#0f172a', '#f472b6'],
  ['13', 'Ember Rising', '#431407', '#f97316'],
  ['14', 'Midnight Grid', '#070d1f', '#60a5fa'],
]);

/** Calm, high-contrast options for Scripture slides. */
const VERSE = build('verse', 'verse', 0.45, [
  ['01', 'Quiet Night Blue', '#050816', '#334155'],
  ['02', 'Warm Parchment Dark', '#1c1208', '#a16207'],
]);

export const BACKGROUNDS: readonly BackgroundDef[] = [...SACRED, ...TUNNELS, ...WORSHIP, ...VERSE];

const BY_ID = new Map<string, BackgroundDef>(BACKGROUNDS.map((b) => [b.id, b]));

export function listBackgrounds(category?: BgCategory): BackgroundDef[] {
  return category ? BACKGROUNDS.filter((b) => b.category === category) : [...BACKGROUNDS];
}

/**
 * Built-in id, or an uploaded custom image. Unknown ids fall back to the default
 * so a stale saved id can never leave the projector without a background.
 */
export function resolveBackground(
  id: string,
  customBackgrounds: Record<string, CustomBackgroundAsset> = {},
): BackgroundDef | CustomBackgroundAsset {
  if (Object.prototype.hasOwnProperty.call(customBackgrounds, id)) return customBackgrounds[id];
  return BY_ID.get(id) ?? (BY_ID.get(DEFAULT_BACKGROUND_ID) as BackgroundDef);
}
