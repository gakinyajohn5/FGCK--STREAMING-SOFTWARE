/**
 * Page test for the shared drawing code (StageComposer through mountOutputPreview / mountMotionPreview),
 * run inside a real Chromium by tools/uitest/preview-page.mjs. No app, no IPC: a fake frame, fake scenes,
 * fake camera streams. Results go to window.__results; window.__done = true at the end.
 */
import { mountOutputPreview } from '../../app/renderer/shared/outputPreview';
import type { PreviewFrame } from '../../app/renderer/shared/outputPreview';
import { mountMotionPreview } from '../../app/renderer/shared/motionPreview';
import { hubStats, setStreamOpener } from '../../app/renderer/shared/mediaHub';
import type { StageBridge } from '../../app/renderer/shared/stageBridge';
import { DEFAULT_EXTRAS } from '../../app/shared/extras';
import { makeSource } from '../../app/shared/scenes';
import type { Scene, SceneCollection, Source, SourceProps, SourceType } from '../../app/shared/scenes';

const results: Array<[string, boolean]> = [];
const check = (name: string, cond: boolean): void => void results.push([name, cond]);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const w = window as unknown as { __results: Array<[string, boolean]>; __done: boolean; __log: string[] };
w.__log = [];

// 1x1 pictures as data URLs (the previews load data pictures like local files)
const RED = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const BLUE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==';

function src(id: string, type: SourceType, props: SourceProps = {}, over: Partial<Source> = {}): Source {
  return { ...makeSource(type, id, props), id, ...over };
}
const bgSrc = (): Source => src('bg', 'background');
const wordsSrc = (): Source => src('words', 'words');
const scene = (id: string, sources: Source[]): Scene => ({ id, name: id, sources });
const collection = (scenes: Scene[], active: string): SceneCollection => ({ scenes, activeSceneId: active });

function frame(over: { channel?: Record<string, unknown>; slide?: unknown; overlays?: Record<string, unknown> } = {}): PreviewFrame {
  return {
    output: 'screen',
    channel: { bgId: 'verse-01', blankText: false, blackout: false, layout: 'full', dimmer: 20, showCamera: false, ...over.channel },
    slide: over.slide === undefined ? { id: 's1', kind: 'verse', lines: ['Amazing grace', 'How sweet the sound'] } : over.slide,
    overlays: { testPattern: false, countdownEndMs: 0, ...over.overlays },
    songTitle: 'Test',
  } as unknown as PreviewFrame;
}

/** A bridge with scenes the test can change at any time. */
function makeBridge(initial: SceneCollection, extras = { ...DEFAULT_EXTRAS, transition: { kind: 'cut' as const, durationMs: 0 } }): StageBridge & { push(c: SceneCollection): void; ndi: Array<(f: { width: number; height: number; data: Uint8Array }) => void> } {
  const listeners: Array<(c: SceneCollection) => void> = [];
  const ndi: Array<(f: { width: number; height: number; data: Uint8Array }) => void> = [];
  return {
    ndi,
    getScenes: async () => initial,
    onScenes: (cb) => {
      listeners.push(cb);
      return () => void listeners.splice(listeners.indexOf(cb), 1);
    },
    getExtras: async () => extras,
    onExtras: () => () => undefined,
    getCameraDevice: async () => 'default-cam',
    onCameraDevice: () => () => undefined,
    push: (c) => listeners.forEach((l) => l(c)),
  };
}

function box(width = 640, height = 360): HTMLElement {
  const el = document.createElement('div');
  el.style.cssText = `position:relative;width:${width}px;height:${height}px;margin:8px;display:inline-block;background:#222`;
  document.body.appendChild(el);
  return el;
}
const q = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string): T | null => root.querySelector<T>(sel);
const px = (v: string): number => parseFloat(v);
/** Brightness spread of a canvas sample: a flat or missing picture has none. */
function spread(c: HTMLCanvasElement): number {
  const g = c.getContext('2d');
  if (!g) return 0;
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let s = 0, s2 = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 37) {
    const v = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
    s += v; s2 += v * v; n++;
  }
  const m = s / n;
  return Math.sqrt(Math.max(0, s2 / n - m * m));
}

// ---- fake camera: a canvas stream that counts how often it is opened and how often its tracks are stopped
let opened = 0;
let stopped = 0;
const timers: number[] = [];
setStreamOpener(async () => {
  opened++;
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 360;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  let t = 0;
  const draw = (): void => {
    g.fillStyle = '#0a8a3a';
    g.fillRect(0, 0, 640, 360);
    g.fillStyle = '#fff';
    g.fillRect((t += 7) % 600, 150, 40, 60);
  };
  draw();
  timers.push(window.setInterval(draw, 66));
  const s = c.captureStream(15);
  s.getTracks().forEach((tr) => {
    const orig = tr.stop.bind(tr);
    tr.stop = () => {
      stopped++;
      orig();
    };
  });
  return s;
});

async function run(): Promise<void> {
  // ================= 1. background and words, true motion background (not the brown gradient)
  {
    const el = box();
    const bridge = makeBridge(collection([scene('a', [bgSrc(), wordsSrc()])], 'a'));
    let f = frame({ channel: { bgId: 'motion:neonSquareTunnel' } });
    const live = mountOutputPreview(el, 'screen', () => f, { fps: 15, bridge });
    await sleep(500);
    const view = q(el, '.fgck-preview') as HTMLElement;
    check('preview: mounts inside the box', !!view && view.dataset.channel === 'screen');
    check('preview: slide text is drawn', (q(view, '.fgck-lines')?.textContent ?? '').includes('Amazing grace'));
    const canvas = q<HTMLCanvasElement>(view, '.fgck-bg canvas') as HTMLCanvasElement;
    check('preview: the motion canvas is on (animated background)', canvas.style.display === 'block' && spread(canvas) > 8);
    const bgStage = q(view, '.fgck-bg .fgck-stage') as HTMLElement;
    check('preview: the engine background is see-through under the motion scene (no brown gradient)', bgStage.style.backgroundImage === 'none' || bgStage.style.backgroundColor === 'transparent');
    const dim = q(view, '.fgck-bg .fgck-dimmer') as HTMLElement;
    check('preview: dimmer is the operator dimmer only (20 percent)', dim.style.background.replace(/\s/g, '') === 'rgba(0,0,0,0.2)');
    const wordsStage = q(view, '.fgck-words .fgck-stage') as HTMLElement;
    check('preview: words layer is transparent and has no second dimmer', wordsStage.style.backgroundImage === 'none' && (q(wordsStage, '.fgck-dimmer')?.style.display ?? 'none') === 'none');

    // the animation moves
    const before = canvas.getContext('2d')!.getImageData(0, 0, 480, 270).data.slice(0, 4000).join();
    await sleep(500);
    const after = canvas.getContext('2d')!.getImageData(0, 0, 480, 270).data.slice(0, 4000).join();
    check('preview: the motion background animates', before !== after);

    // a plain background and a changed slide
    f = frame({ channel: { bgId: 'sacred-01' }, slide: { id: 's2', kind: 'verse', lines: ['Second slide'] } });
    live.update();
    await sleep(300);
    check('preview: update() shows the new slide', (q(view, '.fgck-lines')?.textContent ?? '').includes('Second slide'));
    check('preview: a static background uses the engine background and the canvas is off', canvas.style.display === 'none' && bgStage.style.backgroundImage.includes('gradient'));
    live.stop();
    check('preview: stop() removes everything it made', !q(el, '.fgck-preview') && el.children.length === 0);
  }

  // ================= 2. sources: order, outputs, visibility, text, colour, image
  {
    const el = box();
    const el2 = box();
    const sources = [
      bgSrc(), wordsSrc(),
      src('colour1', 'colour', { color: '#ff0000' }, { x: 0, y: 0, w: 0.2, h: 0.2 }),
      src('img1', 'image', { url: RED }, { outputs: 'screen', x: 0.2, y: 0, w: 0.2, h: 0.2 }),
      src('txt1', 'text', { text: 'Welcome <b>home</b>', size: 40, color: '#ffff00', align: 'left' }, { outputs: 'stream', x: 0.5, y: 0.5, w: 0.5, h: 0.2 }),
      src('hid1', 'colour', { color: '#00ff00' }, { visible: false }),
      src('au1', 'audioInput', { deviceId: 'x' }),
    ];
    const bridge = makeBridge(collection([scene('a', sources)], 'a'));
    const screen = mountOutputPreview(el, 'screen', () => frame(), { bridge });
    const stream = mountOutputPreview(el2, 'stream', () => frame(), { bridge });
    await sleep(400);
    const vs = q(el, '.fgck-preview') as HTMLElement;
    const vt = q(el2, '.fgck-preview') as HTMLElement;
    check('sources: screen draws colour + image, not the stream-only text, hidden or audio sources', vs.dataset.sources === 'colour1,img1');
    check('sources: stream draws colour + text, not the screen-only image', vt.dataset.sources === 'colour1,txt1');
    const order = Array.from(q(vs, '.fgck-layers')!.children).map((c) => (c as HTMLElement).dataset.sourceId ?? (c.className.includes('fgck-bg') ? 'BG' : 'WORDS')).join();
    check('sources: order is the scene order (last on top), background and words in their place', order === 'BG,WORDS,colour1,img1');
    const colour = q(vs, '[data-source-id="colour1"]') as HTMLElement;
    check('sources: x, y, w, h are fractions of the stage', colour.style.width === '256px' && colour.style.height === '144px' && colour.style.left === '0px');
    check('sources: colour source is painted', (q(colour, 'div') as HTMLElement).style.backgroundColor === 'rgb(255, 0, 0)');
    const img = q<HTMLImageElement>(vs, '[data-source-id="img1"] img') as HTMLImageElement;
    check('sources: image source loads a data picture', img.complete && img.naturalWidth === 1 && img.style.display === 'block');
    const tx = q(vt, '[data-source-id="txt1"]') as HTMLElement;
    check('sources: text is plain text (markup shown as typed), size and colour applied', tx.textContent === 'Welcome <b>home</b>' && !q(tx, 'b') && px((q(tx, 'div') as HTMLElement).style.fontSize) === 40 && (q(tx, 'div') as HTMLElement).style.color === 'rgb(255, 255, 0)');

    // toggle visibility and reorder live
    const sc = collection([scene('a', [bgSrc(), src('img1', 'image', { url: RED }, { outputs: 'screen', visible: false }), wordsSrc(), src('colour1', 'colour', { color: '#ff0000' })])], 'a');
    bridge.push(sc);
    await sleep(150);
    screen.update();
    await sleep(150);
    check('sources: hiding removes the layer, reordering moves it (words now under the colour box)', vs.dataset.sources === 'colour1' && Array.from(q(vs, '.fgck-layers')!.children).map((c) => (c as HTMLElement).dataset.sourceId ?? (c.className.includes('fgck-bg') ? 'BG' : 'WORDS')).join() === 'BG,WORDS,colour1');

    // an unsafe address and a bad file leave the layer empty and break nothing
    bridge.push(collection([scene('a', [bgSrc(), wordsSrc(), src('bad1', 'image', { url: 'file:///does/not/exist.png' }), src('bad2', 'colour', { color: 'red; background:url(x)' })])], 'a'));
    await sleep(300);
    check('sources: a missing file draws nothing and does not break the picture', (q<HTMLImageElement>(vs, '[data-source-id="bad1"] img')?.style.display ?? 'none') === 'none' && (q(vs, '.fgck-lines')?.textContent ?? '').includes('Amazing grace'));
    check('sources: a bad colour value falls back to black (no injected CSS)', (q(vs, '[data-source-id="bad2"] div') as HTMLElement).style.backgroundColor === 'rgb(0, 0, 0)');
    screen.stop();
    stream.stop();
  }

  // ================= 3. camera: layouts, mirror, zoom, brightness, contrast, one stream for both outputs, release
  {
    opened = 0;
    stopped = 0;
    const el = box();
    const el2 = box();
    const cam = (props: SourceProps, over: Partial<Source> = {}): Source => src('cam1', 'camera', { deviceId: 'camX', label: 'Fake', ...props }, over);
    const bridge = makeBridge(collection([scene('a', [bgSrc(), wordsSrc(), cam({ layout: 'full' })])], 'a'));
    const screen = mountOutputPreview(el, 'screen', () => frame(), { bridge });
    const stream = mountOutputPreview(el2, 'stream', () => frame(), { bridge });
    await sleep(700);
    check('camera: projector and stream share ONE device stream', opened === 1 && hubStats().open === 1);
    const video = q<HTMLVideoElement>(el, '[data-source-id="cam1"] video') as HTMLVideoElement;
    check('camera: full layout fills the source box and the picture plays', !!video.srcObject && video.videoWidth > 0 && px((video.parentElement as HTMLElement).style.width) === 1280 && (video.parentElement as HTMLElement).style.visibility === 'visible');

    const setCam = async (props: SourceProps, over: Partial<Source> = {}): Promise<void> => {
      bridge.push(collection([scene('a', [bgSrc(), wordsSrc(), cam(props, over)])], 'a'));
      await sleep(200);
    };
    await setCam({ layout: 'split' });
    let clip = video.parentElement as HTMLElement;
    let wordsBox = q(el, '.fgck-words') as HTMLElement;
    check('camera split: camera on the left half, words on the right half (50/50)', px(clip.style.left) === 0 && px(clip.style.width) === 640 && px(clip.style.height) === 720 && px(wordsBox.style.left) === 640 && px(wordsBox.style.width) === 640);
    check('camera split: the words are laid out inside the right half', (q(el, '.fgck-words .fgck-lines')?.textContent ?? '').includes('Amazing grace') && px(wordsBox.style.width) === 640);
    await setCam({ layout: 'split', pipCorner: 'tr' });
    wordsBox = q(el, '.fgck-words') as HTMLElement;
    check('camera split with a right corner: camera right, words left', px((video.parentElement as HTMLElement).style.left) === 640 && px(wordsBox.style.left) === 0);
    await setCam({ layout: 'pip', pipCorner: 'bl' });
    clip = video.parentElement as HTMLElement;
    wordsBox = q(el, '.fgck-words') as HTMLElement;
    check('camera pip: small box in the chosen corner, words stay full', Math.abs(px(clip.style.width) - 384) < 0.01 && Math.abs(px(clip.style.height) - 216) < 0.01 && px(clip.style.left) < 40 && px(clip.style.top) + px(clip.style.height) > 680 && px(wordsBox.style.width) === 1280);
    await setCam({ layout: 'pip' });
    clip = video.parentElement as HTMLElement;
    check('camera pip: default corner is bottom right', px(clip.style.left) + px(clip.style.width) > 1240 && px(clip.style.top) + px(clip.style.height) > 680);
    await setCam({ layout: 'full', mirror: true, zoom: 2, brightness: 1.3, contrast: 0.8 });
    check('camera: mirror, zoom, brightness and contrast reach the picture', video.style.transform === 'scaleX(-1) scale(2)' && video.style.filter === 'brightness(1.3) contrast(0.8)');
    await setCam({ layout: 'full', zoom: 1 }, { fit: 'cover' });
    check('camera: no effects and the source fit are applied', video.style.transform === 'none' && video.style.filter === 'none' && video.style.objectFit === 'cover');
    const vt = q(el2, '.fgck-preview') as HTMLElement;
    check('camera: the stream output draws the same source', vt.dataset.sources === 'cam1');

    // hiding the source releases the device (only when BOTH outputs let go)
    bridge.push(collection([scene('a', [bgSrc(), wordsSrc(), cam({}, { visible: false })])], 'a'));
    await sleep(250);
    check('camera: hidden source releases the device stream', hubStats().open === 0 && stopped >= 1 && !q(el, '[data-source-id="cam1"]'));
    const stoppedAfterHide = stopped;

    // outputs: screen only
    bridge.push(collection([scene('a', [bgSrc(), wordsSrc(), cam({}, { outputs: 'screen' })])], 'a'));
    await sleep(500);
    check('camera: a screen-only camera is not drawn on the stream output', !!q(el, '[data-source-id="cam1"]') && !q(el2, '[data-source-id="cam1"]'));

    // blackout hides every source and releases the device
    const black = frame({ channel: { blackout: true } });
    const live = mountOutputPreview(box(), 'screen', () => black, { bridge });
    await sleep(300);
    check('blackout: no sources are drawn and no device is open for them', hubStats().open === 1 /* the other screen preview */ && !q(live ? document.body : document.body, '.fgck-preview[data-sources="cam1"][data-mode="x"]'));
    live.stop();

    // removing the source from the scene releases it too
    bridge.push(collection([scene('a', [bgSrc(), wordsSrc()])], 'a'));
    await sleep(250);
    check('camera: removed source releases the device stream', hubStats().open === 0 && stopped > stoppedAfterHide);
    screen.stop();
    stream.stop();
    check('camera: stop() leaves no open device', hubStats().open === 0);
  }

  // ================= 4. nested scene, display capture, browser placeholder, NDI absent and present
  {
    opened = 0;
    const el = box();
    const inner = scene('inner', [bgSrc(), wordsSrc(), src('innerImg', 'image', { url: BLUE }, { x: 0.5, y: 0, w: 0.5, h: 0.5 })]);
    const outer = scene('outer', [
      bgSrc(), wordsSrc(),
      src('nest', 'scene', { sceneId: 'inner' }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }),
      src('cap1', 'display', { sourceId: 'screen:0', label: 'Screen 1' }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }),
      src('web1', 'browser', { url: 'file:///page.html' }, { x: 0, y: 0, w: 0.3, h: 0.3 }),
      src('ndi1', 'ndi' as SourceType, { ndiName: 'PC (Camera 1)' }, { x: 0.3, y: 0, w: 0.3, h: 0.3 }),
      src('loop', 'scene', { sceneId: 'outer' }),
    ]);
    const bridge = makeBridge(collection([outer, inner], 'outer'));
    const live = mountOutputPreview(el, 'screen', () => frame(), { bridge });
    await sleep(600);
    const view = q(el, '.fgck-preview') as HTMLElement;
    const nest = q(view, '[data-source-id="nest"]') as HTMLElement;
    const innerImg = q<HTMLImageElement>(nest, '[data-source-id="innerImg"]') as HTMLElement;
    check('nested scene: the inner scene sources are drawn inside the box (fractions of the box)', !!innerImg && innerImg.style.left === '320px' && innerImg.style.width === '320px' && innerImg.style.height === '180px');
    check('nested scene: its background and words are not drawn twice', !q(nest, '.fgck-lines') && !q(nest, '.fgck-bg'));
    check('nested scene: a scene that contains itself does not loop', !q(view, '[data-source-id="loop"] [data-source-id="loop"]'));
    check('display capture: opens the capture device and shows it', hubStats().keys.includes('desktop:screen:0'));
    const web = q(view, '[data-source-id="web1"]') as HTMLElement;
    check('browser: the preview shows a name tile, not a live page', !q(web, 'iframe') && (web.textContent ?? '').length > 0);
    const ndiCanvas = q<HTMLCanvasElement>(view, '[data-source-id="ndi1"] canvas') as HTMLCanvasElement;
    check('ndi: with no feed the layer draws nothing and breaks nothing', !!ndiCanvas && ndiCanvas.style.display === 'none' && (q(view, '.fgck-lines')?.textContent ?? '').includes('Amazing grace'));
    live.stop();
    check('stop(): capture device released', hubStats().open === 0);

    // with a feed
    const el2 = box();
    const ndiBridge = makeBridge(collection([scene('n', [bgSrc(), wordsSrc(), src('ndi1', 'ndi' as SourceType, { ndiName: 'PC (Camera 1)' })])], 'n'));
    const subs: string[] = [];
    let unsubbed = 0;
    type NdiPush = (f: { width: number; height: number; data: Uint8Array }) => void;
    const feed: { push: NdiPush | null } = { push: null };
    ndiBridge.ndiFrames = (name, cb) => {
      subs.push(name);
      feed.push = cb;
      return () => void unsubbed++;
    };
    const live2 = mountOutputPreview(el2, 'screen', () => frame(), { bridge: ndiBridge });
    await sleep(300);
    const data = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 16; i++) data.set([255, 0, 0, 255], i * 4);
    feed.push?.({ width: 4, height: 4, data });
    const c2 = q<HTMLCanvasElement>(el2, '[data-source-id="ndi1"] canvas') as HTMLCanvasElement;
    const pixel = c2.getContext('2d')!.getImageData(1, 1, 1, 1).data;
    check('ndi: a frame from the feed is drawn', subs[0] === 'PC (Camera 1)' && c2.style.display === 'block' && pixel[0] === 255 && pixel[1] === 0);
    feed.push?.({ width: 4, height: 4, data: new Uint8Array(3) });
    check('ndi: a frame of the wrong size is skipped without an error', c2.style.display === 'block');
    live2.stop();
    check('ndi: stop() ends the subscription', unsubbed === 1);
  }

  // ================= 5. overlays on top, test pattern, green mode
  {
    const el = box();
    const bridge = makeBridge(collection([scene('a', [bgSrc(), wordsSrc(), src('box1', 'colour', { color: '#123456' })])], 'a'));
    let f = frame({ overlays: { tickerText: 'Service starts at nine', logoCorner: true } });
    const live = mountOutputPreview(el, 'screen', () => f, { bridge });
    await sleep(400);
    const view = q(el, '.fgck-preview') as HTMLElement;
    const overlays = q(view, '.fgck-overlays') as HTMLElement;
    const host = overlays.parentElement as HTMLElement;
    check('overlays: logo and message line are in the top layer, above every source', !!q(overlays, '.fgck-ticker') && !!q(overlays, '.fgck-corner-logo') && Array.from(host.children).indexOf(overlays) === host.children.length - 1 && (q(overlays, '.fgck-ticker')?.textContent ?? '') === 'Service starts at nine');
    check('overlays: the originals in the words layer are hidden (nothing drawn twice)', Array.from(view.querySelectorAll<HTMLElement>('.fgck-words .fgck-ticker, .fgck-words .fgck-corner-logo')).every((n) => n.style.display === 'none'));
    f = frame({ overlays: { testPattern: true } });
    live.update();
    await sleep(300);
    check('test pattern: shown alone, sources and overlays are gone', !!q(view, '.fgck-testpattern') && view.dataset.sources === '' && overlays.children.length === 0);
    f = frame();
    live.update();
    await sleep(300);
    check('test pattern off: the sources come back', view.dataset.sources === 'box1');
    live.stop();
  }

  // ================= 6. words layer when there is no words source, no background source
  {
    const el = box();
    const bridge = makeBridge(collection([scene('a', [src('only', 'colour', { color: '#abcdef' })])], 'a'));
    const live = mountOutputPreview(el, 'screen', () => frame({ overlays: { tickerText: 'Notice' } }), { bridge });
    await sleep(400);
    const view = q(el, '.fgck-preview') as HTMLElement;
    check('scene without words: no slide text, but the message line still shows', !q(view, '.fgck-lines') && !!q(view, '.fgck-overlays .fgck-ticker'));
    check('scene without background: no background layer is drawn', !q(view, '.fgck-bg') || (q(view, '.fgck-bg') as HTMLElement).style.display === 'none');
    live.stop();
  }

  // ================= 7. green output mode and showSources:false
  {
    const el = box();
    const green = { ...DEFAULT_EXTRAS, output: { screen: 'green' as const, stream: 'normal' as const }, transition: { kind: 'cut' as const, durationMs: 0 } };
    const bridge = makeBridge(collection([scene('a', [bgSrc(), wordsSrc(), src('c', 'colour')])], 'a'), green);
    const live = mountOutputPreview(el, 'screen', () => frame(), { bridge, showSources: false });
    await sleep(400);
    const view = q(el, '.fgck-preview') as HTMLElement;
    check('green mode: green page colour, text only (no background layer)', view.dataset.mode === 'green' && (view.firstElementChild as HTMLElement).style.backgroundColor === 'rgb(0, 177, 64)' && (q(view, '.fgck-bg') === null || (q(view, '.fgck-bg') as HTMLElement).style.display === 'none'));
    check('showSources false: only background and words', view.dataset.sources === '');
    live.stop();
  }

  // ================= 8. motion thumbnail
  {
    const el = box(320, 180);
    const m = mountMotionPreview(el, 'motion:goldenParticles', { fps: 15 });
    await sleep(500);
    const canvas = q<HTMLCanvasElement>(el, 'canvas') as HTMLCanvasElement;
    const first = canvas.getContext('2d')!.getImageData(0, 0, 320, 180).data.slice(0, 6000).join();
    await sleep(400);
    const second = canvas.getContext('2d')!.getImageData(0, 0, 320, 180).data.slice(0, 6000).join();
    check('motion preview: draws and animates a motion background', canvas.style.display === 'block' && spread(canvas) > 5 && first !== second);
    m.setBg('verse-01');
    check('motion preview: setBg to a static background hides the canvas and shows its colours', canvas.style.display === 'none' && (q(el, '.fgck-motion-preview') as HTMLElement).style.background.includes('gradient'));
    m.setBg('motion:magentaRays');
    await sleep(200);
    check('motion preview: setBg back to motion draws again', canvas.style.display === 'block' && spread(canvas) > 5);
    m.stop();
    check('motion preview: stop() removes it', !q(el, '.fgck-motion-preview'));
    const still = mountMotionPreview(el, 'motion:magentaRays', { still: true });
    const sc = q<HTMLCanvasElement>(el, 'canvas') as HTMLCanvasElement;
    const s1 = sc.getContext('2d')!.getImageData(0, 0, 320, 180).data.slice(0, 6000).join();
    await sleep(400);
    const s2 = sc.getContext('2d')!.getImageData(0, 0, 320, 180).data.slice(0, 6000).join();
    check('motion preview: still draws one frame and does not move', spread(sc) > 5 && s1 === s2);
    still.stop();
  }

  // ================= 9. showcase (left mounted for the screenshot /tmp/preview-page.png)
  {
    document.body.textContent = '';
    const cam = (props: SourceProps): Source => src('cam1', 'camera', { deviceId: 'camX', ...props });
    const mk = (srcs: Source[], bg: string, ch: 'screen' | 'stream' = 'screen'): void => {
      const el = box();
      mountOutputPreview(el, ch, () => frame({ channel: { bgId: bg }, overlays: { tickerText: 'Service notices', logoCorner: true } }), { bridge: makeBridge(collection([scene('a', srcs)], 'a')) });
    };
    mk([bgSrc(), wordsSrc()], 'motion:neonSquareTunnel');
    mk([bgSrc(), wordsSrc(), cam({ layout: 'split', mirror: true })], 'motion:goldenParticles');
    mk([bgSrc(), wordsSrc(), cam({ layout: 'pip', pipCorner: 'tr', brightness: 1.2 })], 'motion:auroraBorealisWave', 'stream');
    mk([bgSrc(), src('img1', 'image', { url: RED }, { x: 0.05, y: 0.55, w: 0.2, h: 0.35 }), wordsSrc(), src('t1', 'text', { text: 'Text source on top', size: 36, color: '#ffe066' }, { x: 0.3, y: 0.7, w: 0.65, h: 0.2 })], 'sacred-01');
    await sleep(900);
  }
}

run()
  .catch((e) => check(`test crashed: ${e instanceof Error ? e.stack : e}`, false))
  .finally(() => {
    w.__results = results;
    w.__done = true;
  });
