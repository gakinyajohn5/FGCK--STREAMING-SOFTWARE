/**
 * mountMotionPreview(el, bgId, opts?): a small thumbnail of one background for the operator's picker.
 *  - a motion background (`motion:<id>`) is drawn by MotionPlayer at 15 fps (or one still frame with `still`);
 *  - any other id (engine background, photo) shows its static look (thumbFor().css).
 * Pauses while the window is hidden. stop() ends the timer and removes the canvas.
 */
import { MotionPlayer, findMotion } from './motion';
import type { MotionFps } from './motion';
import { THUMB_TIME, thumbFor } from './thumbnails';

export interface MotionPreviewOptions {
  /** 15, 25 or 30; anything else is rounded. Default 15. */
  fps?: number;
  /** One frame, no timer (like a picture). */
  still?: boolean;
}

export interface MotionPreviewHandle {
  stop(): void;
  setBg(id: string): void;
}

const W = 320;
const H = 180;

function fpsOf(v: number | undefined): MotionFps {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 15;
  return v <= 20 ? 15 : v <= 27 ? 25 : 30;
}

export function mountMotionPreview(el: HTMLElement, bgId: string, opts: MotionPreviewOptions = {}): MotionPreviewHandle {
  const box = document.createElement('div');
  box.className = 'fgck-motion-preview';
  Object.assign(box.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', overflow: 'hidden' });
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', display: 'none' });
  box.appendChild(canvas);
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.appendChild(box);

  const player = new MotionPlayer(canvas, W, H);
  const fps = fpsOf(opts.fps);
  let stopped = false;
  let current = bgId;

  function apply(): void {
    if (stopped) return;
    const motion = findMotion(current);
    if (!motion) {
      player.set(null, fps, false);
      canvas.style.display = 'none';
      box.style.background = thumbFor(current).css;
      return;
    }
    box.style.background = 'none';
    canvas.style.display = 'block';
    if (opts.still) {
      player.set(null, fps, false);
      player.set(motion, fps, false);
      player.drawOnce(THUMB_TIME * 1000); // the same instant the static thumbnails use
    } else player.set(motion, fps, !document.hidden);
  }
  const onVisible = (): void => apply();
  document.addEventListener('visibilitychange', onVisible);
  apply();

  return {
    setBg(id: string): void {
      current = id;
      apply();
    },
    stop(): void {
      if (stopped) return;
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      player.stop();
      box.remove();
    },
  };
}
