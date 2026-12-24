/**
 * The church's 30 motion backgrounds (8 sacred, 8 tunnels, 14 worship), ported from its previous
 * presentation page with the same ids and names. Use bgId `motion:<id>`, e.g. `motion:jesusCarryingCross`.
 * Each scene is fn(t, ctx, w, h): pure canvas drawing, t in seconds, no network, no randomness.
 */
import type { SceneFn } from './common';
import * as S from './sacred';
import * as T from './tunnels';
import * as W from './worship';
import { MINE } from './mine';

export type MotionCategory = 'sacred' | 'tunnels' | 'worship' | 'mine';

export interface MotionBackground {
  /** Old page id, unchanged. */
  id: string;
  /** What goes into SET_CHANNEL_BG: `motion:<id>`. */
  bgId: string;
  name: string;
  category: MotionCategory;
  /** CSS gradient for a picker swatch (same as the old page). */
  swatch: string;
  /** Engine static background with the same look, used when motion is off. */
  staticFallback: string;
  draw: SceneFn;
}

export const MOTION_PREFIX = 'motion:';

type Row = [id: string, name: string, from: string, to: string, draw: SceneFn];

function rows(category: MotionCategory, list: Row[]): MotionBackground[] {
  return list.map(([id, name, from, to, draw], i) => ({
    id,
    bgId: MOTION_PREFIX + id,
    name,
    category,
    swatch: `linear-gradient(135deg,${from},${to})`,
    staticFallback: `${category}-${String(i + 1).padStart(2, '0')}`,
    draw,
  }));
}

export const MOTION_BACKGROUNDS: readonly MotionBackground[] = [
  ...rows('sacred', [
    ['jesusCarryingCross', 'Jesus Carrying Cross', '#7c2d12', '#f59e0b', S.bgJesusCarryingCross],
    ['calvaryThreeCrosses', 'Calvary Three Crosses', '#4c1d95', '#fb923c', S.bgCalvaryThreeCrosses],
    ['emptyTombResurrection', 'Empty Tomb Glory', '#1e3a8a', '#fef08a', S.bgEmptyTombResurrection],
    ['crownOfThornsLight', 'Crown of Thorns & Light', '#3b0764', '#eab308', S.bgCrownOfThornsLight],
    ['doveHolySpirit', 'Descending Dove & Glory', '#0c4a6e', '#bae6fd', S.bgDoveHolySpirit],
    ['stainedGlassCathedral', 'Stained Glass Sanctuary', '#be185d', '#2563eb', S.bgStainedGlassCathedral],
    ['gethsemaneOliveNight', 'Gethsemane Prayer Light', '#064e3b', '#38bdf8', S.bgGethsemaneOliveNight],
    ['shepherdStarryHills', 'Bethlehem Starry Hills', '#090d24', '#fcd34d', S.bgShepherdStarryHills],
  ]),
  ...rows('tunnels', [
    ['neonSquareTunnel', 'Neon Square Tunnel', '#ec4899', '#22d3ee', T.bgNeonSquareTunnel],
    ['neonTriangleTunnel', 'Neon Triangle Tunnel', '#a855f7', '#f43f5e', T.bgNeonTriangleTunnel],
    ['neonHexTunnel', 'Neon Hexagon Tunnel', '#3b82f6', '#c084fc', T.bgNeonHexTunnel],
    ['neonCrossTunnel', 'Neon Cross Tunnel', '#2563eb', '#e879f9', T.bgNeonCrossTunnel],
    ['synthRingWarp', 'Synthwave Ring Warp', '#d946ef', '#38bdf8', T.bgSynthRingWarp],
    ['chromaticArchway', 'Chromatic Archway', '#ec4899', '#818cf8', T.bgChromaticArchway],
    ['cyberGridCorridor', 'Cyber Grid Corridor', '#0f172a', '#22d3ee', T.bgCyberGridCorridor],
    ['starfieldInward', 'Starfield Warp Inward', '#090d24', '#a855f7', T.bgStarfieldInward],
  ]),
  ...rows('worship', [
    ['darkBlueCross', 'Dark Blue Cross', '#061233', '#2563eb', W.bgDarkBlueCross],
    ['neonPurpleLines', 'Neon Purple Lines', '#2e1065', '#d946ef', W.bgNeonPurpleLines],
    ['neonTealOrange', 'Neon Teal & Orange', '#14b8a6', '#f97316', W.bgNeonTealOrange],
    ['swirlingBlueInk', 'Swirling Blue Ink', '#0284c7', '#082f49', W.bgSwirlingBlueInk],
    ['magentaRays', 'Magenta Rays', '#4a044e', '#db2777', W.bgMagentaRays],
    ['plexusConstellation', 'Plexus Constellation', '#0f172a', '#38bdf8', W.bgPlexusConstellation],
    ['liquidMeshGradient', 'Liquid Mesh Gradient', '#6d28d9', '#ec4899', W.bgLiquidMeshGradient],
    ['auroraBorealisWave', 'Aurora Borealis Wave', '#065f46', '#2dd4bf', W.bgAuroraBorealisWave],
    ['goldenParticles', 'Golden Particles', '#451a03', '#fbbf24', W.bgGoldenParticles],
    ['velvetVioletWaves', 'Velvet Violet Waves', '#2e1065', '#8b5cf6', W.bgVelvetVioletWaves],
    ['cathedralLightBeams', 'Cathedral Light Beams', '#1e1b4b', '#e879f9', W.bgCathedralLightBeams],
    ['prismBokeh', 'Prism Bokeh', '#0f172a', '#f472b6', W.bgPrismBokeh],
    ['emberRising', 'Ember Rising', '#431407', '#f97316', W.bgEmberRising],
    ['midnightGrid', 'Midnight Grid', '#070d1f', '#60a5fa', W.bgMidnightGrid],
  ]),
  ...rows('mine', MINE), // your own, made from the my-backgrounds folder
];

const BY_ID = new Map<string, MotionBackground>(MOTION_BACKGROUNDS.map((m) => [m.id, m]));

export function isMotionBgId(bgId: string | null | undefined): boolean {
  return typeof bgId === 'string' && bgId.startsWith(MOTION_PREFIX);
}

/** Accepts `motion:<id>` or a bare `<id>`. Unknown ids give null (the engine background is used). */
export function findMotion(idOrBgId: string | null | undefined): MotionBackground | null {
  if (typeof idOrBgId !== 'string') return null;
  const id = idOrBgId.startsWith(MOTION_PREFIX) ? idOrBgId.slice(MOTION_PREFIX.length) : idOrBgId;
  return BY_ID.get(id) ?? null; // Map lookup: "constructor" etc. can never match
}

/** For pickers: names, categories and swatches, no drawing functions. */
export function listMotionBackgrounds(category?: MotionCategory): Array<Omit<MotionBackground, 'draw'>> {
  return MOTION_BACKGROUNDS.filter((m) => !category || m.category === category).map(({ draw: _d, ...rest }) => rest);
}
