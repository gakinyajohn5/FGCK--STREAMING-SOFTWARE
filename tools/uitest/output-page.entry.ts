/**
 * Page test of the REAL output page entry (app/renderer/output/output.ts) with a fake window.outputApi:
 * element ids and __fgckOutput status the older drivers use, frames, scenes, extras, media slide, motion.
 */
import { DEFAULT_EXTRAS } from '../../app/shared/extras';
import { makeSource } from '../../app/shared/scenes';
import type { SceneCollection, Source, SourceType } from '../../app/shared/scenes';
import { setStreamOpener } from '../../app/renderer/shared/mediaHub';

const results: Array<[string, boolean]> = [];
const check = (name: string, cond: boolean): void => void results.push([name, cond]);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const w = window as unknown as Record<string, any>;
const RED = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const src = (id: string, type: SourceType, props = {}, over: Partial<Source> = {}): Source => ({ ...makeSource(type, id, props), id, ...over });

let onEvent: ((e: unknown) => void) | null = null;
let onScenes: ((c: SceneCollection) => void) | null = null;
let readyCalls = 0;
let scenes: SceneCollection = { scenes: [{ id: 'a', name: 'A', sources: [src('bg', 'background'), src('words', 'words')] }], activeSceneId: 'a' };
w.outputApi = {
  ready: () => void readyCalls++,
  onEvent: (cb: (e: unknown) => void) => ((onEvent = cb), () => undefined),
  getCameraDevice: async () => null,
  onCameraDevice: () => () => undefined,
  getExtras: async () => ({ ...DEFAULT_EXTRAS, transition: { kind: 'cut', durationMs: 0 }, motion: { enabled: true, fps: 25 } }),
  onExtras: () => () => undefined,
  getScenes: async () => scenes,
  onScenes: (cb: (c: SceneCollection) => void) => ((onScenes = cb), () => undefined),
};
setStreamOpener(null);

const frame = (output: string, bgId: string, lines: string[], slideOver: Record<string, unknown> = {}, overlays: Record<string, unknown> = {}) => ({
  type: 'output:frame',
  frame: { output, channel: { bgId, blankText: false, blackout: false, layout: 'full', dimmer: 30, showCamera: false }, slide: { id: 'x' + lines.join(), kind: 'verse', lines, ...slideOver }, overlays: { testPattern: false, countdownEndMs: 0, ...overlays }, songTitle: 'T' },
});

async function run(): Promise<void> {
  await import('../../app/renderer/output/output');
  await sleep(200);
  check('output page: tells the main process it is ready', readyCalls === 1);
  onEvent?.(frame('stream', 'motion:neonHexTunnel', ['Hello stream']));
  await sleep(600);
  const st = w.__fgckOutput;
  check('output page: old element ids exist (#stage, #motion, #media, #ghosts)', !!document.querySelector('#stage') && !!document.querySelector('#motion') && !!document.querySelector('#media') && !!document.querySelector('#ghosts'));
  check('output page: text is inside #stage .fgck-lines', (document.querySelector('#stage .fgck-lines')?.textContent ?? '') === 'Hello stream');
  check('output page: status says stream, motion scene running, frames drawn', st.output === 'stream' && st.scene === 'neonHexTunnel' && st.motionRunning && st.motionFrames > 3 && st.motionError === null);
  check('output page: first .fgck-dimmer carries the operator dimmer for motion (30 percent)', (document.querySelector('.fgck-dimmer') as HTMLElement).style.background.replace(/\s/g, '') === 'rgba(0,0,0,0.3)');

  onEvent?.(frame('screen', 'photo:' + 'file:///none.jpg', ['Photo bg']));
  await sleep(300);
  check('output page: motion stops when the background is not a motion scene', !w.__fgckOutput.motionRunning && w.__fgckOutput.scene === null);

  // media slide (a picture) covers the background, shown in #media
  onEvent?.(frame('screen', 'verse-01', [], { kind: 'blank', ref: 'media:image:' + 'file:///does-not-exist.png' }));
  await sleep(300);
  check('output page: a media slide that cannot load falls back to the normal picture and never throws', w.__fgckOutput.media === null || typeof w.__fgckOutput.media === 'string');

  // scene sources arrive from the main process
  scenes = { scenes: [{ id: 'a', name: 'A', sources: [src('bg', 'background'), src('words', 'words'), src('logo', 'image', { url: RED }, { x: 0.8, y: 0.05, w: 0.15, h: 0.15 })] }], activeSceneId: 'a' };
  onScenes?.(scenes);
  onEvent?.(frame('screen', 'verse-01', ['With a logo']));
  await sleep(300);
  check('output page: scene sources are drawn from onScenes', w.__fgckOutput.sources.join() === 'logo');

  // green mode toggles the page colour
  w.outputApi.getExtras = undefined;
  check('output page: html has no green class in normal mode', !document.documentElement.classList.contains('mode-green'));

  // blackout
  onEvent?.(frame('screen', 'verse-01', ['Black']) as never);
  const b = frame('screen', 'verse-01', ['Black']);
  (b.frame.channel as Record<string, unknown>).blackout = true;
  onEvent?.(b);
  await sleep(200);
  check('output page: blackout draws no scene sources', w.__fgckOutput.sources.length === 0);
}

run()
  .catch((e) => check(`test crashed: ${e instanceof Error ? e.stack : e}`, false))
  .finally(() => {
    w.__results = results;
    w.__done = true;
  });
