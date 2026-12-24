/** Unit checks for phase2.ts and the motion registry. Run: node app/renderer/shared/runPhase2Unit.mjs */
import { MOTION_BACKGROUNDS, findMotion, listMotionBackgrounds } from './motion/registry';
import { BACKGROUNDS } from '../../../render/backgrounds';
import { applyBilingual, mediaRef, parseMediaRef, parsePhotoBgId, photoBgId, readOutputMode } from './phase2';

/** The church's 30 scene ids, in the order of its old page. */
export const OLD_IDS = [
  'jesusCarryingCross', 'calvaryThreeCrosses', 'emptyTombResurrection', 'crownOfThornsLight', 'doveHolySpirit',
  'stainedGlassCathedral', 'gethsemaneOliveNight', 'shepherdStarryHills',
  'neonSquareTunnel', 'neonTriangleTunnel', 'neonHexTunnel', 'neonCrossTunnel', 'synthRingWarp', 'chromaticArchway',
  'cyberGridCorridor', 'starfieldInward',
  'darkBlueCross', 'neonPurpleLines', 'neonTealOrange', 'swirlingBlueInk', 'magentaRays', 'plexusConstellation',
  'liquidMeshGradient', 'auroraBorealisWave', 'goldenParticles', 'velvetVioletWaves', 'cathedralLightBeams',
  'prismBokeh', 'emberRising', 'midnightGrid',
];

export function runChecks(): Array<[string, boolean]> {
  const r: Array<[string, boolean]> = [];
  const ok = (name: string, cond: boolean): void => void r.push([name, cond]);
  const count = (c: string) => MOTION_BACKGROUNDS.filter((m) => m.category === c).length;
  ok('30 scenes: 8 sacred, 8 tunnels, 14 worship', MOTION_BACKGROUNDS.length === 30 && count('sacred') === 8 && count('tunnels') === 8 && count('worship') === 14);
  ok('ids are the old page ids, same order', JSON.stringify(MOTION_BACKGROUNDS.map((m) => m.id)) === JSON.stringify(OLD_IDS));
  ok('bgId is motion:<id>', MOTION_BACKGROUNDS.every((m) => m.bgId === 'motion:' + m.id));
  ok('every static fallback exists in the engine with the same name', MOTION_BACKGROUNDS.every((m) => BACKGROUNDS.some((b) => b.id === m.staticFallback && b.name === m.name)));
  ok('findMotion accepts both forms, rejects unknown/prototype names', findMotion('motion:prismBokeh')?.name === 'Prism Bokeh' && findMotion('prismBokeh') !== null && findMotion('motion:constructor') === null && findMotion('sacred-01') === null);
  ok('picker list has no draw functions', listMotionBackgrounds('tunnels').length === 8 && !('draw' in listMotionBackgrounds()[0]));
  ok('no "Abana" in names', MOTION_BACKGROUNDS.every((m) => !/abana/i.test(m.name + m.id)));

  const lines = ['Amazing grace // Neema ya ajabu', 'Only one', 'Half // '];
  ok('bilingual both', JSON.stringify(applyBilingual(lines, 'both')) === JSON.stringify(lines));
  ok('bilingual first', JSON.stringify(applyBilingual(lines, 'first')) === JSON.stringify(['Amazing grace', 'Only one', 'Half']));
  ok('bilingual second', JSON.stringify(applyBilingual(lines, 'second')) === JSON.stringify(['Neema ya ajabu', 'Only one', 'Half']));

  ok('mediaRef round trip', JSON.stringify(parseMediaRef(mediaRef('video', 'file:///C:/m/a.mp4'))) === JSON.stringify({ kind: 'video', url: 'file:///C:/m/a.mp4' }));
  ok('internet media refused', mediaRef('image', 'https://x.org/a.png') === null && parseMediaRef('media:image:https://x.org/a.png') === null && parseMediaRef('media:pdf:file:///a') === null);
  ok('media ref too long refused', mediaRef('image', 'file:///' + 'a'.repeat(300)) === null);
  ok('photo bgId round trip and 100-char limit', parsePhotoBgId(photoBgId('file:///C:/p.jpg')) === 'file:///C:/p.jpg' && photoBgId('file:///' + 'a'.repeat(100)) === null && parsePhotoBgId('photo:http://x/a.jpg') === null);
  ok('output mode defaults to normal until extras has it', readOutputMode({}, 'screen') === 'normal' && readOutputMode({ output: { screen: 'green', stream: 'bogus' } }, 'stream') === 'normal' && readOutputMode({ output: { screen: 'green' } }, 'screen') === 'green' && readOutputMode({ output: { stream: 'transparent' } }, 'stream') === 'transparent');
  return r;
}
