/**
 * Static previews for the operator's background picker (no animation, no timers).
 *  thumbFor(bgId)                 -> what to show without drawing (CSS swatch / gradient / photo URL)
 *  drawBackgroundThumb(canvas, id) -> paints one still frame (motion scene) or the cropped photo
 */
import { resolveBackground } from '../../../render/backgrounds';
import { findMotion, isMotionBgId } from './motion/registry';
import { parsePhotoBgId } from './phase2';

export type Thumb =
  | { kind: 'static'; css: string; name: string }
  | { kind: 'motion'; css: string; name: string; category: string }
  | { kind: 'photo'; url: string; css: string; name: string };

const FALLBACK_CSS = 'linear-gradient(135deg,#0f172a,#334155)';
/** Scene time used for stills, picked so every scene shows its main shapes. */
export const THUMB_TIME = 6;

export function thumbFor(bgId: string): Thumb {
  const motion = findMotion(bgId);
  if (motion) return { kind: 'motion', css: motion.swatch, name: motion.name, category: motion.category };
  const photo = parsePhotoBgId(bgId);
  if (photo) return { kind: 'photo', url: photo, css: `center / cover no-repeat url("${photo.replace(/"/g, '%22')}")`, name: 'Photo' };
  if (isMotionBgId(bgId)) return { kind: 'static', css: FALLBACK_CSS, name: 'Unknown motion' };
  const bg = resolveBackground(bgId);
  return 'cssBackground' in bg ? { kind: 'static', css: bg.cssBackground, name: bg.name } : { kind: 'static', css: FALLBACK_CSS, name: bgId };
}

/** Resolves true when something was painted. Static engine backgrounds return false (use thumbFor().css). */
export function drawBackgroundThumb(canvas: HTMLCanvasElement, bgId: string): Promise<boolean> {
  const c = canvas.getContext('2d');
  if (!c) return Promise.resolve(false);
  const w = canvas.width || 160;
  const h = canvas.height || 90;
  const motion = findMotion(bgId);
  if (motion) {
    try {
      c.save();
      motion.draw(THUMB_TIME, c, w, h);
      c.restore();
      return Promise.resolve(true);
    } catch {
      c.restore();
      return Promise.resolve(false);
    }
  }
  const photo = parsePhotoBgId(bgId);
  if (!photo) return Promise.resolve(false);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * s;
      const dh = img.naturalHeight * s;
      c.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      resolve(true);
    };
    img.onerror = () => resolve(false);
    img.src = photo;
  });
}
