/** Unit checks for sceneLayout.ts: split and pip rectangles, camera props, which sources are drawn. Run: node app/renderer/shared/runLayoutUnit.mjs */
import {
  MAX_NEST, PIP_MARGIN, PIP_SCALE, STAGE_H, STAGE_W,
  activeScene, cameraCss, cameraPlacement, drawList, drawnOn, fileKindFromUrl, fitToCss, hostLabel, localUrl, nestedScene,
  pageUrl, parseUrlList, pipRect, readCameraProps, safeColor, slideshowIndex, sourceBox, splitRects, volume01, wordsOverride,
} from './sceneLayout';
import {
  LOWER_THIRD_BOTTOM, LOWER_THIRD_H, LOWER_THIRD_INSET, LT_MS, TOP_BAR_H,
  addOnTop, autoFitSize, canRemoveWords, chooseScene, duplicateWords, isStripLayout, liveUntilFor, ltOnAir, ltStyle,
  readWordsProps, setWordsLayout, wordsLayoutFor, wordsPlacement, wordsRect,
} from './sceneLayout';
import { EMBED_ORIGINS, embedUrl, formatClock, isAudible, parseClock, parsePlayerMessage, parseStartTime, parseVideoLink, playerCommands, readVideoProps, watchUrl } from './onlineVideo';
import { DEFAULT_LT_COLOURS, profileColours, withAlpha } from './lowerThird';
import type { Rect } from './sceneLayout';
import type { Scene, SceneCollection, Source } from '../../shared/scenes';

const close = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const rectIs = (r: Rect, x: number, y: number, w: number, h: number): boolean => close(r.x, x) && close(r.y, y) && close(r.w, w) && close(r.h, h);
const inside = (r: Rect, box: Rect): boolean => r.x >= box.x - 1e-6 && r.y >= box.y - 1e-6 && r.x + r.w <= box.x + box.w + 1e-6 && r.y + r.h <= box.y + box.h + 1e-6;

function src(over: Partial<Source> & { type: Source['type'] }): Source {
  return { id: over.id ?? `s-${over.type}`, name: over.type, visible: true, locked: false, outputs: 'both', x: 0, y: 0, w: 1, h: 1, fit: 'stretch', opacity: 1, props: {}, ...over };
}

export function runChecks(): Array<[string, boolean]> {
  const r: Array<[string, boolean]> = [];
  const ok = (name: string, cond: boolean): void => void r.push([name, cond]);
  const stage: Rect = { x: 0, y: 0, w: STAGE_W, h: STAGE_H };

  // ---- boxes
  ok('sourceBox: fractions of the stage become pixels', rectIs(sourceBox({ x: 0.25, y: 0.5, w: 0.5, h: 0.25 }), 320, 360, 640, 180));
  ok('sourceBox: inside a nested box', rectIs(sourceBox({ x: 0.5, y: 0, w: 0.5, h: 1 }, 400, 200), 200, 0, 200, 200));

  // ---- split: exact 50/50
  const half = splitRects(stage, 'left');
  ok('split left: camera left half, words right half', rectIs(half.camera, 0, 0, 640, 720) && rectIs(half.words, 640, 0, 640, 720));
  const halfR = splitRects(stage, 'right');
  ok('split right: camera right half, words left half', rectIs(halfR.camera, 640, 0, 640, 720) && rectIs(halfR.words, 0, 0, 640, 720));
  ok('split halves are equal and fill the box', close(half.camera.w, half.words.w) && close(half.camera.w + half.words.w, stage.w) && close(half.camera.h, stage.h));
  const sub: Rect = { x: 100, y: 50, w: 400, h: 300 };
  const subSplit = splitRects(sub, 'left');
  ok('split inside a smaller box stays inside it', inside(subSplit.camera, sub) && inside(subSplit.words, sub) && rectIs(subSplit.words, 300, 50, 200, 300));

  // ---- pip: small box in the chosen corner
  const corners = (['tl', 'tr', 'bl', 'br'] as const).map((c) => pipRect(stage, c));
  ok('pip size is PIP_SCALE of the box', corners.every((p) => close(p.w, stage.w * PIP_SCALE) && close(p.h, stage.h * PIP_SCALE)));
  ok('pip boxes stay inside the box', corners.every((p) => inside(p, stage)));
  const m = Math.min(stage.w, stage.h) * PIP_MARGIN;
  ok('pip tl / tr / bl / br are in their corners with the margin', rectIs(corners[0], m, m, 384, 216) && close(corners[1].x + corners[1].w, stage.w - m) && close(corners[1].y, m) && close(corners[2].x, m) && close(corners[2].y + corners[2].h, stage.h - m) && close(corners[3].x + corners[3].w, stage.w - m) && close(corners[3].y + corners[3].h, stage.h - m));
  ok('pip does not overlap itself across corners (tl and br)', corners[0].x + corners[0].w < corners[3].x && corners[0].y + corners[0].h < corners[3].y);
  const subPip = pipRect(sub, 'br');
  ok('pip inside a smaller box', inside(subPip, sub) && close(subPip.w, 120) && close(subPip.h, 90));

  // ---- placement per layout
  const full = cameraPlacement(stage, 'full', 'br');
  ok('full: camera fills the box, words unchanged', rectIs(full.camera, 0, 0, STAGE_W, STAGE_H) && full.words === null);
  const spl = cameraPlacement(stage, 'split', 'bl');
  ok('split with a left corner: camera left, words right', rectIs(spl.camera, 0, 0, 640, 720) && spl.words !== null && rectIs(spl.words, 640, 0, 640, 720));
  const splR = cameraPlacement(stage, 'split', 'tr');
  ok('split with a right corner: camera right, words left', rectIs(splR.camera, 640, 0, 640, 720) && splR.words !== null && rectIs(splR.words, 0, 0, 640, 720));
  const pip = cameraPlacement(stage, 'pip', 'tl');
  ok('pip: small camera, words unchanged', close(pip.camera.w, 384) && pip.words === null);
  ok('pip without a corner is bottom right; split without a corner has the camera on the left', rectIs(cameraPlacement(stage, 'pip', null).camera, ...(['x', 'y', 'w', 'h'] as const).map((k) => pipRect(stage, 'br')[k]) as [number, number, number, number]) && rectIs(cameraPlacement(stage, 'split', null).camera, 0, 0, 640, 720));

  // ---- camera props
  const d = readCameraProps(undefined);
  ok('camera defaults', d.layout === 'full' && d.corner === null && !d.mirror && d.zoom === 1 && d.brightness === 1 && d.contrast === 1 && d.deviceId === '');
  const c = readCameraProps({ deviceId: 'cam1', layout: 'pip', pipCorner: 'tl', mirror: true, zoom: 2, brightness: 1.2, contrast: 0.8 });
  ok('camera props are read', c.deviceId === 'cam1' && c.layout === 'pip' && c.corner === 'tl' && c.mirror && c.zoom === 2 && c.brightness === 1.2 && c.contrast === 0.8);
  const bad = readCameraProps({ layout: 'sideways', pipCorner: 'middle', zoom: 99, brightness: -3, contrast: 'x', mirror: 'maybe' });
  ok('wrong values fall back or are clamped', bad.layout === 'full' && bad.corner === null && bad.zoom === 1 && bad.brightness === 0 && bad.contrast === 1 && !bad.mirror);
  ok('zoom is limited to 4, 400 percent also means 4', readCameraProps({ zoom: 4.5 }).zoom === 4 && readCameraProps({ zoom: 400 }).zoom === 4 && readCameraProps({ zoom: 0.5 }).zoom === 1);
  ok('brightness and contrast may be given as percent', close(readCameraProps({ brightness: 120, contrast: 80 }).brightness, 1.2) && close(readCameraProps({ brightness: 120, contrast: 80 }).contrast, 0.8));
  const css = cameraCss({ mirror: true, zoom: 2, brightness: 1.5, contrast: 0.5 });
  ok('cameraCss: mirror + zoom transform, brightness + contrast filter', css.transform === 'scaleX(-1) scale(2)' && css.filter === 'brightness(1.5) contrast(0.5)');
  const plain = cameraCss({ mirror: false, zoom: 1, brightness: 1, contrast: 1 });
  ok('cameraCss: nothing to do gives none', plain.transform === 'none' && plain.filter === 'none');
  ok('fitToCss', fitToCss('contain') === 'contain' && fitToCss('cover') === 'cover' && fitToCss('stretch') === 'fill' && fitToCss('x') === 'fill');

  // ---- which sources are drawn, order, outputs
  const bg = src({ type: 'background', id: 'bg' });
  const words = src({ type: 'words', id: 'words' });
  const img = src({ type: 'image', id: 'img', outputs: 'screen' });
  const txt = src({ type: 'text', id: 'txt', outputs: 'stream' });
  const hid = src({ type: 'colour', id: 'hid', visible: false });
  const camA = src({ type: 'camera', id: 'camA', props: { layout: 'split', pipCorner: 'tr' } });
  const scene: Scene = { id: 'sc1', name: 'Main', sources: [bg, words, img, txt, hid, camA] };
  ok('drawnOn: visible and outputs matching', drawnOn(img, 'screen') && !drawnOn(img, 'stream') && drawnOn(txt, 'stream') && !drawnOn(txt, 'screen') && drawnOn(bg, 'stream') && !drawnOn(hid, 'screen'));
  ok('drawList keeps order (last = on top) and filters by channel', drawList(scene, 'screen').map((s) => s.id).join() === 'bg,words,img,camA' && drawList(scene, 'stream').map((s) => s.id).join() === 'bg,words,txt,camA');
  const wo = wordsOverride(drawList(scene, 'screen'));
  ok('a split camera (on the right) gives the words the left half', wo !== null && rectIs(wo, 0, 0, 640, 720));
  const woLeft = wordsOverride([src({ type: 'camera', props: { layout: 'split' } })]);
  ok('a split camera with no corner (on the left) gives the words the right half', woLeft !== null && rectIs(woLeft, 640, 0, 640, 720));
  ok('no split camera: words keep their own box', wordsOverride([bg, words, img]) === null && wordsOverride([src({ type: 'camera', props: { layout: 'pip' } })]) === null);
  ok('a hidden split camera does not move the words', wordsOverride(drawList({ id: 'x', name: 'x', sources: [words, { ...camA, visible: false }] }, 'screen')) === null);

  // ---- scenes
  const second: Scene = { id: 'sc2', name: 'Second', sources: [] };
  const coll: SceneCollection = { scenes: [scene, second], activeSceneId: 'sc2' };
  ok('activeScene: by id, else the first, else null', activeScene(coll)?.id === 'sc2' && activeScene({ ...coll, activeSceneId: 'gone' })?.id === 'sc1' && activeScene(null) === null && activeScene({ scenes: [], activeSceneId: '' }) === null);
  ok('nestedScene: found', nestedScene(coll, 'sc1', [])?.id === 'sc1');
  ok('nestedScene: missing, a cycle and too deep give null', nestedScene(coll, 'nope', []) === null && nestedScene(coll, 'sc1', ['sc1']) === null && nestedScene(coll, 'sc1', new Array(MAX_NEST).fill('x')) === null && nestedScene(coll, 5, []) === null);

  // ---- values
  ok('slideshowIndex follows the clock and wraps', slideshowIndex(0, 3, 5) === 0 && slideshowIndex(5000, 3, 5) === 1 && slideshowIndex(14999, 3, 5) === 2 && slideshowIndex(15000, 3, 5) === 0 && slideshowIndex(1000, 0, 5) === 0);
  ok('slideshowIndex: same clock gives the same picture on both outputs', slideshowIndex(123456, 7, 4) === slideshowIndex(123456, 7, 4));
  ok('slideshowIndex: seconds below 1 count as 1', slideshowIndex(2000, 5, 0) === 2);
  ok('parseUrlList', parseUrlList('["file:///a.png","file:///b.png"]').length === 2 && parseUrlList('nonsense').length === 0 && parseUrlList(undefined).length === 0 && parseUrlList('[1,"x",""]').join() === 'x');
  ok('localUrl: files, blobs and data pictures only', localUrl('file:///a.png', 'image') === 'file:///a.png' && localUrl('blob:abc', 'media') === 'blob:abc' && localUrl('data:image/png;base64,AA', 'image') !== null && localUrl('data:image/png;base64,AA', 'media') === null && localUrl('javascript:alert(1)', 'image') === null && localUrl('', 'image') === null && localUrl(5, 'image') === null);
  ok('fileKindFromUrl', fileKindFromUrl('file:///a/b.PNG') === 'image' && fileKindFromUrl('file:///a/b.mp3?x=1') === 'audio' && fileKindFromUrl('file:///a/b.mp4') === 'video' && fileKindFromUrl('file:///a/noext') === 'video');
  ok('pageUrl: web or file only', pageUrl('file:///x.html') !== null && pageUrl('javascript:alert(1)') === null && pageUrl('data:text/html,hi') === null && pageUrl(undefined) === null && hostLabel('file:///x.html') !== null);
  ok('safeColor', safeColor('#fff', '#000') === '#fff' && safeColor('#12ab34', '#000') === '#12ab34' && safeColor('red; background:url(x)', '#000') === '#000' && safeColor(3, '#111') === '#111');
  ok('volume01 accepts 0..1 and 0..100', volume01(0.5) === 0.5 && volume01(50) === 0.5 && volume01(250) === 1 && volume01(-1) === 0 && volume01('x') === 1);

  // ================================================================== Round 5 (AI A)
  const mint = ((): (() => string) => { let n = 0; return () => `new-${++n}`; })();
  const wsrc = (id: string, outputs: Source['outputs'] = 'both', layout?: string, extra: Partial<Source> = {}): Source => src({ id, type: 'words', outputs, props: layout ? { layout } : {}, ...extra });

  // ---- words layouts
  ok('readWordsProps: defaults and bad values', readWordsProps(undefined).layout === 'overCamera' && readWordsProps({ layout: 'rocket' }).layout === 'overCamera' && readWordsProps({ layout: 'topBar' }).layout === 'topBar' && readWordsProps({}).anim === 'fade' && readWordsProps({ anim: 'slide' }).anim === 'slide' && close(readWordsProps({}).stripOpacity, 0.55) && readWordsProps({ stripOpacity: 9 }).stripOpacity === 1 && readWordsProps({ barColour: 'red' }).barColour === '' && readWordsProps({ barColour: '#abc123' }).barColour === '#abc123');
  const lt = wordsRect(stage, 'lowerThird');
  ok('lower third: a strip near the bottom, inset left and right, inside the stage', rectIs(lt, STAGE_W * LOWER_THIRD_INSET, STAGE_H - STAGE_H * LOWER_THIRD_H - STAGE_H * LOWER_THIRD_BOTTOM, STAGE_W * (1 - 2 * LOWER_THIRD_INSET), STAGE_H * LOWER_THIRD_H) && inside(lt, stage));
  const tb = wordsRect(stage, 'topBar');
  ok('top bar: full width, flush with the top, TOP_BAR_H high', rectIs(tb, 0, 0, STAGE_W, STAGE_H * TOP_BAR_H));
  ok('full and overCamera keep the whole box', rectIs(wordsRect(stage, 'full'), 0, 0, STAGE_W, STAGE_H) && rectIs(wordsRect(stage, 'overCamera'), 0, 0, STAGE_W, STAGE_H));
  const sub2: Rect = { x: 100, y: 50, w: 400, h: 300 };
  ok('a strip inside a smaller words box stays inside it', inside(wordsRect(sub2, 'lowerThird'), sub2) && inside(wordsRect(sub2, 'topBar'), sub2));
  ok('isStripLayout', isStripLayout('lowerThird') && isStripLayout('topBar') && !isStripLayout('full') && !isStripLayout('overCamera'));
  const splitCam = src({ id: 'cam', type: 'camera', props: { layout: 'split' } });
  ok('placement: full gives way to a camera split (as before)', rectIs(wordsPlacement([splitCam, wsrc('w1', 'both', 'full')], wsrc('w1', 'both', 'full')).rect, 640, 0, 640, 720));
  ok('placement: words with no saved layout keep the whole box over a split', rectIs(wordsPlacement([splitCam, wsrc('d')], wsrc('d')).rect, 0, 0, STAGE_W, STAGE_H));
  ok('placement: overCamera ignores a camera split (words keep the whole box)', rectIs(wordsPlacement([splitCam, wsrc('w2', 'both', 'overCamera')], wsrc('w2', 'both', 'overCamera')).rect, 0, 0, STAGE_W, STAGE_H));
  ok('placement: lower third and top bar ignore a camera split', rectIs(wordsPlacement([splitCam], wsrc('w3', 'both', 'lowerThird')).rect, lt.x, lt.y, lt.w, lt.h) && rectIs(wordsPlacement([splitCam], wsrc('w4', 'both', 'topBar')).rect, 0, 0, STAGE_W, STAGE_H * TOP_BAR_H));
  ok('placement: no words source = the full stage; a smaller words box is honoured', rectIs(wordsPlacement([], undefined).rect, 0, 0, STAGE_W, STAGE_H) && rectIs(wordsPlacement([], { ...wsrc('w5'), x: 0.5, w: 0.5 }).rect, 640, 0, 640, 720));

  // ---- projector and stream may differ (quick selector, duplicated words layer)
  const base = [src({ id: 'bg', type: 'background' }), wsrc('w'), src({ id: 'pic', type: 'image', props: { url: 'file:///a.png' } })];
  const toLt = setWordsLayout(base, 'stream', 'lowerThird', mint);
  const sw = toLt.filter((x) => x.type === 'words');
  ok('selector on a words source that is on both: split into two, the stream gets the lower third', sw.length === 2 && wordsLayoutFor(toLt, 'stream') === 'lowerThird' && wordsLayoutFor(toLt, 'screen') === 'overCamera');
  ok('selector split: original keeps the projector with its layout, the copy is the stream only', sw[0].id === 'w' && sw[0].outputs === 'screen' && sw[1].outputs === 'stream' && sw[1].id !== 'w');
  ok('selector split touches no other source (same objects, same order)', toLt[0] === base[0] && toLt.includes(base[2]) && toLt.map((x) => x.id).join() === 'bg,w,new-1,pic');
  const again = setWordsLayout(toLt, 'screen', 'full', mint);
  ok('selector again: same layout changes nothing, other layout edits only that output', again.length === toLt.length && wordsLayoutFor(setWordsLayout(toLt, 'screen', 'topBar', mint), 'screen') === 'topBar' && wordsLayoutFor(setWordsLayout(toLt, 'screen', 'topBar', mint), 'stream') === 'lowerThird');
  ok('selector on a source that is only on this output: layout changes in place, no copy', setWordsLayout([wsrc('only', 'screen')], 'screen', 'overCamera', mint).length === 1 && wordsLayoutFor(setWordsLayout([wsrc('only', 'screen')], 'screen', 'overCamera', mint), 'screen') === 'overCamera');
  ok('selector does not mutate its input', base[1].outputs === 'both' && !('layout' in base[1].props) && base.length === 3);
  const dup = duplicateWords(base, base[1], mint, { outputs: 'stream', layout: 'lowerThird' });
  ok('duplicate words: copy sits above the original, own id, own Show on and layout, unlocked', dup.length === 4 && dup[2].type === 'words' && dup[2].id !== 'w' && dup[2].outputs === 'stream' && readWordsProps(dup[2].props).layout === 'lowerThird' && dup[1] === base[1] && !dup[2].locked);
  ok('duplicate of a locked words source is not locked', duplicateWords([wsrc('l', 'both', undefined, { locked: true })], wsrc('l', 'both', undefined, { locked: true }), mint)[1].locked === false);
  ok('a words copy can be removed, the last words source cannot', canRemoveWords(dup, dup[2]) && !canRemoveWords(base, base[1]) && !canRemoveWords([{ ...dup[2], locked: true }, base[1]], { ...dup[2], locked: true }));
  const bothSides = [wsrc('a', 'screen', 'full'), wsrc('b', 'stream', 'lowerThird')];
  ok('each output draws its own words source (drawList per channel)', drawList({ id: 's', name: 's', sources: bothSides }, 'screen').map((x) => x.id).join() === 'a' && drawList({ id: 's', name: 's', sources: bothSides }, 'stream').map((x) => x.id).join() === 'b');

  // ---- scene click, adding sources
  const keep = (a: Scene[]): string => JSON.stringify(a);
  const col1: SceneCollection = { scenes: [{ id: 'one', name: 'One', preset: 'p1', sources: [src({ id: 'bg1', type: 'background' }), wsrc('w1', 'both', 'lowerThird'), src({ id: 'cam1', type: 'camera', locked: true, x: 0.2, y: 0.1, w: 0.4, h: 0.4, props: { layout: 'pip' } })] }, { id: 'two', name: 'Two', preset: 'p2', sources: [src({ id: 'bg2', type: 'background' }), wsrc('w2')] }], activeSceneId: 'one' };
  const before = keep(col1.scenes);
  const chosen = chooseScene(col1, 'two');
  ok('choosing a scene changes only the active scene id', chosen.activeSceneId === 'two' && keep(chosen.scenes) === before && chosen.scenes === col1.scenes);
  ok('choosing a scene keeps layouts, locks, positions and presets as they were', chosen.scenes[0].sources[1].props.layout === 'lowerThird' && chosen.scenes[0].sources[2].locked === true && chosen.scenes[0].sources[2].x === 0.2 && chosen.scenes[0].preset === 'p1');
  ok('choosing an unknown scene changes nothing; the old collection is not mutated', chooseScene(col1, 'nope') === col1 && col1.activeSceneId === 'one');
  const added = addOnTop(col1.scenes[0].sources, [src({ id: 'new', type: 'image' })], mint);
  ok('adding a source puts it on top and removes or replaces nothing', added.length === 4 && added[3].id === 'new' && added.slice(0, 3).every((x, i) => x === col1.scenes[0].sources[i]));
  const clash = addOnTop(col1.scenes[0].sources, [src({ id: 'cam1', type: 'image' })], mint);
  ok('adding a source whose id is taken gets a new id, and the existing one is untouched (locked stays locked)', clash.length === 4 && clash[3].id !== 'cam1' && clash[2].locked === true && clash[2].type === 'camera');
  ok('adding several keeps their order on top', addOnTop(base, [src({ id: 'n1', type: 'text' }), src({ id: 'n2', type: 'text' })], mint).map((x) => x.id).slice(-2).join() === 'n1,n2');

  // ---- lower third timing
  const on = ltStyle(true, 'fade', 'bottom', 0.8);
  const off = ltStyle(false, 'fade', 'bottom', 0.8);
  ok('fade in / out: opacity moves, 300 ms transition on both states', on.opacity === '0.8' && off.opacity === '0' && on.transform === 'none' && off.transform === 'none' && on.transition.includes(`${LT_MS}ms`) && off.transition === on.transition && LT_MS === 300);
  ok('slide out goes down for a lower third and up for a top bar; slide in is in place', ltStyle(false, 'slide', 'bottom').transform.startsWith('translateY(1') && ltStyle(false, 'slide', 'top').transform.startsWith('translateY(-') && ltStyle(true, 'slide', 'bottom').transform === 'none');
  ok('no animation: instant', ltStyle(true, 'none', 'bottom').transition === 'none' && ltStyle(false, 'none', 'bottom').opacity === '0');
  ok('ltOnAir: on by default, off when live is false', ltOnAir({}, 1000) && ltOnAir(undefined, 1000) && !ltOnAir({ live: false }, 1000));
  ok('ltOnAir: "show for N seconds" ends at liveUntil, and 0 means no limit', ltOnAir({ live: true, liveUntil: 5000 }, 4999) && !ltOnAir({ live: true, liveUntil: 5000 }, 5000) && ltOnAir({ live: true, liveUntil: 0 }, 99999999));
  ok('liveUntilFor: now + N seconds, N clamped to 1..600', liveUntilFor(1000, 8) === 9000 && liveUntilFor(0, 0) === 1000 && liveUntilFor(0, 5000) === 600000 && liveUntilFor(0, Number.NaN) === 8000);
  ok('autoFitSize: biggest size that fits, never below the minimum', autoFitSize(100, 10, (px) => px <= 60) <= 60 && autoFitSize(100, 10, (px) => px <= 60) > 50 && autoFitSize(40, 10, () => true) === 40 && autoFitSize(100, 10, () => false) === 10 && autoFitSize(5, 10, () => true) === 10);

  // ---- church colours (profile read defensively, no hard-coded church)
  ok('profileColours: defaults when the profile has no colours', profileColours({ shortName: 'X' }).bar === DEFAULT_LT_COLOURS.bar && profileColours(null).strip === DEFAULT_LT_COLOURS.strip && profileColours(undefined).text === DEFAULT_LT_COLOURS.text);
  ok('profileColours: first valid hex under brand / colors / theme', profileColours({ brand: { accent: '#112233' } }).bar === '#112233' && profileColours({ colors: { primary: '#abc' } }).bar === '#abc' && profileColours({ theme: { accent: 'red' } }).bar === DEFAULT_LT_COLOURS.bar);
  ok('withAlpha: rgba for #rgb and #rrggbb, black for nonsense, alpha clamped', withAlpha('#ff0000', 0.5) === 'rgba(255, 0, 0, 0.5)' && withAlpha('#0f0', 1) === 'rgba(0, 255, 0, 1)' && withAlpha('nope', 0.3) === 'rgba(0, 0, 0, 0.3)' && withAlpha('#000000', 5) === 'rgba(0, 0, 0, 1)');

  // ---- online video: links
  const yt = (u: string) => { const v = parseVideoLink(u); return v.ok ? `${v.provider}:${v.id}:${v.startSec}` : `x:${v.reason}`; };
  ok('youtube: watch, short, embed, shorts, live and mobile links', yt('https://www.youtube.com/watch?v=dQw4w9WgXcQ') === 'youtube:dQw4w9WgXcQ:0' && yt('https://youtu.be/dQw4w9WgXcQ') === 'youtube:dQw4w9WgXcQ:0' && yt('https://www.youtube.com/embed/dQw4w9WgXcQ') === 'youtube:dQw4w9WgXcQ:0' && yt('https://m.youtube.com/shorts/dQw4w9WgXcQ') === 'youtube:dQw4w9WgXcQ:0' && yt('https://www.youtube.com/live/dQw4w9WgXcQ?feature=share') === 'youtube:dQw4w9WgXcQ:0' && yt('youtube.com/watch?v=dQw4w9WgXcQ') === 'youtube:dQw4w9WgXcQ:0');
  ok('youtube: start time in several forms', yt('https://youtu.be/dQw4w9WgXcQ?t=90') === 'youtube:dQw4w9WgXcQ:90' && yt('https://youtu.be/dQw4w9WgXcQ?t=1m30s') === 'youtube:dQw4w9WgXcQ:90' && yt('https://www.youtube.com/watch?v=dQw4w9WgXcQ&start=5') === 'youtube:dQw4w9WgXcQ:5' && parseStartTime('1h2m3s') === 3723 && parseStartTime('zzz') === 0 && parseStartTime(null) === 0);
  ok('vimeo: plain, channel, player and unlisted-hash links', yt('https://vimeo.com/76979871') === 'vimeo:76979871:0' && yt('https://vimeo.com/channels/staffpicks/76979871') === 'vimeo:76979871:0' && yt('https://player.vimeo.com/video/76979871?h=abcdef1234') === 'vimeo:76979871:0');
  const unl = parseVideoLink('https://vimeo.com/76979871/abcdef1234');
  ok('vimeo unlisted link keeps its hash', unl.ok && unl.id === '76979871' && unl.hash === 'abcdef1234');
  ok('bad links get a reason, never a player', yt('') === 'x:empty' && yt('hello there') === 'x:not-url' && yt('https://example.com/watch?v=dQw4w9WgXcQ') === 'x:unsupported' && yt('https://www.youtube.com/watch?v=short') === 'x:no-id' && yt('https://www.youtube.com/playlist?list=PL123') === 'x:playlist' && yt('javascript:alert(1)') === 'x:not-url' && yt('file:///C:/a.mp4') === 'x:not-url' && yt('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ') === 'x:unsupported' && yt('https://evilyoutube.com/watch?v=dQw4w9WgXcQ') === 'x:unsupported');
  const y1 = parseVideoLink('https://youtu.be/dQw4w9WgXcQ?t=30');
  const v1 = parseVideoLink('https://vimeo.com/76979871/abcdef1234');
  if (!y1.ok || !v1.ok) throw new Error('links did not parse');
  const ye = embedUrl(y1, { autoplay: true, muted: true });
  ok('youtube embed address is the official one with the API on, controls off, start time and mute', ye.startsWith('https://www.youtube.com/embed/dQw4w9WgXcQ?') && ye.includes('enablejsapi=1') && ye.includes('controls=0') && ye.includes('start=30') && ye.includes('autoplay=1') && ye.includes('mute=1') && !ye.includes('origin='));
  ok('youtube embed: origin only for a real web page, never "null" or file', embedUrl(y1, { origin: 'https://studio.example' }).includes('origin=https') && !embedUrl(y1, { origin: 'null' }).includes('origin=') && !embedUrl(y1, { origin: 'file://' }).includes('origin='));
  const ve = embedUrl(v1, {});
  ok('vimeo embed address is player.vimeo.com/video/ID with the hash and no tracking', ve.startsWith('https://player.vimeo.com/video/76979871?') && ve.includes('h=abcdef1234') && ve.includes('dnt=1') && ve.includes('autoplay=0'));
  ok('watch page links', watchUrl(y1) === 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' && watchUrl(v1) === 'https://vimeo.com/76979871/abcdef1234');
  ok('only our two embed origins are trusted', EMBED_ORIGINS.youtube === 'https://www.youtube.com' && EMBED_ORIGINS.vimeo === 'https://player.vimeo.com');

  // ---- online video: props, sound, clock
  const vp = readVideoProps({ url: 'https://youtu.be/dQw4w9WgXcQ', playing: true, volume: 50, muted: 'yes', seekSec: -4, seekNonce: 2.7, audioTo: 'sideways' });
  ok('readVideoProps: clamps and defaults', vp.playing && close(vp.volume, 0.5) && vp.muted === false && vp.seekSec === 0 && vp.seekNonce === 2 && vp.audioTo === 'screen' && readVideoProps(undefined).volume === 1 && readVideoProps({ audioTo: 'both' }).audioTo === 'both' && readVideoProps({ volume: 700 }).volume === 1 && close(readVideoProps({ volume: 7 }).volume, 0.07));
  ok('sound: projector by default, never in previews, never when muted or "none"', isAudible('screen', { audioTo: 'screen', muted: false }, false) && !isAudible('stream', { audioTo: 'screen', muted: false }, false) && isAudible('stream', { audioTo: 'stream', muted: false }, false) && isAudible('stream', { audioTo: 'both', muted: false }, false) && !isAudible('screen', { audioTo: 'both', muted: true }, false) && !isAudible('screen', { audioTo: 'none', muted: false }, false) && !isAudible('screen', { audioTo: 'both', muted: false }, true));
  ok('clock: parse and format', parseClock('1:30') === 90 && parseClock('90') === 90 && parseClock('1:02:03') === 3723 && parseClock('abc') === null && parseClock('') === null && parseClock('1:2:3:4') === null && formatClock(90) === '1:30' && formatClock(3723) === '1:02:03' && formatClock(-5) === '0:00' && formatClock(Number.NaN) === '0:00');

  // ---- online video: talking to the player
  const ytCmd = (c: Parameters<typeof playerCommands>[1]) => playerCommands('youtube', c).map((m) => JSON.parse(m) as Record<string, unknown>);
  ok('youtube commands: play, pause, seek, volume, mute', ytCmd({ t: 'play' })[0].func === 'playVideo' && ytCmd({ t: 'pause' })[0].func === 'pauseVideo' && JSON.stringify(ytCmd({ t: 'seek', sec: 42 })[0].args) === '[42,true]' && JSON.stringify(ytCmd({ t: 'volume', v: 0.5 })[0].args) === '[50]' && ytCmd({ t: 'mute', on: true })[0].func === 'mute' && ytCmd({ t: 'mute', on: false })[0].func === 'unMute' && ytCmd({ t: 'listen' })[0].event === 'listening');
  ok('youtube commands: volume and seek are clamped', JSON.stringify(ytCmd({ t: 'volume', v: 9 })[0].args) === '[100]' && JSON.stringify(ytCmd({ t: 'volume', v: -1 })[0].args) === '[0]' && JSON.stringify(ytCmd({ t: 'seek', sec: -3 })[0].args) === '[0,true]');
  const viCmd = (c: Parameters<typeof playerCommands>[1]) => playerCommands('vimeo', c).map((m) => JSON.parse(m) as Record<string, unknown>);
  ok('vimeo commands: play, pause, seek, volume, mute, listen for finish', viCmd({ t: 'play' })[0].method === 'play' && viCmd({ t: 'pause' })[0].method === 'pause' && viCmd({ t: 'seek', sec: 7 })[0].value === 7 && viCmd({ t: 'volume', v: 2 })[0].value === 1 && viCmd({ t: 'mute', on: true })[0].method === 'setMuted' && viCmd({ t: 'listen' }).some((m) => m.value === 'finish'));
  const pm = (p: 'youtube' | 'vimeo', d: unknown) => JSON.stringify(parsePlayerMessage(p, d));
  ok('youtube messages: ready, state, time, errors', pm('youtube', '{"event":"onReady"}') === '[{"t":"ready"}]' && pm('youtube', '{"event":"onStateChange","info":0}') === '[{"t":"state","state":"ended"}]' && pm('youtube', '{"event":"onStateChange","info":1}') === '[{"t":"state","state":"playing"}]' && pm('youtube', '{"event":"infoDelivery","info":{"currentTime":12.5,"duration":200}}') === '[{"t":"time","sec":12.5,"duration":200}]' && pm('youtube', '{"event":"onError","info":150}').includes('not-embeddable') && pm('youtube', '{"event":"onError","info":101}').includes('not-embeddable') && pm('youtube', '{"event":"onError","info":153}').includes('not-embeddable') && pm('youtube', '{"event":"onError","info":100}').includes('not-found') && pm('youtube', '{"event":"onError","info":5}').includes('other'));
  ok('vimeo messages: ready, play, finish, time, error', pm('vimeo', '{"event":"ready"}') === '[{"t":"ready"}]' && pm('vimeo', { event: 'finish' }) === '[{"t":"state","state":"ended"}]' && pm('vimeo', { event: 'play' }) === '[{"t":"state","state":"playing"}]' && pm('vimeo', { event: 'timeupdate', data: { seconds: 3, duration: 60 } }) === '[{"t":"time","sec":3,"duration":60}]' && pm('vimeo', { event: 'error', data: { name: 'PrivacyError' } }).includes('not-embeddable'));
  ok('garbage from a player is ignored', pm('youtube', 'not json') === '[]' && pm('youtube', null) === '[]' && pm('youtube', 42) === '[]' && pm('vimeo', [1, 2]) === '[]' && pm('youtube', '{"event":"unknown"}') === '[]');
  return r;
}
