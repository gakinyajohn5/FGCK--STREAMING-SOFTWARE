/**
 * mountOutputPreview: a small live copy of what one output draws, for the operator's Preview and Live boxes.
 *
 *   const live = mountOutputPreview(el, 'screen', () => frameFor('screen'), { fps: 15 });
 *   live.update();   // call when the slide or state changed (it also refreshes by itself once a second)
 *   live.stop();     // releases cameras, captures, timers and the DOM
 *
 * It uses StageComposer, the same drawing code as the projector and stream pages, so the true (animated)
 * background, the slide text, and the visible sources of the active scene for that channel
 * (camera, capture, images, text, colour ...) look the same and cannot drift apart.
 * (Cause of the old brown gradient: the operator handed the engine the raw `motion:` / `photo:` id, which
 * the engine does not know. The composer maps it and draws the motion canvas or the photo itself.)
 *
 * Differences from a real output, on purpose: no sound, a web page is shown as a name tile, no fade between slides,
 * and the motion canvas is small. Scenes, extras and the camera come from window.studioApi unless opts.bridge says otherwise.
 */
import { StageComposer } from './stageComposer';
import type { PreviewFrame } from './stageComposer';
import { bindBridge, windowBridge } from './stageBridge';
import type { StageBridge } from './stageBridge';
import { STAGE_H, STAGE_W } from './sceneLayout';
import type { Channel } from './sceneLayout';
import type { MotionFps } from './motion';

export type { PreviewFrame } from './stageComposer';

export interface OutputPreviewOptions {
  /** Redraw and motion rate. 15 by default (motion scenes run at 15, 25 or 30). */
  fps?: number;
  /** false = only background and words, no scene sources. Default true. */
  showSources?: boolean;
  /** Where scenes, extras and the camera come from. Default: this window's studioApi / outputApi. */
  bridge?: StageBridge;
}

export interface OutputPreviewHandle {
  update(): void;
  stop(): void;
}

export function nearestFps(fps: number | undefined): MotionFps {
  if (typeof fps !== 'number' || !Number.isFinite(fps)) return 15;
  return fps <= 20 ? 15 : fps <= 27 ? 25 : 30;
}

export function mountOutputPreview(el: HTMLElement, channel: Channel, getFrame: () => PreviewFrame | null | undefined, opts: OutputPreviewOptions = {}): OutputPreviewHandle {
  const fps = typeof opts.fps === 'number' && opts.fps > 0 ? Math.min(30, opts.fps) : 15;
  const gap = 1000 / fps;
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';

  // view = the visible box; host = the 1280x720 stage, scaled to fit the view
  const view = document.createElement('div');
  view.className = 'fgck-preview';
  view.dataset.channel = channel;
  Object.assign(view.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', overflow: 'hidden', background: '#000' });
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'absolute', left: '0', top: '0', width: `${STAGE_W}px`, height: `${STAGE_H}px`, transformOrigin: '0 0' });
  view.appendChild(host);
  el.appendChild(view);

  const fit = (): void => {
    const w = el.clientWidth || 320;
    const h = el.clientHeight || 180;
    const s = Math.min(w / STAGE_W, h / STAGE_H);
    host.style.transform = `translate(${(w - STAGE_W * s) / 2}px, ${(h - STAGE_H * s) / 2}px) scale(${s})`;
  };
  fit();
  const resizer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
  resizer?.observe(el);

  const bridge = opts.bridge ?? windowBridge();
  const composer = new StageComposer(host, {
    channel,
    preview: true,
    motionFps: nearestFps(fps),
    showSources: opts.showSources !== false,
    ndiFrames: bridge.ndiFrames?.bind(bridge),
  });
  composer.onRendered = () => {
    view.dataset.sources = composer.status.sources.join(',');
    view.dataset.mode = composer.status.mode;
  };
  const unbind = bindBridge(composer, bridge);

  let stopped = false;
  let last = 0;
  let pending: ReturnType<typeof setTimeout> | null = null;
  const draw = (): void => {
    if (stopped) return;
    last = Date.now();
    const f = getFrame();
    if (!f) return;
    composer.setFrame(f);
    composer.render();
  };
  const update = (): void => {
    if (stopped || pending) return;
    const wait = last + gap - Date.now();
    if (wait <= 0) draw();
    else
      pending = setTimeout(() => {
        pending = null;
        draw();
      }, wait);
  };
  draw();
  const refresh = setInterval(draw, 1000); // countdown, slideshow and a missed update()

  return {
    update,
    stop(): void {
      if (stopped) return;
      stopped = true;
      clearInterval(refresh);
      if (pending) clearTimeout(pending);
      unbind();
      resizer?.disconnect();
      composer.dispose();
      view.remove();
    },
  };
}
