/**
 * Draws one output (projector "screen" or "stream") on a fixed 1280x720 stage scaled to fit the window.
 * All drawing is done by StageComposer (app/renderer/shared/stageComposer.ts): the same code the operator's
 * Preview and Live boxes use. This page only
 *  - scales the stage to the window and sets the green / transparent page colour,
 *  - receives `output:frame`, scenes, extras and the camera choice and hands them to the composer.
 * What gets drawn: the active scene's sources for this output (background, words, pictures, text, camera,
 * screen capture ...), motion / photo backgrounds, media slides, bilingual modes and the fade between slides.
 */
import { StageComposer } from '../shared/stageComposer';
import { bindBridge, windowBridge } from '../shared/stageBridge';
import { initTvGraphicsLayer } from './tvGraphicsLayer';
import { initStingerLayer } from './stingerLayer';

const root = document.getElementById('root') as HTMLElement;
const api = window.outputApi;

// The Stream window is opened with ?channel=stream; frames also carry their own `output`.
const fromUrl = new URLSearchParams(location.search).get('channel');
const bridge = windowBridge();
const composer = new StageComposer(root, {
  channel: fromUrl === 'stream' ? 'stream' : 'screen',
  ids: true,
  ndiFrames: bridge.ndiFrames?.bind(bridge),
});

initTvGraphicsLayer(root, fromUrl === 'stream' ? 'stream' : 'screen');
initStingerLayer(root, fromUrl === 'stream' ? 'stream' : 'screen');

/** Read-only status for the test drivers (tools/uitest). */
(window as unknown as { __fgckOutput: typeof composer.status }).__fgckOutput = composer.status;

function fit(): void {
  const s = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
  const x = (window.innerWidth - 1280 * s) / 2;
  const y = (window.innerHeight - 720 * s) / 2;
  root.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
}

composer.onRendered = () => {
  const mode = composer.status.mode;
  document.documentElement.classList.toggle('mode-green', mode === 'green');
  document.documentElement.classList.toggle('mode-transparent', mode === 'transparent');
};

api?.onEvent((event) => {
  if (event.type !== 'output:frame') return;
  composer.setFrame(event.frame);
  composer.setChannel(event.frame.output); // draws when the channel changed (first frame)
  composer.render();
});

bindBridge(composer, bridge);
window.addEventListener('resize', fit);
fit();
api?.ready();
