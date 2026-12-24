/**
 * The one place that knows about Claude 3's Phase 2 helpers:
 *   app/renderer/shared/phase2.ts        mediaRef(kind, fileUrl) and photoBgId(fileUrl); both return null when the
 *                                        file is not a local file or the text is too long (ref 200, bgId 100).
 *   app/renderer/shared/motion/          the 30 animated backgrounds (listMotionBackgrounds()).
 * Everything else in the operator imports from here, so a rename on their side is a one-file fix.
 */
import { listMotionBackgrounds as listMotion } from '../../shared/motion';

export { mediaRef, photoBgId } from '../../shared/phase2';
export type MediaKind = 'image' | 'video';

/** True now that the helpers are merged. */
export const ready = true;

export interface MotionBackground {
  /** What goes into SET_CHANNEL_BG: `motion:<id>`. */
  id: string;
  name: string;
  category: string;
  /** CSS gradient for the small swatch. */
  swatch: string;
}
export function listMotionBackgrounds(): MotionBackground[] {
  return listMotion().map((m) => ({ id: m.bgId, name: m.name, category: m.category, swatch: m.swatch }));
}
